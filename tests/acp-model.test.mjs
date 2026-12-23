import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { probeAgentModels } from '../packages/agents/dist/index.js';
import { executeWithProtocolNegotiation, matchAcpModel } from '../packages/protocols/dist/index.js';
import { getCatalogEntry } from '../packages/shared/dist/index.js';

const MOCK = `#!/usr/bin/env node
import readline from 'node:readline';
const send = (obj) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\\n');
const state = { model: 'base-medium', effort: 'medium' };
const configOptions = () => [
  { id: 'model', category: 'model', currentValue: state.model, options: [{ value: 'base-medium' }, { value: 'plain' }] },
  ...(state.model === 'plain' ? [] : [
    { id: 'effort', category: 'thought_level', currentValue: state.effort, options: [{ value: 'low' }, { value: 'medium' }] }
  ])
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: {} });
  else if (method === 'session/new') send({ id, result: { sessionId: 's1', configOptions: configOptions() } });
  else if (method === 'session/set_config_option') {
    const known = configOptions().find((o) => o.id === params.configId)?.options.some((o) => o.value === params.value);
    if (!known) return send({ id, error: { code: -32602, message: 'Invalid value' } });
    state[params.configId] = params.value;
    send({ id, result: { configOptions: configOptions() } });
  } else if (method === 'session/prompt') {
    send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: state.model + '|' + state.effort } } } });
    send({ id, result: {} });
  }
});
`;

async function run(t, model, effort) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-model-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const acp = path.join(dir, 'acp.mjs');
  const cli = path.join(dir, 'cli.sh');
  await fs.writeFile(acp, MOCK, { mode: 0o755 });
  await fs.writeFile(cli, '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
  const statuses = [];
  const res = await executeWithProtocolNegotiation({
    agent: {
      id: 'opencode',
      name: 'Mock',
      acpBinaryPath: acp,
      binaryPath: cli,
      preferredProtocol: 'acp',
      availableProtocols: ['acp', 'cli']
    },
    prompt: 'x',
    cwd: dir,
    model,
    effort,
    approvalMode: 'safe',
    onStatus: (s) => statuses.push(s)
  });
  return { res, statuses };
}

test('ACP applies the selected model and effort', async (t) => {
  const { res } = await run(t, 'base-medium', 'low');
  assert.equal(res.text, 'base-medium|low');
  assert.equal(res.model, 'base-medium');
});

test('ACP maps "<base>-<effort>" model ids to a model plus an effort', async (t) => {
  assert.equal((await run(t, 'base-low', 'default')).res.text, 'base-medium|low');
});

test('Default selection leaves the agent configuration untouched', async (t) => {
  assert.equal((await run(t, 'default', 'default')).res.text, 'base-medium|medium');
});

test('Unsupported effort is reported instead of failing the task', async (t) => {
  const { res, statuses } = await run(t, 'plain', 'low');
  assert.equal(res.ok, true);
  assert.ok(statuses.some((s) => s.includes('düşünme düzeyi ACP üzerinden sunulmuyor')));
});

test('A model rejected over ACP is retried over CLI with the exact id', async (t) => {
  const { res } = await run(t, 'other', 'low');
  assert.equal(res.protocol, 'cli');
  assert.equal(res.text, 'run x --model other#low');
});

test('Model matching never guesses between different models', () => {
  const available = ['adaptive', 'swe-2-1-medium', 'swe-2-1-priority', 'fusion-a-low-sidekick-b-high'];
  assert.deepEqual(matchAcpModel('swe-2-1-low', available), { value: 'swe-2-1-medium', effort: 'low' });
  assert.deepEqual(matchAcpModel('swe-2-1-high-priority', available), { value: 'swe-2-1-priority', effort: 'high' });
  assert.equal(matchAcpModel('swe-2-low', available), null);
  assert.equal(matchAcpModel('fusion-a-high-sidekick-b-high', available), null);
});

test('Agents default to their own configured model', async () => {
  for (const id of ['claude', 'codex', 'kilo']) {
    assert.equal((await probeAgentModels(getCatalogEntry(id)))[0].id, 'default');
  }
});
