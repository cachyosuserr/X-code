import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getCatalogEntry, type AgentRecord } from '@x-code/shared';
import { getToolchainDir } from './toolchain.js';

export type InstallTarget = 'cli' | 'acp';

export interface InstallResult {
  ok: boolean;
  output: string;
  error?: string;
}

async function ensureToolchainPackageJson(toolchainDir: string): Promise<void> {
  await fs.mkdir(toolchainDir, { recursive: true });
  const pkgPath = path.join(toolchainDir, 'package.json');
  try {
    await fs.access(pkgPath);
  } catch {
    await fs.writeFile(
      pkgPath,
      JSON.stringify({ name: 'x-code-managed-toolchains', private: true, version: '1.0.0' }, null, 2),
      'utf8'
    );
  }
}

function runStreamingCommand(
  command: string,
  args: string[],
  cwd: string,
  onLog?: (line: string) => void
): Promise<InstallResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let output = '';
    const emit = (buf: Buffer) => {
      const text = buf.toString('utf8');
      output += text;
      for (const line of text.split('\n')) {
        if (line.trim()) onLog?.(line);
      }
    };

    child.stdout.on('data', emit);
    child.stderr.on('data', emit);
    child.once('error', (err) => {
      resolve({ ok: false, output, error: err.message });
    });
    child.once('close', (code) => {
      resolve({
        ok: code === 0,
        output,
        error: code === 0 ? undefined : `Komut çıkış kodu: ${code}`
      });
    });
  });
}

export async function installAgentToolchain(
  agentId: string,
  target: InstallTarget = 'cli',
  onLog?: (line: string) => void
): Promise<InstallResult> {
  const entry = getCatalogEntry(agentId);
  if (!entry) {
    return { ok: false, output: '', error: `Bilinmeyen ajan: ${agentId}` };
  }

  const toolchainDir = getToolchainDir();
  await ensureToolchainPackageJson(toolchainDir);

  if (target === 'acp' && entry.installSpec.acpPackageName) {
    onLog?.(`ACP adaptörü kuruluyor: ${entry.installSpec.acpPackageName}...`);
    return runStreamingCommand(
      'npm',
      ['install', '--prefix', toolchainDir, `${entry.installSpec.acpPackageName}@latest`],
      toolchainDir,
      onLog
    );
  }

  if (entry.installSpec.kind === 'npm_local' && entry.installSpec.packageName) {
    const pkgs = [`${entry.installSpec.packageName}@latest`];
    if (entry.installSpec.acpPackageName) {
      pkgs.push(`${entry.installSpec.acpPackageName}@latest`);
    }
    onLog?.(`İzole araç dizinine kuruluyor: ${pkgs.join(', ')}...`);
    return runStreamingCommand(
      'npm',
      ['install', '--prefix', toolchainDir, ...pkgs],
      toolchainDir,
      onLog
    );
  }

  if (entry.installSpec.kind === 'command' && entry.installSpec.installCommand) {
    onLog?.(`Resmi kurulum çalıştırılıyor: ${entry.installSpec.installCommand}`);
    return runStreamingCommand('bash', ['-lc', entry.installSpec.installCommand], toolchainDir, onLog);
  }

  return {
    ok: false,
    output: '',
    error: entry.installSpec.notes ?? `Bu ajan manuel kurulum gerektirir: ${entry.installSpec.docsUrl}`
  };
}

export async function updateAgentToolchain(
  agentId: string,
  onLog?: (line: string) => void
): Promise<InstallResult> {
  const entry = getCatalogEntry(agentId);
  if (!entry) {
    return { ok: false, output: '', error: `Bilinmeyen ajan: ${agentId}` };
  }

  const toolchainDir = getToolchainDir();
  await ensureToolchainPackageJson(toolchainDir);

  if (entry.installSpec.kind === 'npm_local') {
    const pkgs: string[] = [];
    if (entry.installSpec.packageName) pkgs.push(`${entry.installSpec.packageName}@latest`);
    if (entry.installSpec.acpPackageName) pkgs.push(`${entry.installSpec.acpPackageName}@latest`);
    if (pkgs.length > 0) {
      onLog?.(`Güncelleniyor: ${pkgs.join(', ')}...`);
      return runStreamingCommand(
        'npm',
        ['install', '--prefix', toolchainDir, ...pkgs],
        toolchainDir,
        onLog
      );
    }
  }

  if (entry.installSpec.updateCommand) {
    onLog?.(`Güncelleme çalıştırılıyor: ${entry.installSpec.updateCommand}`);
    return runStreamingCommand('bash', ['-lc', entry.installSpec.updateCommand], toolchainDir, onLog);
  }

  return {
    ok: false,
    output: '',
    error: 'Bu ajan için otomatik güncelleme komutu tanımlı değil (sistem paket yöneticisiyle güncellenir).'
  };
}

async function fetchNpmLatestVersion(packageName: string): Promise<string | undefined> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    clearTimeout(timer);
    if (!res.ok) return undefined;
    const data = (await res.json()) as { version?: string };
    return data.version;
  } catch {
    return undefined;
  }
}

export async function checkAgentVersions(agents: AgentRecord[]): Promise<AgentRecord[]> {
  return Promise.all(
    agents.map(async (agent) => {
      const pkg = agent.installSpec.packageName;
      if (!pkg || agent.status !== 'installed') return agent;
      const latest = await fetchNpmLatestVersion(pkg);
      if (!latest) return agent;
      const updateAvailable = Boolean(agent.version && latest !== agent.version);
      return {
        ...agent,
        latestVersion: latest,
        updateAvailable
      };
    })
  );
}
