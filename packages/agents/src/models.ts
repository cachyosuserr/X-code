import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AgentCatalogEntry, AgentModelOption, ReasoningEffort } from '@x-code/shared';

const execFileAsync = promisify(execFile);

const EFFORT_AGENTS = new Set(['antigravity', 'codex', 'claude', 'opencode', 'kilo']);

function stripAnsiAndSpinners(raw: string): string {
  // Remove ANSI escape sequences and spinner carriage-return prefixes
  return raw
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .split('\n')
    .map((line) => {
      const parts = line.split('\r');
      return parts[parts.length - 1] ?? '';
    })
    .join('\n');
}

function parseAntigravityModels(stdout: string): AgentModelOption[] {
  const cleaned = stripAnsiAndSpinners(stdout);
  const options: AgentModelOption[] = [];
  const seen = new Set<string>();

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('Fetching') || line.startsWith('Available')) continue;
    const match = line.match(/^([a-zA-Z0-9._:/-]+)(?:\t+|\s{2,})(.+)$/);
    if (!match) continue;
    const id = match[1].trim();
    const label = match[2].trim();
    if (seen.has(id)) continue;
    seen.add(id);

    const effortMatch = label.match(/\((None|Low|Medium|High|XHigh|Max)\)$/i);
    const badge = effortMatch ? effortMatch[1] : undefined;
    const baseName = label.replace(/\s*\([^)]+\)\s*$/, '').trim();
    const group = baseName || 'Antigravity';

    options.push({
      id,
      label,
      group,
      badge,
      efforts: ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max']
    });
  }

  return options;
}

function parseDevinModels(stdout: string): AgentModelOption[] {
  const cleaned = stripAnsiAndSpinners(stdout);
  const options: AgentModelOption[] = [];
  const seen = new Set<string>();
  let currentGroup = 'Devin';

  for (const rawLine of cleaned.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('Available models') || trimmed.startsWith('aliases:')) {
      continue;
    }

    // Group heading: e.g. "SWE-2.1 (swe-2.1)"
    if (!rawLine.startsWith(' ')) {
      currentGroup = trimmed.replace(/\s*\([^)]+\)\s*$/, '').trim() || trimmed;
      continue;
    }

    // Model row: "  swe-2-1-high   SWE-2.1 High   [262K context, Free]"
    const match = trimmed.match(/^([a-zA-Z0-9._:/-]+)\s{2,}(.+?)(?:\s+\[(.+)\])?$/);
    if (!match) continue;
    const id = match[1].trim();
    const label = match[2].trim();
    const meta = match[3]?.trim();
    if (seen.has(id)) continue;
    seen.add(id);

    let badge: string | undefined;
    if (meta) {
      if (/\bFree\b/i.test(meta)) badge = 'Free';
      else if (meta.includes('$')) badge = meta.split('·')[0]?.trim();
      else badge = meta.slice(0, 24);
    }

    options.push({
      id,
      label,
      group: currentGroup,
      badge,
      description: meta
    });
  }

  return options;
}

function parseSlashProviderModels(stdout: string, stripPrefix?: string): AgentModelOption[] {
  const cleaned = stripAnsiAndSpinners(stdout);
  const options: AgentModelOption[] = [];
  const seen = new Set<string>();

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.includes(' ') || !line.includes('/')) continue;
    if (seen.has(line)) continue;
    seen.add(line);

    const withoutPrefix =
      stripPrefix && line.startsWith(stripPrefix) ? line.slice(stripPrefix.length) : line;
    const parts = withoutPrefix.split('/');
    const group = parts.length > 1 ? parts[0].replace(/^~/, '') : 'Genel';
    const shortName = parts.slice(1).join('/') || withoutPrefix;
    const isFree = /[-:]free$/i.test(line);

    options.push({
      id: line,
      label: shortName,
      group,
      badge: isFree ? 'Free' : undefined
    });
  }

  return options;
}

