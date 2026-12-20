import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function getXCodeDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME;
  return xdg ? path.join(xdg, 'x-code') : path.join(os.homedir(), '.local', 'share', 'x-code');
}

export function getToolchainDir(): string {
  return path.join(getXCodeDataDir(), 'toolchains');
}

export function getToolchainBinDir(): string {
  return path.join(getToolchainDir(), 'node_modules', '.bin');
}

export function getSearchDirs(): string[] {
  const home = os.homedir();
  const pathEntries = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const extra = [
    getToolchainBinDir(),
    path.join(home, '.local', 'bin'),
    path.join(home, '.opencode', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    '/usr/local/bin',
    '/usr/bin'
  ];
  const unique = new Set<string>();
  for (const dir of [...extra, ...pathEntries]) {
    unique.add(dir);
  }
  return Array.from(unique);
}

export async function findAllExecutables(binaryName: string): Promise<string[]> {
  const dirs = getSearchDirs();
  const matches: string[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    const candidate = path.join(dir, binaryName);
    try {
      await fs.access(candidate, fs.constants.X_OK);
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        const real = await fs.realpath(candidate).catch(() => candidate);
        if (!seen.has(real)) {
          seen.add(real);
          matches.push(candidate);
        }
      }
    } catch {
      // keep scanning
    }
  }
  return matches;
}

export async function findExecutable(binaryName: string): Promise<string | undefined> {
  const all = await findAllExecutables(binaryName);
  return all[0];
}
