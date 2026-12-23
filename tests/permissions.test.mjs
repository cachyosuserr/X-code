import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decidePermission, XCodeEngine } from '../packages/core/dist/index.js';

const MOCK = `#!/usr/bin/env node
import readline from 'node:readline';
const send = (obj) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\\n');
let promptId;
const seen = [];
const ask = () => send({ id: 'p' + seen.length, method: 'session/request_permission', params: {
  toolCall: { toolCallId: 't', title: 'Run command', kind: 'execute', rawInput: { command: 'rm -rf build' } },
  options: [
    { optionId: 'always', kind: 'allow_always' },
    { optionId: 'once', kind: 'allow_once' },
    { optionId: 'no', kind: 'reject_once' }
  ] } });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ id: msg.id, result: {} });
  else if (msg.method === 'session/new') send({ id: msg.id, result: { sessionId: 's1' } });
  else if (msg.method === 'session/prompt') { promptId = msg.id; ask(); }
  else if (msg.id) {
    seen.push(msg.result.outcome.optionId);
    if (seen.length < 2) return ask();
    send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: seen.join(',') } } } });
    send({ id: promptId, result: {} });
  }
});
`;

async function setup(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-perm-test-')));
  const acp = path.join(dir, 'acp.mjs');
  await fs.writeFile(acp, MOCK, { mode: 0o755 });
  const engine = new XCodeEngine(path.join(dir, 'db.sqlite'));
  engine.saveSettings({ enableSandbox: false, idleTimeoutSec: 1 });
  engine.agents = [
    {
      id: 'mock',
      name: 'Mock',
      enabled: true,
      status: 'installed',
      role: 'chief_worker',
      acpBinaryPath: acp,
      preferredProtocol: 'acp',
      availableProtocols: ['acp'],
      selectedModel: 'default',
      specialties: []
    }
  ];
  engine.interactivePermissions = true;
  t.after(async () => {
    engine.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const project = await engine.addProject(dir);
  const conv = engine.createConversation({ projectId: project.id });
  const send = (approvalMode, options) =>
    engine.sendPrompt(
      { conversationId: conv.id, prompt: 'x', mode: 'single', chiefAgentId: 'mock', isolationMode: 'local', approvalMode },
      options
    );
  const requests = [];
  const onRequest = (handler) =>
    engine.on('event', (ev) => {
      if (ev.type !== 'permission_request') return;
      requests.push(ev.payload);
      handler(ev.payload);
    });
  return { engine, project, conv, send, requests, onRequest };
}

test('Safe mode asks the user per command and waits longer than the idle timeout', async (t) => {
  const { engine, send, requests, onRequest } = await setup(t);
  onRequest((r) =>
    setTimeout(() => engine.respondToPermission(r.id, requests.length === 1 ? 'allow_once' : 'reject'), 1300)
  );
  const { tasks } = await send('safe');
  assert.equal(tasks[0].outputText, 'once,no');
  assert.equal(requests[0].detail, 'rm -rf build');
  assert.deepEqual(engine.listPermissionRequests(), []);
});

test('Allow for task asks only once', async (t) => {
  const { engine, send, requests, onRequest } = await setup(t);
  onRequest((r) => engine.respondToPermission(r.id, 'allow_task'));
  const { tasks } = await send('safe');
  assert.equal(tasks[0].outputText, 'once,once');
  assert.equal(requests.length, 1);
});

test('Turbo allows, plan rejects, and unattended unsandboxed runs reject without asking', async (t) => {
  const { send, requests, onRequest } = await setup(t);
  onRequest(() => {});
  assert.equal((await send('turbo')).tasks[0].outputText, 'once,once');
  assert.equal((await send('plan')).tasks[0].outputText, 'no,no');
  assert.equal((await send('safe', { unattended: true })).tasks[0].outputText, 'no,no');
  assert.equal(requests.length, 0);
});

test('Cancelling a task clears its pending permission request', async (t) => {
  const { engine, send, onRequest } = await setup(t);
  onRequest((r) => void engine.cancelTask(r.taskId));
  const { tasks } = await send('safe');
  assert.equal(tasks[0].status, 'cancelled');
  assert.deepEqual(engine.listPermissionRequests(), []);
});

test('Permission policy only auto-allows work confined to the workspace', async (t) => {
  const workdir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-policy-test-')));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const decide = (request, ctx = {}) =>
    decidePermission(
      { title: 'x', kind: 'other', locations: [], ...request },
      {
        approvalMode: 'safe',
        workdir,
        isolated: true,
        sandboxed: false,
        interactive: true,
        orchestratorAttached: true,
        deniedPaths: [path.join(workdir, '.env')],
        ...ctx
      }
    );
  assert.equal(await decide({ kind: 'edit', locations: ['a.ts'] }), 'allow');
  assert.equal(await decide({ kind: 'edit', locations: ['a.ts'] }, { isolated: false }), 'ask');
  assert.equal(await decide({ kind: 'edit', locations: ['/etc/hosts'] }), 'ask');
  assert.equal(await decide({ kind: 'read', locations: ['.env'] }), 'ask');
  assert.equal(await decide({ kind: 'read' }), 'ask');
  assert.equal(await decide({ title: 'mcp__x-code-orchestrator__delegate_task' }), 'allow');
  assert.equal(await decide({ title: 'mcp__x-code-orchestrator__merge_task' }), 'ask');
  assert.equal(await decide({ title: 'mcp__x-code-orchestrator__list_notes', kind: 'execute' }), 'ask');
  assert.equal(await decide({ kind: 'execute' }, { interactive: false, sandboxed: true }), 'allow');
});

test('MCP bridge without merge rights refuses to merge', async (t) => {
  const { engine, project, conv } = await setup(t);
  const res = await engine.createMcpBridge(project.id, conv.id, { allowMerge: false }).mergeTask('any');
  assert.equal(res.ok, false);
  assert.match(res.error, /user approval/);
});
