import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  AGENT_CATALOG,
  type AgentCatalogEntry,
  type AgentModelOption,
  type AgentRecord,
  type AuthStatus,
  type ProtocolType,
  type ReasoningEffort
} from '@x-code/shared';
import { agentSupportsEffort, probeAgentModels } from './models.js';
import { findAllExecutables, findExecutable } from './toolchain.js';

const execFileAsync = promisify(execFile);

const modelCache = new Map<string, AgentModelOption[]>();

const DEFAULT_SPECIALTIES: Record<string, string[]> = {
  antigravity: ['Mimari', 'Frontend / UI', 'Güvenlik'],
  codex: ['Backend / API', 'Refactor', 'Hata Ayıklama'],
  devin: ['Hata Ayıklama', 'DevOps / CI', 'Backend / API'],
  opencode: ['Test & QA', 'Refactor'],
  kilo: ['Frontend / UI', 'Test & QA'],
  claude: ['Frontend / UI', 'Mimari', 'Güvenlik'],
  freebuff: ['Refactor', 'Test & QA'],
  gemini: ['Mimari', 'Güvenlik'],
  cursor: ['Frontend / UI', 'Refactor'],
  aider: ['Refactor', 'Hata Ayıklama'],
  goose: ['DevOps / CI', 'Backend / API']
};

export interface StoredAgentPrefs {
  enabled?: boolean;
  role?: AgentRecord['role'];
  preferredProtocol?: ProtocolType;
  selectedModel?: string;
  selectedEffort?: ReasoningEffort;
  specialties?: string[];
  fallbackPriority?: number;
}

async function isGuiElectronBinary(binPath: string, guiMarkers?: string[]): Promise<boolean> {
  let real = binPath;
  try {
    real = await fs.realpath(binPath);
  } catch {
    // ignore
  }
  const lowered = `${binPath} ${real}`.toLowerCase();
  if (guiMarkers?.some((m) => lowered.includes(m.toLowerCase()))) {
    return true;
  }

  // Electron app directory fingerprint (resources/app.asar or libffmpeg.so next to binary)
  const dir = path.dirname(real);
  for (const marker of ['resources/app.asar', 'libffmpeg.so', 'chrome-sandbox']) {
    try {
      await fs.access(path.join(dir, marker));
      return true;
    } catch {
      // not present
    }
  }
  return false;
}

