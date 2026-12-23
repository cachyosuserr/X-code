import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[], timeout = 30_000): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, {
    cwd,
    timeout,
    maxBuffer: 10 * 1024 * 1024
  });
}

export async function inspectGitRepo(dir: string): Promise<{ isGitRepo: boolean; gitBranch: string; hasCommits: boolean }> {
  try {
    await runGit(dir, ['rev-parse', '--is-inside-work-tree']);
    let gitBranch = 'main';
    let hasCommits = false;
    try {
      const { stdout } = await runGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
      gitBranch = stdout.trim() || 'main';
      hasCommits = true;
    } catch {
      hasCommits = false;
    }
    return { isGitRepo: true, gitBranch, hasCommits };
  } catch {
    return { isGitRepo: false, gitBranch: 'no-git', hasCommits: false };
  }
}

export interface WorktreeHandle {
  worktreePath: string;
  branchName?: string;
  isolated: boolean;
}

export async function createTaskWorktree(projectDir: string, taskId: string): Promise<WorktreeHandle> {
  const gitInfo = await inspectGitRepo(projectDir);
  if (!gitInfo.isGitRepo || !gitInfo.hasCommits) {
    return { worktreePath: projectDir, isolated: false };
  }

  const baseDir = path.join(projectDir, '.x-code', 'worktrees');
  await fs.mkdir(baseDir, { recursive: true });
  const safeId = taskId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  const worktreePath = path.join(baseDir, safeId);
  const branchName = `x-code/task-${safeId}`;

  await runGit(projectDir, ['worktree', 'add', '-b', branchName, worktreePath, 'HEAD']);
  return { worktreePath, branchName, isolated: true };
}

export async function captureWorktreeDiff(worktreePath: string): Promise<{ diff: string; filesChanged: string[] }> {
  try {
    // Track newly created untracked files as intent-to-add so git diff includes them cleanly
    const { stdout: untracked } = await runGit(worktreePath, [
      'ls-files',
      '--others',
      '--exclude-standard'
    ]);
    const newFiles = untracked
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('.x-code/'));

    if (newFiles.length > 0) {
      await runGit(worktreePath, ['add', '-N', '--', ...newFiles]);
    }

    const { stdout: diff } = await runGit(worktreePath, ['diff', '--binary', '--no-renames', 'HEAD', '--', '.', ':!.x-code']);
    const { stdout: nameOnly } = await runGit(worktreePath, [
      'diff',
      '--name-only',
      '--no-renames',
      'HEAD',
      '--',
      '.',
      ':!.x-code'
    ]);
    const filesChanged = nameOnly
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    return { diff, filesChanged };
  } catch {
    return { diff: '', filesChanged: [] };
  }
}

export async function cleanupWorktree(
  projectDir: string,
  worktreePath?: string,
  branchName?: string
): Promise<void> {
  if (!worktreePath || worktreePath === projectDir) return;
  try {
    await runGit(projectDir, ['worktree', 'remove', '--force', worktreePath]);
  } catch {
    await fs.rm(worktreePath, { recursive: true, force: true }).catch(() => undefined);
  }
  if (branchName) {
    await runGit(projectDir, ['branch', '-D', branchName]).catch(() => undefined);
  }
}

export async function runVerifyCommand(
  cwd: string,
  verifyCommand: string
): Promise<{ passed: boolean; output: string }> {
  if (!verifyCommand.trim()) {
    return { passed: true, output: 'Doğrulama komutu tanımlı değil (atlandı).' };
  }
  try {
    const { stdout, stderr } = await execFileAsync('bash', ['-lc', verifyCommand], {
      cwd,
      timeout: 180_000,
      maxBuffer: 5 * 1024 * 1024
    });
    return { passed: true, output: `${stdout}\n${stderr}`.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      passed: false,
      output: `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`.trim()
    };
  }
}

// Restores the exact prior state, including uncommitted user edits and the staging area
async function snapshotPatchTargets(projectDir: string, patchPath: string): Promise<() => Promise<void>> {
  const { stdout: root } = await runGit(projectDir, ['rev-parse', '--show-toplevel']);
  const { stdout: indexRel } = await runGit(projectDir, ['rev-parse', '--git-path', 'index']);
  const { stdout: numstat } = await runGit(projectDir, ['apply', '--numstat', '-z', patchPath]);
  const targets = numstat
    .split('\0')
    .filter(Boolean)
    .map((entry) => path.join(root.trim(), entry.split('\t').slice(2).join('\t')));
  const files = [...targets, path.resolve(projectDir, indexRel.trim())];
  const saved = await Promise.all(
    files.map(async (file) => {
      const stat = await fs.lstat(file).catch(() => null);
      if (!stat) return { file };
      if (stat.isSymbolicLink()) return { file, link: await fs.readlink(file) };
      return { file, content: await fs.readFile(file), mode: stat.mode };
    })
  );
  return async () => {
    for (const { file, link, content, mode } of saved) {
      await fs.rm(file, { force: true });
      if (link === undefined && content === undefined) continue;
      await fs.mkdir(path.dirname(file), { recursive: true });
      if (link !== undefined) await fs.symlink(link, file);
      else if (content !== undefined) {
        await fs.writeFile(file, content);
        await fs.chmod(file, mode & 0o7777);
      }
    }
    // Rewritten files have new timestamps; exits non-zero when the user has unstaged edits
    await runGit(projectDir, ['update-index', '-q', '--refresh']).catch(() => undefined);
  };
}

export async function mergeDiffWithRollback(
  projectDir: string,
  diff: string,
  verifyCommand: string
): Promise<{ ok: boolean; verifyOutput?: string; error?: string }> {
  if (!diff.trim()) {
    return { ok: true, verifyOutput: 'Uygulanacak dosya değişikliği yok.' };
  }

  const tmpPatch = path.join(projectDir, '.x-code', `patch-${Date.now()}.diff`);
  await fs.mkdir(path.dirname(tmpPatch), { recursive: true });
  await fs.writeFile(tmpPatch, diff, 'utf8');

  let restore: (() => Promise<void>) | undefined;
  try {
    restore = await snapshotPatchTargets(projectDir, tmpPatch);
    await runGit(projectDir, ['apply', '--3way', tmpPatch]);
  } catch (err) {
    await restore?.();
    await fs.rm(tmpPatch, { force: true }).catch(() => undefined);
    return {
      ok: false,
      error: `Yama çakışması (git apply --3way): ${err instanceof Error ? err.message : String(err)}`
    };
  }

  const verify = await runVerifyCommand(projectDir, verifyCommand);
  if (!verify.passed) {
    await restore();
    await fs.rm(tmpPatch, { force: true }).catch(() => undefined);
    return {
      ok: false,
      verifyOutput: verify.output,
      error: 'Birleştirme sonrası doğrulama başarısız oldu — değişiklikler otomatik geri alındı (rollback).'
    };
  }

  await fs.rm(tmpPatch, { force: true }).catch(() => undefined);
  return { ok: true, verifyOutput: verify.output };
}
