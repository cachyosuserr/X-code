import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { decidePermission, hostMcpBridge, resolveXCodeMcpCommand, XCodeEngine } from '../packages/core/dist/index.js';
import { connectMcpBridge, runCliSession } from '../packages/protocols/dist/index.js';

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
      { conversationId: conv.id, prompt: 'x', mode: 'direct', chiefAgentId: 'mock', isolationMode: 'local', approvalMode },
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
  assert.equal(await decide({ title: 'Calling list_workers from x-code-orchestrator' }), 'allow');
  assert.equal(await decide({ title: 'Calling merge_task from x-code-orchestrator' }), 'ask');
  assert.equal(await decide({ title: 'mcp__x-code-orchestrator__list_notes', kind: 'execute' }), 'ask');
  assert.equal(await decide({ kind: 'execute' }, { interactive: false, sandboxed: true }), 'allow');
});

test('MCP bridge without merge rights refuses to merge', async (t) => {
  const { engine, project, conv } = await setup(t);
  const res = await engine.createMcpBridge(project.id, conv.id, { allowMerge: false }).mergeTask('any');
  assert.equal(res.ok, false);
  assert.match(res.error, /user approval/);
});

test('Bridge calls are forwarded over the socket with results and errors', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-bridge-test-'));
  const host = await hostMcpBridge(
    {
      getTaskStatus: async (id) => ({ id }),
      mergeTask: async () => {
        throw new Error('denied');
      }
    },
    path.join(dir, 'b.sock')
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bridge = connectMcpBridge(host.socketPath);
  assert.deepEqual(await bridge.getTaskStatus('t1'), { id: 't1' });
  await assert.rejects(bridge.mergeTask('t1'), /denied/);
  await assert.rejects(bridge.constructor('x'), /Unknown bridge method/);
  host.close();
  await assert.rejects(bridge.getTaskStatus('t2'));
});

test('Cancelling kills helper processes that keep the pipes open', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-kill-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cli = path.join(dir, 'cli.sh');
  await fs.writeFile(cli, '#!/bin/sh\nsleep 30 &\nwait\n', { mode: 0o755 });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const res = await runCliSession({
    agent: { id: 'mock', name: 'Mock', binaryPath: cli },
    prompt: 'x',
    cwd: dir,
    approvalMode: 'safe',
    signal: controller.signal
  });
  assert.equal(res.ok, false);
  assert.ok(res.durationMs < 5000);
});

test('Bundled standalone MCP bridge runs outside node_modules and forwards MCP tool calls', async (t) => {
  const bundleSrc = path.resolve('apps/desktop/dist/main/mcp-bridge.cjs');
  const exists = await fs.access(bundleSrc).then(
    () => true,
    () => false
  );
  if (!exists) return t.skip('desktop mcp-bridge.cjs not built');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-mcp-bundle-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // Copy bundle into an isolated dir with no node_modules to mirror app.asar.unpacked
  const standaloneBundle = path.join(dir, 'mcp-bridge.cjs');
  await fs.copyFile(bundleSrc, standaloneBundle);

  const sockPath = path.join(dir, 'bridge.sock');
  const host = await hostMcpBridge(
    {
      listWorkers: async () => [{ id: 'codex', name: 'ChatGPT Codex' }]
    },
    sockPath
  );

  const resolved = await resolveXCodeMcpCommand(sockPath);
  assert.ok(resolved.args[0].endsWith('mcp-bridge.cjs'));

  const child = spawn(process.execPath, [standaloneBundle, '--connect', sockPath], {
    cwd: dir,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  t.after(() => {
    host.close();
    child.kill();
  });

  const rl = readline.createInterface({ input: child.stdout });
  const nextMessage = () =>
    new Promise((resolve) => {
      rl.once('line', (line) => resolve(JSON.parse(line)));
    });

  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } }
    })}\n`
  );
  const initRes = await nextMessage();
  assert.equal(initRes.id, 1);
  assert.equal(initRes.result.serverInfo.name, 'x-code-orchestrator');
  assert.equal(initRes.result.serverInfo.version, '2.3.0');

  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'list_workers', arguments: {} }
    })}\n`
  );
  const callRes = await nextMessage();
  assert.equal(callRes.id, 2);
  assert.match(callRes.result.content[0].text, /ChatGPT Codex/);

  child.stdin.end();
  await new Promise((resolve) => child.once('exit', resolve));
  host.close();
});
