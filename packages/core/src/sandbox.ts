import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SpawnSpec } from '@x-code/protocols';

const execFileAsync = promisify(execFile);

const DEFAULT_SENSITIVE_NAMES = [
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  'credentials.json',
  'secrets.json',
  'id_rsa',
  'id_ed25519'
];

let bwrapAvailableCache: boolean | null = null;

export async function isBwrapAvailable(): Promise<boolean> {
  if (bwrapAvailableCache !== null) return bwrapAvailableCache;
  try {
    await execFileAsync('bwrap', ['--version'], { timeout: 2000 });
    bwrapAvailableCache = true;
  } catch {
    bwrapAvailableCache = false;
  }
  return bwrapAvailableCache;
}

export async function findSensitiveFiles(workdir: string): Promise<string[]> {
  const customPatterns: string[] = [];
  try {
    const raw = await fs.readFile(path.join(workdir, '.agentignore'), 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        customPatterns.push(trimmed);
      }
    }
  } catch {
    // no .agentignore
  }

  const candidates = new Set<string>([...DEFAULT_SENSITIVE_NAMES, ...customPatterns]);
  const existing: string[] = [];

  for (const name of candidates) {
    if (name.includes('*')) continue;
    const full = path.resolve(workdir, name);
    try {
      const st = await fs.stat(full);
      if (st.isFile()) existing.push(full);
    } catch {
      // ignore missing
    }
  }

  return existing;
}

export interface BwrapOptions {
  workdir: string;
  readOnly?: boolean;
  sensitiveFiles?: string[];
  command: string;
  args: string[];
}

export function buildBwrapSpawn(opts: BwrapOptions): SpawnSpec {
  const home = os.homedir();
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

  // Mask highly sensitive credential directories inside $HOME
  for (const secretDir of ['.ssh', '.gnupg', '.aws', '.kube']) {
    const target = path.join(home, secretDir);
    bwrapArgs.push('--tmpfs', target);
  }

  // Allow agent CLI auth/config caches that are needed for operation while keeping project isolated
  if (!opts.readOnly) {
    bwrapArgs.push('--bind', opts.workdir, opts.workdir);
  } else {
    bwrapArgs.push('--ro-bind', opts.workdir, opts.workdir);
  }

  // Mask .env and .agentignore sensitive files with 0-byte /dev/null
  for (const file of opts.sensitiveFiles ?? []) {
    bwrapArgs.push('--ro-bind', '/dev/null', file);
  }

  bwrapArgs.push('--chdir', opts.workdir, '--', opts.command, ...opts.args);

  return {
    command: 'bwrap',
    args: bwrapArgs
  };
}
