import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  buildBwrapSpawn,
  findSensitiveFiles,
  isBwrapAvailable,
  summarizeAutomationRun
} from '../packages/core/dist/index.js';
import { executeWithProtocolNegotiation, isRateLimitedRun } from '../packages/protocols/dist/index.js';

const execFileAsync = promisify(execFile);

async function tempDir(t, base = os.tmpdir()) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(base, 'xcode-sandbox-test-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeFiles(root, files) {
  for (const [name, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), content);
  }
}

test('Sensitive files are found in nested directories and through .agentignore globs', async (t) => {
  const dir = await tempDir(t);
  await writeFiles(dir, {
    '.env.staging': 'x',
    '.env.example': 'x',
    'apps/api/.env': 'x',
    'certs/a.pem': 'x',
    'private/deep/key.txt': 'x',
    'src/index.ts': 'x',
    '.agentignore': '# comment\n*.pem\nprivate/\n'
  });
  const found = (await findSensitiveFiles(dir)).map((f) => path.relative(dir, f)).sort();
  assert.deepEqual(found, ['.env.staging', 'apps/api/.env', 'certs/a.pem', 'private']);
});

test('Sandbox starts without optional home dirs, isolates writes, and hides secrets', async (t) => {
  if (!(await isBwrapAvailable())) return t.skip('bwrap unavailable');
  // Outside /tmp, because the sandbox replaces /tmp with an empty tmpfs
  const root = await tempDir(t, path.resolve('node_modules'));
  const home = path.join(root, 'home');
  const work = path.join(root, 'work');
  await writeFiles(home, {
    '.codex/auth.json': 'ok',
    '.ssh/id': 'SSHKEY',
    '.netrc': 'NETRC_SECRET',
    '.npmrc': 'NPM_TOKEN',
    '.config/gh/hosts.yml': 'GH_TOKEN',
    '.local/share/x-code/x-code.sqlite': 'SQLITE_DATA',
    '.local/share/x-code/run/bridge.txt': 'BRIDGE_OK',
    'other.txt': 'ok'
  });
  await writeFiles(work, { '.env': 'TOKEN', 'private/key': 'PRIVATE' });

  const run = (script, extra = {}) => {
    const spec = buildBwrapSpawn({
      workdir: work,
      homeDir: home,
      agentId: 'codex',
      sensitiveFiles: [path.join(work, '.env'), path.join(work, 'private')],
      command: 'bash',
      args: ['-c', script],
      ...extra
    });
    return execFileAsync(spec.command, spec.args);
  };

  await run(`echo hi > out.txt && echo new > "${home}/.codex/session"`);
  assert.equal(await fs.readFile(path.join(work, 'out.txt'), 'utf8'), 'hi\n');
  assert.equal(await fs.readFile(path.join(home, '.codex/session'), 'utf8'), 'new\n');

  const { stdout } = await run(
    `cat .env "${home}/.netrc" "${home}/.npmrc" "${home}/.local/share/x-code/x-code.sqlite"; ls private "${home}/.ssh" "${home}/.config/gh"`
  );
  assert.doesNotMatch(stdout, /TOKEN|NETRC_SECRET|SQLITE_DATA|hosts\.yml|key|\bid\b/);

  const bridge = await run(`cat "${home}/.local/share/x-code/run/bridge.txt"`);
  assert.equal(bridge.stdout, 'BRIDGE_OK');

  // AppImage mounts under /tmp/.mount_* must stay read-only readable inside bwrap
  const appDir = await tempDir(t, os.tmpdir());
  await writeFiles(appDir, { 'resources/app.asar.unpacked/dist/main/mcp-bridge.cjs': 'BRIDGE_BUNDLE' });
  const appRead = await run(`cat "${appDir}/resources/app.asar.unpacked/dist/main/mcp-bridge.cjs"`, { appDir });
  assert.equal(appRead.stdout, 'BRIDGE_BUNDLE');
  await assert.rejects(run(`echo bad > "${appDir}/ro.txt"`, { appDir }));

  await assert.rejects(run(`echo bad > "${home}/other.txt"`));
  await assert.rejects(run(`echo bad > "${home}/.codex/x"`, { agentId: 'claude' }));
  await assert.rejects(run('echo bad > out.txt', { readOnly: true }));
});

