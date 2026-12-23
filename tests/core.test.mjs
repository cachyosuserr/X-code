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
  buildConversationContext,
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

test('Failed merges restore uncommitted edits, staged changes, and new files exactly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-restore-test-'));
  const git = async (...args) => (await execFileAsync('git', args, { cwd: dir })).stdout;
  const write = (name, content) => fs.writeFile(path.join(dir, name), content);
  await git('init', '-b', 'main');
  await write('.gitignore', '.x-code/\n');
  await write('a.txt', '1\n2\n3\n');
  await git('add', '.');
  await git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init');

  const wt = await createTaskWorktree(dir, 'restore-1');
  await fs.writeFile(path.join(wt.worktreePath, 'a.txt'), '1\nworker\n3\n');
  await fs.writeFile(path.join(wt.worktreePath, 'new.bin'), Buffer.from([0, 1, 2, 255]));
  const { diff } = await captureWorktreeDiff(wt.worktreePath);

  const failed = await mergeDiffWithRollback(dir, diff, 'exit 1');
  assert.equal(failed.ok, false);
  assert.equal(await git('status', '--porcelain'), '');

  await write('a.txt', '1\nuser\n3\n');
  await git('add', 'a.txt');
  const before = await git('status', '--porcelain');
  const conflict = await mergeDiffWithRollback(dir, diff, '');
  assert.equal(conflict.ok, false);
  assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), '1\nuser\n3\n');
  assert.equal(await git('status', '--porcelain'), before);

  await git('checkout', 'HEAD', '--', 'a.txt');
  assert.equal((await mergeDiffWithRollback(dir, diff, '')).ok, true);
  assert.deepEqual([...(await fs.readFile(path.join(dir, 'new.bin')))], [0, 1, 2, 255]);
  await fs.rm(dir, { recursive: true, force: true });
});

test('SQLite store updates task agent/model/protocol on conflict and cascades project deletion', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcode-store-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const engine = new XCodeEngine(dbPath);
  try {
    const proj = await engine.addProject(tmpDir);
    const conv = engine.createConversation({ projectId: proj.id, title: 'Store Test' });
    const now = new Date().toISOString();

    engine.store.addMessage({
      id: 'm-1',
      conversationId: conv.id,
      senderRole: 'user',
      content: 'hi',
      createdAt: now
    });
    engine.saveNote(proj.id, 'arch', 'strict');
    engine.saveAutomation({
      name: 'Nightly',
      projectId: proj.id,
      cronExpression: '0 2 * * *',
      mode: 'conductor',
      chiefAgentId: 'antigravity',
      workerAgentIds: [],
      prompt: 'check',
      enabled: true
    });

    const task = {
      id: 'task-fallback-1',
      conversationId: conv.id,
      projectId: proj.id,
      batchId: 'batch-1',
      agentId: 'antigravity',
      agentName: 'Antigravity',
      model: 'gemini-pro',
      protocol: 'acp',
      kind: 'worker',
      prompt: 'fix bug',
      status: 'running',
      filesChanged: [],
      riskLevel: 'low',
      riskReasons: [],
      outputText: '',
      createdAt: now
    };
    engine.store.saveTask(task);

    // Simulate rate-limit fallback + protocol downgrade
    engine.store.saveTask({
      ...task,
      agentId: 'codex',
      agentName: 'ChatGPT Codex',
      model: 'gpt-5-codex',
      protocol: 'cli',
      status: 'completed'
    });

    const reloaded = engine.store.getTask(task.id);
    assert.equal(reloaded?.agentId, 'codex');
    assert.equal(reloaded?.agentName, 'ChatGPT Codex');
    assert.equal(reloaded?.model, 'gpt-5-codex');
    assert.equal(reloaded?.protocol, 'cli');
    assert.equal(engine.store.listTasksByBatch('batch-1').length, 1);
    assert.equal(engine.store.countTasksByAgent().codex, 1);

    await assert.rejects(() => engine.reviseTask(task.id, 'try again'), /worktree/i);

    engine.deleteProject(proj.id);
    assert.equal(engine.store.getProject(proj.id), undefined);
    assert.equal(engine.listConversations(proj.id).length, 0);
    assert.equal(engine.listMessages(conv.id).length, 0);
    assert.equal(engine.listTasks({ projectId: proj.id }).length, 0);
    assert.equal(engine.listNotes(proj.id).length, 0);
    assert.equal(engine.listAutomations(proj.id).length, 0);
  } finally {
    engine.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('buildConversationContext formats recent turns, skips system messages, and respects size limits', () => {
  const now = new Date().toISOString();
  const empty = buildConversationContext([
    { id: 's1', conversationId: 'c1', senderRole: 'system', content: 'status', createdAt: now }
  ]);
  assert.equal(empty, '');

  const ctx = buildConversationContext(
    [
      { id: '1', conversationId: 'c1', senderRole: 'user', content: 'First question', createdAt: now },
      { id: 's2', conversationId: 'c1', senderRole: 'system', content: 'ignored system notice', createdAt: now },
      {
        id: '2',
        conversationId: 'c1',
        senderRole: 'chief',
        agentId: 'claude',
        agentName: 'Claude Code',
        content: 'A'.repeat(200),
        createdAt: now
      },
      { id: '3', conversationId: 'c1', senderRole: 'user', content: 'Follow-up request', createdAt: now }
    ],
    { maxCharsPerMessage: 60, maxTotalChars: 400 }
  );

  assert.doesNotMatch(ctx, /ignored system notice/);
  assert.match(ctx, /\[Kullanıcı\]:\nFirst question/);
  assert.match(ctx, /\[Şef · Claude Code\]:\nA{60}\n\.\.\. \[kısaltıldı\]/);
  assert.match(ctx, /\[Kullanıcı\]:\nFollow-up request/);
});
