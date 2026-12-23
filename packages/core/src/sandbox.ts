import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SpawnSpec } from '@x-code/protocols';

const execFileAsync = promisify(execFile);

const DEFAULT_SENSITIVE_PATTERNS = [
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '!.env.template',
  'credentials.json',
  'secrets.json',
  'id_rsa',
  'id_ed25519'
];

const SKIPPED_DIRS = new Set(['.git', '.x-code', 'node_modules']);

const SECRET_HOME_DIRS = ['.ssh', '.gnupg', '.aws', '.kube', '.config/gh'];

const SECRET_HOME_FILES = [
  '.netrc',
  '.npmrc',
  '.docker/config.json',
  '.local/share/x-code/x-code.sqlite',
  '.local/share/x-code/x-code.sqlite-wal',
  '.local/share/x-code/x-code.sqlite-shm'
];

// Paths (relative to $HOME) each agent needs to write for auth refresh, sessions and caches
const AGENT_STATE_PATHS: Record<string, string[]> = {
  antigravity: ['.gemini', '.antigravity', '.config/antigravity', '.cache/antigravity'],
  codex: ['.codex'],
  devin: ['.config/devin', '.local/share/devin', '.local/state/devin', '.cache/devin'],
  opencode: ['.config/opencode', '.local/share/opencode', '.local/state/opencode', '.cache/opencode'],
  kilo: [
    '.config/kilo',
    '.local/share/kilo',
    '.local/share/kilo-uts',
    '.local/state/kilo',
    '.local/state/kilo-sandbox-policy',
    '.cache/kilo'
  ],
  claude: ['.claude', '.claude.json', '.local/share/claude', '.local/state/claude', '.cache/claude'],
  freebuff: ['.config/manicode', '.config/freebuff', '.config/codebuff'],
  gemini: ['.gemini'],
  cursor: ['.cursor', '.config/cursor', '.local/share/cursor-agent'],
  aider: ['.aider', '.cache/aider'],
  goose: ['.config/goose', '.local/share/goose', '.local/state/goose']
};

let bwrapAvailableCache: boolean | null = null;

export async function isBwrapAvailable(): Promise<boolean> {
  if (bwrapAvailableCache !== null) return bwrapAvailableCache;
  try {
    await execFileAsync(
      'bwrap',
      ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--', 'true'],
      { timeout: 5000 }
    );
    bwrapAvailableCache = true;
  } catch {
    bwrapAvailableCache = false;
  }
  return bwrapAvailableCache;
}

interface IgnoreRule {
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

function compileIgnoreRule(line: string): IgnoreRule | null {
  let pattern = line.trim();
  if (!pattern || pattern.startsWith('#')) return null;
  const negated = pattern.startsWith('!');
  if (negated) pattern = pattern.slice(1);
  const dirOnly = pattern.endsWith('/');
  if (dirOnly) pattern = pattern.slice(0, -1);
  pattern = pattern.replace(/^\.\//, '/');
  const anchored = pattern.includes('/');
  pattern = pattern.replace(/^\//, '');
  if (!pattern) return null;

  const source = pattern.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (token) => {
    if (token === '**/') return '(?:.*/)?';
    if (token === '**') return '.*';
    if (token === '*') return '[^/]*';
    if (token === '?') return '[^/]';
    return `\\${token}`;
  });
  return { regex: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}$`), negated, dirOnly };
}

function realpathOrNull(target: string): string | null {
  try {
    return fs.realpathSync(target);
  } catch {
    return null;
  }
}

export async function findSensitiveFiles(workdir: string): Promise<string[]> {
  const custom = await fs.promises
    .readFile(path.join(workdir, '.agentignore'), 'utf8')
    .then((raw) => raw.split('\n'))
    .catch(() => []);
  const rules = [...DEFAULT_SENSITIVE_PATTERNS, ...custom]
    .map(compileIgnoreRule)
    .filter((rule): rule is IgnoreRule => rule !== null);

  const found = new Set<string>();
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(workdir, full);
      const isDir = entry.isDirectory();
      let sensitive = false;
      for (const rule of rules) {
        if ((!rule.dirOnly || isDir) && rule.regex.test(rel)) sensitive = !rule.negated;
      }
      if (sensitive) {
        const real = realpathOrNull(full);
        if (real) found.add(real);
      } else if (isDir && !SKIPPED_DIRS.has(entry.name)) {
        await walk(full);
      }
    }
  };
  await walk(workdir);
  return [...found];
}

export interface BwrapOptions {
  workdir: string;
  readOnly?: boolean;
  sensitiveFiles?: string[];
  agentId?: string;
  homeDir?: string;
  appDir?: string;
  command: string;
  args: string[];
}

export function buildBwrapSpawn(opts: BwrapOptions): SpawnSpec {
  const home = opts.homeDir ?? os.homedir();
  const existingInHome = (names: string[]) =>
    names
      .map((name) => realpathOrNull(path.join(home, name)))
      .filter((target): target is string => target !== null);

  const bwrapArgs: string[] = [
    '--die-with-parent',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp'
  ];

  // AppImage mounts itself under /tmp/.mount_*; re-bind it read-only so the bundled MCP bridge stays runnable
  const appDir = opts.appDir ?? process.env.APPDIR;
  if (appDir) {
    const realAppDir = realpathOrNull(appDir);
    if (realAppDir && (realAppDir === '/tmp' || realAppDir.startsWith('/tmp/'))) {
      bwrapArgs.push('--ro-bind', realAppDir, realAppDir);
    }
  }

  // Allow agent CLI auth/config caches that are needed for operation while keeping project isolated
  for (const target of existingInHome(AGENT_STATE_PATHS[opts.agentId ?? ''] ?? [])) {
    bwrapArgs.push('--bind', target, target);
  }

  // Mask highly sensitive credential directories & files inside $HOME.
  // Missing ones are skipped: bwrap cannot create mount points on the read-only root.
  for (const target of existingInHome(SECRET_HOME_DIRS)) {
    if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      bwrapArgs.push('--tmpfs', target);
    }
  }
  for (const target of existingInHome(SECRET_HOME_FILES)) {
    if (fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      bwrapArgs.push('--ro-bind', '/dev/null', target);
    }
  }

  bwrapArgs.push(opts.readOnly ? '--ro-bind' : '--bind', opts.workdir, opts.workdir);

  // Mask .env and .agentignore matches: files with 0-byte /dev/null, directories with an empty tmpfs
  for (const target of opts.sensitiveFiles ?? []) {
    if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      bwrapArgs.push('--tmpfs', target);
    } else {
      bwrapArgs.push('--ro-bind', '/dev/null', target);
    }
  }

  bwrapArgs.push('--chdir', opts.workdir, '--', opts.command, ...opts.args);

  return {
    command: 'bwrap',
    args: bwrapArgs
  };
}