const mockServer = (promptBody) => `#!/usr/bin/env node
import readline from 'node:readline';
const send = (obj) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\\n');
const text = (t) => send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } } });
let promptId;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') send({ id: msg.id, result: {} });
  else if (msg.method === 'session/new') send({ id: msg.id, result: { sessionId: 's1' } });
  else { ${promptBody} }
});
`;

async function runMock(t, promptBody, setup) {
  const dir = await tempDir(t);
  const cwd = path.join(dir, 'work');
  await fs.mkdir(cwd);
  await setup?.(dir, cwd);
  const acp = path.join(dir, 'acp.mjs');
  const cli = path.join(dir, 'cli.sh');
  await fs.writeFile(acp, mockServer(promptBody), { mode: 0o755 });
  await fs.writeFile(cli, `#!/bin/sh\necho run >> "${dir}/cli-runs"\necho cli-ok\n`, { mode: 0o755 });
  const res = await executeWithProtocolNegotiation({
    agent: {
      id: 'mock',
      name: 'Mock',
      acpBinaryPath: acp,
      binaryPath: cli,
      preferredProtocol: 'acp',
      availableProtocols: ['acp', 'cli', 'mcp']
    },
    prompt: 'x',
    cwd,
    approvalMode: 'safe',
    deniedPaths: [path.join(cwd, '.env')]
  });
  const cliRuns = await fs.readFile(path.join(dir, 'cli-runs'), 'utf8').catch(() => '');
  return { res, dir, cliRuns };
}

test('ACP failure after work started does not replay the prompt over CLI', async (t) => {
  const { res, cliRuns } = await runMock(t, `text('partial'); setTimeout(() => process.exit(3), 50);`);
  assert.equal(res.ok, false);
  assert.equal(res.protocol, 'acp');
  assert.equal(cliRuns, '');
});

test('ACP failure before any work falls back to CLI exactly once', async (t) => {
  const { res, cliRuns } = await runMock(t, 'process.exit(3);');
  assert.equal(res.ok, true);
  assert.equal(res.protocol, 'cli');
  assert.equal(cliRuns, 'run\n');
});

test('ACP file requests cannot escape through symlinks or read denied files', async (t) => {
  const body = `
    if (msg.method === 'session/prompt') {
      promptId = msg.id;
      send({ id: 'r1', method: 'fs/read_text_file', params: { path: 'link/secret' } });
      send({ id: 'r2', method: 'fs/read_text_file', params: { path: '.env' } });
      send({ id: 'w1', method: 'fs/write_text_file', params: { path: 'link/new', content: 'bad' } });
      send({ id: 'w2', method: 'fs/write_text_file', params: { path: 'a/b.txt', content: 'good' } });
    } else if (msg.id) {
      globalThis.out = [...(globalThis.out ?? []), msg.id + (msg.error ? ':denied' : ':ok')];
      if (globalThis.out.length === 4) { text(globalThis.out.sort().join(' ')); send({ id: promptId, result: {} }); }
    }`;
  const { res, dir } = await runMock(t, body, async (root, cwd) => {
    await writeFiles(root, { 'outside/secret': 'x', 'work/.env': 'x' });
    await fs.symlink(path.join(root, 'outside'), path.join(cwd, 'link'));
  });
  assert.equal(res.text, 'r1:denied r2:denied w1:denied w2:ok');
  assert.deepEqual(await fs.readdir(path.join(dir, 'outside')), ['secret']);
});

test('Rate limit words in a successful answer are not a rate limit', () => {
  assert.equal(isRateLimitedRun({ ok: true, text: 'Added rate limit middleware (429)', stderr: '' }), false);
  assert.equal(isRateLimitedRun({ ok: false, text: '', stderr: 'HTTP 429' }), true);
});

test('Automation status reflects failed tasks', () => {
  assert.equal(summarizeAutomationRun([{ status: 'completed' }]), 'completed');
  assert.match(summarizeAutomationRun([{ status: 'completed' }, { status: 'failed', agentName: 'Codex' }]), /1\/2.*Codex/);
});