async function probeVersion(binPath: string, args: string[] = ['--version']): Promise<string | undefined> {
  try {
    const { stdout, stderr } = await execFileAsync(binPath, args, {
      timeout: 4500,
      maxBuffer: 256 * 1024,
      env: { ...process.env, NO_COLOR: '1', CI: '1' }
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const match = combined.match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
    if (match) return match[0];
    const firstLine = combined.split('\n')[0]?.trim();
    return firstLine && firstLine.length < 48 ? firstLine : undefined;
  } catch {
    return undefined;
  }
}

async function probePassiveAuth(agentId: string): Promise<AuthStatus> {
  const home = os.homedir();
  const checkExists = async (paths: string[]): Promise<boolean> => {
    for (const p of paths) {
      try {
        await fs.access(p);
        return true;
      } catch {
        // continue
      }
    }
    return false;
  };

  switch (agentId) {
    case 'antigravity':
      return (await checkExists([path.join(home, '.gemini', 'antigravity')]))
        ? 'authenticated'
        : 'unknown';
    case 'claude':
      return process.env.ANTHROPIC_API_KEY ||
        (await checkExists([path.join(home, '.claude.json'), path.join(home, '.claude')]))
        ? 'authenticated'
        : 'unknown';
    case 'devin':
      return (await checkExists([
        path.join(home, '.local', 'share', 'devin'),
        path.join(home, '.config', 'devin')
      ]))
        ? 'authenticated'
        : 'unknown';
    case 'opencode':
      return (await checkExists([
        path.join(home, '.local', 'share', 'opencode'),
        path.join(home, '.config', 'opencode')
      ]))
        ? 'authenticated'
        : 'unknown';
    case 'kilo':
      return (await checkExists([
        path.join(home, '.config', 'kilo'),
        path.join(home, '.local', 'share', 'kilo')
      ]))
        ? 'authenticated'
        : 'unknown';
    case 'codex':
      return process.env.OPENAI_API_KEY ||
        (await checkExists([path.join(home, '.codex'), path.join(home, '.config', 'Codex')]))
        ? 'authenticated'
        : 'unknown';
    case 'freebuff':
      return (await checkExists([
        path.join(home, '.config', 'Freebuff'),
        path.join(home, '.config', 'freebuff-desktop'),
        path.join(home, '.freebuff')
      ]))
        ? 'authenticated'
        : 'unknown';
    case 'cursor':
      return (await checkExists([path.join(home, '.cursor'), path.join(home, '.config', 'Cursor')]))
        ? 'authenticated'
        : 'unknown';
    case 'gemini':
      return process.env.GEMINI_API_KEY || (await checkExists([path.join(home, '.gemini')]))
        ? 'authenticated'
        : 'unknown';
    default:
      return 'unknown';
  }
}

async function discoverSingleAgent(
  entry: AgentCatalogEntry,
  index: number,
  prefs?: StoredAgentPrefs,
  forceRefreshModels = false
): Promise<AgentRecord> {
  let cliBinaryPath: string | undefined;
  let guiOnlyFound = false;

  // 1. Check all matching binaries across PATH & isolated toolchain dir
  const candidates: string[] = [];
  for (const name of entry.binaryNames) {
    const matches = await findAllExecutables(name);
    candidates.push(...matches);
  }

  // 2. Also probe bundled desktop-app CLI paths (e.g. /usr/lib/chatgpt/resources/codex)
  for (const extraPath of entry.extraBinaryPaths ?? []) {
    try {
      await fs.access(extraPath, fs.constants.X_OK);
      const st = await fs.stat(extraPath);
      if (st.isFile()) candidates.push(extraPath);
    } catch {
      // not present
    }
  }

  for (const found of candidates) {
    const isBundledCli = (entry.extraBinaryPaths ?? []).includes(found);
    const isGui = !isBundledCli && (await isGuiElectronBinary(found, entry.guiMarkers));
    if (isGui) {
      guiOnlyFound = true;
      continue;
    }
    cliBinaryPath = found;
    break;
  }

  let acpBinaryPath: string | undefined;
  if (entry.acpAdapterBin) {
    acpBinaryPath = await findExecutable(entry.acpAdapterBin);
  }

  const headless = entry.headless !== false;
  const availableProtocols: ProtocolType[] = [];
  const hasNativeAcp = Boolean(cliBinaryPath && entry.acpArgs && entry.acpArgs.length > 0);
  if (acpBinaryPath || hasNativeAcp) {
    availableProtocols.push('acp');
  }
  if (cliBinaryPath && headless) {
    availableProtocols.push('cli');
  }
  if (cliBinaryPath && entry.supportsMcpConfig) {
    availableProtocols.push('mcp');
  }

  let version: string | undefined;
  if (cliBinaryPath) {
    const vArgs = entry.id === 'devin' ? ['version'] : ['--version'];
    version = await probeVersion(cliBinaryPath, vArgs);
  }

  const status: AgentRecord['status'] = cliBinaryPath
    ? 'installed'
    : guiOnlyFound
      ? 'gui_only'
      : 'not_installed';

  const authStatus: AuthStatus =
    status === 'installed' ? await probePassiveAuth(entry.id) : 'unknown';

  const preferredProtocol: ProtocolType =
    prefs?.preferredProtocol && availableProtocols.includes(prefs.preferredProtocol)
      ? prefs.preferredProtocol
      : availableProtocols[0] ?? entry.defaultProtocol;

  const enabled =
    status === 'installed' && headless && (prefs?.enabled ?? true);

  const role: AgentRecord['role'] =
    prefs?.role ?? (status === 'installed' ? 'chief_worker' : 'disabled');

  let statusNote: string | undefined;
  if (status === 'gui_only') {
    statusNote =
      'Masaüstü GUI sürümü tespit edildi (pencere açılmasını önlemek için CLI izole edildi). Başsız CLI sürümünü tek tıkla kurabilirsiniz.';
  } else if (status === 'installed' && !headless) {
    statusNote = 'Bu CLI yalnızca etkileşimli çalışıyor; X-code üzerinden görev verilemez.';
  } else if (status === 'installed' && entry.acpAdapterBin && !acpBinaryPath) {
    statusNote = `CLI hazır — daha zengin akış için '${entry.acpAdapterBin}' ACP köprüsünü tek tıkla kurabilirsiniz.`;
  } else if (status === 'installed' && availableProtocols.includes('acp')) {
    statusNote = 'Yerel ACP protokolü hazır.';
  }

  let modelOptions = modelCache.get(entry.id);
  if (!modelOptions || forceRefreshModels) {
    modelOptions = await probeAgentModels(entry, cliBinaryPath);
    modelCache.set(entry.id, modelOptions);
  }
  const models = modelOptions.map((m) => m.id);
  const selectedModel = prefs?.selectedModel ?? models[0] ?? entry.defaultModels[0] ?? 'default';
  const selectedEffort: ReasoningEffort = prefs?.selectedEffort ?? 'default';

  return {
    id: entry.id,
    name: entry.name,
    vendor: entry.vendor,
    description: entry.description,
    accentColor: entry.accentColor,
    enabled,
    role: enabled ? role : 'disabled',
    preferredProtocol,
    availableProtocols,
    status,
    authStatus,
    binaryPath: cliBinaryPath,
    acpBinaryPath,
    version,
    updateAvailable: false,
    models,
    modelOptions,
    selectedModel,
    selectedEffort,
    supportsEffort: agentSupportsEffort(entry.id),
    specialties: prefs?.specialties ?? entry.defaultSpecialties ?? DEFAULT_SPECIALTIES[entry.id] ?? [],
    fallbackPriority: prefs?.fallbackPriority ?? index + 1,
    installSpec: entry.installSpec,
    guiDetectedOnly: guiOnlyFound && !cliBinaryPath,
    statusNote,
    lastCheckedAt: new Date().toISOString()
  };
}

export async function discoverAllAgents(
  prefsMap: Record<string, StoredAgentPrefs> = {},
  forceRefreshModels = false
): Promise<AgentRecord[]> {
  const results = await Promise.all(
    AGENT_CATALOG.map((entry, idx) =>
      discoverSingleAgent(entry, idx, prefsMap[entry.id], forceRefreshModels)
    )
  );
  return results.sort((a, b) => a.fallbackPriority - b.fallbackPriority);
}
