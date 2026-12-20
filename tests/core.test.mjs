import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { discoverAllAgents } from '../packages/agents/dist/index.js';
import {
  assessPatchRisk,
  captureWorktreeDiff,
  cleanupWorktree,
  createTaskWorktree,
  matchesCron,
  mergeDiffWithRollback,
  XCodeEngine
} from '../packages/core/dist/index.js';

const execFileAsync = promisify(execFile);

test('Risk assessment classifies auth, lockfiles, and normal files properly', () => {
  const low = assessPatchRisk(['src/utils/math.ts'], '+export const add = (a, b) => a + b;\n');
  assert.equal(low.riskLevel, 'low');

  const high = assessPatchRisk(['src/auth/jwt.ts'], '+const secret = "x";\n');
  assert.equal(high.riskLevel, 'high');
  assert.ok(high.riskReasons.length > 0);
});

test('Isolated git worktree captures diff, merges cleanly, and rolls back on failed verify', async () => {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-git-test-'));
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: repoDir });
  await execFileAsync('git', ['config', 'user.email', 'test@xcode.local'], { cwd: repoDir });
  await execFileAsync('git', ['config', 'user.name', 'X-code Test'], { cwd: repoDir });

  await fs.writeFile(path.join(repoDir, 'hello.txt'), 'line1\n', 'utf8');
  await execFileAsync('git', ['add', '.'], { cwd: repoDir });
  await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });

  const wt = await createTaskWorktree(repoDir, 'task-merge-1');
  assert.equal(wt.isolated, true);
  await fs.writeFile(path.join(wt.worktreePath, 'hello.txt'), 'line1\nline2\n', 'utf8');

  const { diff, filesChanged } = await captureWorktreeDiff(wt.worktreePath);
  assert.deepEqual(filesChanged, ['hello.txt']);
  assert.match(diff, /\+line2/);

  // 1. Failing post-merge verify must roll back automatically
  const failMerge = await mergeDiffWithRollback(repoDir, diff, 'exit 1');
  assert.equal(failMerge.ok, false);
  const afterRollback = await fs.readFile(path.join(repoDir, 'hello.txt'), 'utf8');
  assert.equal(afterRollback, 'line1\n');

  // 2. Passing post-merge verify must apply cleanly
  const okMerge = await mergeDiffWithRollback(repoDir, diff, 'exit 0');
  assert.equal(okMerge.ok, true);
  const afterApply = await fs.readFile(path.join(repoDir, 'hello.txt'), 'utf8');
  assert.equal(afterApply, 'line1\nline2\n');

  await cleanupWorktree(repoDir, wt.worktreePath, wt.branchName);
  await fs.rm(repoDir, { recursive: true, force: true });
});

test('XCodeEngine persists agent enable/disable toggles, projects, and automations in SQLite', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-engine-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const engine = new XCodeEngine(dbPath);
  await engine.init();

  const agents = engine.getAgents();
  assert.ok(agents.length >= 6);

  const firstInstalled = agents.find((a) => a.status === 'installed');
  if (firstInstalled) {
    await engine.toggleAgent(firstInstalled.id, false);
    assert.equal(engine.getAgent(firstInstalled.id)?.enabled, false);
    await engine.toggleAgent(firstInstalled.id, true);
    assert.equal(engine.getAgent(firstInstalled.id)?.enabled, true);
  }

  const proj = await engine.addProject(tmpDir);
  assert.equal(proj.path, tmpDir);

  const auto = engine.saveAutomation({
    name: 'Gece İncelemesi',
    projectId: proj.id,
    cronExpression: '0 2 * * *',
    mode: 'conductor',
    chiefAgentId: 'antigravity',
    workerAgentIds: ['devin', 'opencode'],
    prompt: 'Güvenlik taraması yap',
    enabled: true
  });
  assert.equal(engine.listAutomations(proj.id).length, 1);
  engine.deleteAutomation(auto.id);
  assert.equal(engine.listAutomations(proj.id).length, 0);

  engine.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('Cron scheduler expression matcher evaluates schedules accurately', () => {
  const sample = new Date(2026, 11, 20, 14, 30); // Sun Dec 20 2026 14:30
  assert.equal(matchesCron('30 14 * * *', sample), true);
  assert.equal(matchesCron('*/15 14 * * 0', sample), true);
  assert.equal(matchesCron('*/15 14 * * 7', sample), true);
  assert.equal(matchesCron('0 2 * * *', sample), false);
  assert.equal(matchesCron('invalid cron', sample), false);
});

test('Rate-limit events and cooldowns persist in SQLite and clear cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-rl-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const engine = new XCodeEngine(dbPath);
  await engine.init();

  engine.store.addRateLimitEvent({
    id: 'rl-1',
    agentId: 'antigravity',
    agentName: 'Antigravity',
    model: 'gemini-4-neon-high',
    protocol: 'cli',
    errorText: 'HTTP 429 quota exceeded',
    fallbackAgentId: 'devin',
    fallbackAgentName: 'Devin',
    createdAt: new Date().toISOString()
  });

  const future = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  engine.store.setAgentCooldown('antigravity', future);

  const events = engine.listRateLimitEvents(20, 'antigravity');
  assert.equal(events.length, 1);
  assert.equal(events[0].fallbackAgentId, 'devin');
  assert.ok(engine.store.getAgentCooldowns().antigravity);

  engine.clearAgentCooldown('antigravity');
  assert.equal(engine.store.getAgentCooldowns().antigravity, undefined);

  engine.clearRateLimitEvents('antigravity');
  assert.equal(engine.listRateLimitEvents(20, 'antigravity').length, 0);

  engine.close();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('Safe agent discovery detects local CLIs without spawning GUI apps', async () => {
  const found = await discoverAllAgents();
  const freebuff = found.find((a) => a.id === 'freebuff');
  assert.ok(freebuff);
  // Either gui_only, installed (headless codebuff), or not_installed — never crashes
  assert.ok(['gui_only', 'installed', 'not_installed'].includes(freebuff.status));
});