async function probeCodexModels(): Promise<AgentModelOption[]> {
  const home = os.homedir();
  const options: AgentModelOption[] = [];
  const seen = new Set<string>();

  // 1. Read configured default model from ~/.codex/config.toml
  let configuredModel: string | undefined;
  try {
    const toml = await fs.readFile(path.join(home, '.codex', 'config.toml'), 'utf8');
    const m = toml.match(/^\s*model\s*=\s*"([^"]+)"/m);
    if (m?.[1]) configuredModel = m[1].trim();
  } catch {
    // ignore
  }

  // 2. Read ~/.codex/models_cache.json
  try {
    const raw = await fs.readFile(path.join(home, '.codex', 'models_cache.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        description?: string;
        visibility?: string;
        supported_in_api?: boolean;
        supported_reasoning_levels?: Array<{ effort?: string }>;
      }>;
    };

    const all = parsed.models ?? [];
    const listed = all.filter((m) => m.visibility === 'list');
    const others = all.filter(
      (m) =>
        m.visibility !== 'list' &&
        (m.slug === configuredModel ||
          (m.supported_in_api && m.slug && /^(gpt-|o[134])/i.test(m.slug)))
    );

    const pushItem = (
      m: (typeof all)[number],
      group: string,
      badge?: string
    ) => {
      if (!m.slug || seen.has(m.slug)) return;
      seen.add(m.slug);
      const efforts: ReasoningEffort[] = [
        'default',
        ...((m.supported_reasoning_levels ?? [])
          .map((r) => r.effort)
          .filter((e): e is ReasoningEffort =>
            Boolean(e && ['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(e))
          ))
      ];
      options.push({
        id: m.slug,
        label: m.display_name || m.slug,
        group,
        badge: m.slug === configuredModel ? 'Aktif Varsayılan' : badge,
        description: m.description,
        efforts: efforts.length > 1 ? efforts : ['default', 'low', 'medium', 'high', 'xhigh', 'max']
      });
    };

    // Put configured model first if present in cache
    const configEntry = all.find((m) => m.slug === configuredModel);
    if (configEntry) {
      pushItem(configEntry, 'ChatGPT Codex Planı', 'Aktif Varsayılan');
    } else if (configuredModel) {
      seen.add(configuredModel);
      options.push({
        id: configuredModel,
        label: configuredModel,
        group: 'ChatGPT Codex Planı',
        badge: 'Aktif Varsayılan',
        efforts: ['default', 'low', 'medium', 'high', 'xhigh', 'max']
      });
    }

    for (const m of listed) pushItem(m, 'ChatGPT Codex Planı');
    for (const m of others.slice(0, 20)) pushItem(m, 'Diğer Codex Modelleri');
  } catch {
    if (configuredModel) {
      options.push({
        id: configuredModel,
        label: configuredModel,
        group: 'ChatGPT Codex Planı',
        badge: 'Aktif Varsayılan',
        efforts: ['default', 'low', 'medium', 'high', 'xhigh', 'max']
      });
    }
  }

  return options;
}

function buildFallbackOptions(entry: AgentCatalogEntry): AgentModelOption[] {
  if (entry.id === 'claude') {
    const efforts: ReasoningEffort[] = ['default', 'low', 'medium', 'high', 'max'];
    return [
      { id: 'sonnet', label: 'Claude Sonnet (Latest)', group: 'Anthropic', badge: 'Önerilen', efforts },
      { id: 'opus', label: 'Claude Opus (Latest)', group: 'Anthropic', badge: 'Güçlü', efforts },
      { id: 'haiku', label: 'Claude Haiku (Latest)', group: 'Anthropic', badge: 'Hızlı', efforts },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', group: 'Belirli Sürümler', efforts },
      { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', group: 'Belirli Sürümler', efforts }
    ];
  }

  return entry.defaultModels.map((id) => ({
    id,
    label: id,
    group: entry.name,
    efforts: EFFORT_AGENTS.has(entry.id)
      ? ['default', 'low', 'medium', 'high', 'xhigh', 'max']
      : undefined
  }));
}

export function agentSupportsEffort(agentId: string): boolean {
  return EFFORT_AGENTS.has(agentId);
}

// Without an explicit choice the agent's own configured model must be used, not the first one listed
export async function probeAgentModels(
  entry: AgentCatalogEntry,
  binaryPath?: string
): Promise<AgentModelOption[]> {
  const efforts: ReasoningEffort[] = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];
  const options = (await listAgentModels(entry, binaryPath)).map((option) =>
    EFFORT_AGENTS.has(entry.id) ? { ...option, efforts: option.efforts ?? efforts } : option
  );
  if (options.some((o) => o.id === 'default' || o.id === 'auto')) return options;
  return [
    { id: 'default', label: 'Ajan varsayılanı', group: entry.name, efforts: options[0]?.efforts },
    ...options
  ];
}

async function listAgentModels(
  entry: AgentCatalogEntry,
  binaryPath?: string
): Promise<AgentModelOption[]> {
  if (!binaryPath) return buildFallbackOptions(entry);

  try {
    if (entry.id === 'antigravity') {
      const { stdout, stderr } = await execFileAsync(binaryPath, ['models'], {
        timeout: 9000,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1' }
      });
      const parsed = parseAntigravityModels(`${stdout}\n${stderr}`);
      if (parsed.length > 0) return parsed;
    } else if (entry.id === 'codex') {
      const parsed = await probeCodexModels();
      if (parsed.length > 0) return parsed;
    } else if (entry.id === 'devin') {
      const { stdout } = await execFileAsync(binaryPath, ['models'], {
        timeout: 8000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1' }
      });
      const parsed = parseDevinModels(stdout);
      if (parsed.length > 0) return parsed;
    } else if (entry.id === 'opencode') {
      const { stdout } = await execFileAsync(binaryPath, ['models'], {
        timeout: 8000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1' }
      });
      const parsed = parseSlashProviderModels(stdout);
      if (parsed.length > 0) return parsed;
    } else if (entry.id === 'kilo') {
      const { stdout } = await execFileAsync(binaryPath, ['models'], {
        timeout: 9000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1' }
      });
      const parsed = parseSlashProviderModels(stdout, 'kilo/');
      if (parsed.length > 0) return parsed;
    }
  } catch {
    // Fallback cleanly to defaults
  }

  return buildFallbackOptions(entry);
}
