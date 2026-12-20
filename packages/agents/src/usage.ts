import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AgentRecord, AgentStatItem, AgentUsageSnapshot, QuotaBar } from '@x-code/shared';

const execFileAsync = promisify(execFile);

function stripAnsi(raw: string): string {
  return raw
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .split('\n')
    .map((line) => {
      const parts = line.split('\r');
      return parts[parts.length - 1] ?? '';
    })
    .join('\n');
}

function parseAntigravityUsage(stdout: string): QuotaBar[] {
  const cleaned = stripAnsi(stdout);
  const bars: QuotaBar[] = [];

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('Quota:') || line.startsWith('Fetching')) continue;

    // Non-TTY tab-separated format:
    // "Gemini Models\tWeekly Limit Remaining\t63%\t2026-12-27T08:48:40Z"
    const tabCols = line.split('\t').map((c) => c.trim());
    if (tabCols.length >= 3 && tabCols[2].endsWith('%')) {
      const pct = Number.parseFloat(tabCols[2].replace('%', ''));
      if (Number.isFinite(pct)) {
        bars.push({
          group: tabCols[0],
          label: tabCols[1]
            .replace(/Weekly Limit Remaining/i, 'Haftalık Kalan')
            .replace(/Five Hour Limit Remaining/i, '5 Saatlik Kalan'),
          remainingPercent: Math.max(0, Math.min(100, pct)),
          resetAt: tabCols[3] || undefined
        });
        continue;
      }
    }

    // Fallback spaced-table format
    const m = line.match(/^(.+?)\s{2,}(.+?Limit Remaining)\s{2,}(\d+(?:\.\d+)?)%(?:\s{2,}(.+))?$/i);
    if (m) {
      bars.push({
        group: m[1].trim(),
        label: m[2]
          .replace(/Weekly Limit Remaining/i, 'Haftalık Kalan')
          .replace(/Five Hour Limit Remaining/i, '5 Saatlik Kalan'),
        remainingPercent: Math.max(0, Math.min(100, Number.parseFloat(m[3]))),
        resetAt: m[4]?.trim() || undefined
      });
    }
  }

  return bars;
}

function parseOpenCodeStats(stdout: string): AgentStatItem[] {
  const cleaned = stripAnsi(stdout);
  const stats: AgentStatItem[] = [];

  const sessions = cleaned.match(/(\d+)\s+sessions?\b/i);
  const prompts = cleaned.match(/(\d[\d.,km]*)\s+prompts?\b/i);
  const tokens = cleaned.match(/(\d[\d.,km]*)\s+tokens?\b/i);
  const success = cleaned.match(/(\d+(?:\.\d+)?%)\s+tool success/i);
  const activeDays = cleaned.match(/(\d+)\s+active days?/i);

  if (sessions) stats.push({ label: 'Oturum', value: sessions[1] });
  if (prompts) stats.push({ label: 'İstem', value: prompts[1] });
  if (tokens) stats.push({ label: 'Toplam Token', value: tokens[1].toUpperCase() });
  if (success) stats.push({ label: 'Araç Başarısı', value: success[1] });
  if (activeDays) stats.push({ label: 'Aktif Gün', value: activeDays[1] });

  return stats;
}

function parseKiloStats(stdout: string): AgentStatItem[] {
  const cleaned = stripAnsi(stdout);
  const stats: AgentStatItem[] = [];

  const pick = (label: string, re: RegExp) => {
    const m = cleaned.match(re);
    if (m?.[1]) stats.push({ label, value: m[1].trim() });
  };

  pick('Oturum', /Sessions\s+([0-9.,KMB]+)/i);
  pick('Mesaj', /Messages\s+([0-9.,KMB]+)/i);
  pick('Ort. Token/Oturum', /Avg Tokens\/Session\s+([0-9.,KMB]+)/i);
  pick('Girdi Token', /Input\s+([0-9.,KMB]+)/i);
  pick('Çıktı Token', /Output\s+([0-9.,KMB]+)/i);
  pick('Cache Okuma', /Cache Read\s+([0-9.,KMB]+)/i);

  return stats;
}

export async function probeAgentUsage(
  agent: AgentRecord,
  history: {
    rateLimitCount: number;
    rateLimitLast24h: number;
    lastRateLimitAt?: string;
    lastRateLimitError?: string;
    cooldownUntil?: string;
    xcodeTaskCount?: number;
  }
): Promise<AgentUsageSnapshot> {
  const quotas: QuotaBar[] = [];
  const stats: AgentStatItem[] = [];
  let source = 'X-code Kayıtları';
  let note: string | undefined;

  if (typeof history.xcodeTaskCount === 'number' && history.xcodeTaskCount > 0) {
    stats.push({ label: 'X-code Görevi', value: String(history.xcodeTaskCount) });
  }

  if (agent.status === 'installed' && agent.binaryPath) {
    try {
      if (agent.id === 'antigravity') {
        const { stdout, stderr } = await execFileAsync(agent.binaryPath, ['usage'], {
          timeout: 10_000,
          maxBuffer: 512 * 1024,
          env: { ...process.env, NO_COLOR: '1' }
        });
        const parsed = parseAntigravityUsage(`${stdout}\n${stderr}`);
        if (parsed.length > 0) {
          quotas.push(...parsed);
          source = 'agy usage (Canlı)';
        }
      } else if (agent.id === 'opencode') {
        const { stdout } = await execFileAsync(agent.binaryPath, ['stats'], {
          timeout: 8000,
          maxBuffer: 512 * 1024,
          env: { ...process.env, NO_COLOR: '1' }
        });
        const parsed = parseOpenCodeStats(stdout);
        if (parsed.length > 0) {
          stats.unshift(...parsed);
          source = 'opencode stats';
        }
        note = 'Sağlayıcı kalan kotası API üzerinden bildirilmez; 429 hataları otomatik kaydedilir.';
      } else if (agent.id === 'kilo') {
        const { stdout } = await execFileAsync(agent.binaryPath, ['stats'], {
          timeout: 8000,
          maxBuffer: 512 * 1024,
          env: { ...process.env, NO_COLOR: '1' }
        });
        const parsed = parseKiloStats(stdout);
        if (parsed.length > 0) {
          stats.unshift(...parsed);
          source = 'kilo stats';
        }
        note = 'Kalan kredi Kilo konsolundan takip edilir; 429 hataları otomatik kaydedilir.';
      } else if (agent.id === 'codex') {
        const idxPath = path.join(os.homedir(), '.codex', 'session_index.jsonl');
        try {
          const raw = await fs.readFile(idxPath, 'utf8');
          const count = raw.split('\n').filter((l) => l.trim()).length;
          stats.unshift({ label: 'Codex Oturumu', value: String(count) });
          source = '~/.codex/session_index.jsonl';
        } catch {
          // ignore
        }
        note = 'ChatGPT Codex kalan kotası CLI üzerinden açılmıyor; 429/kota hataları X-code tarafından kaydedilir.';
      } else if (agent.id === 'claude') {
        const sessDir = path.join(os.homedir(), '.claude', 'sessions');
        try {
          const files = await fs.readdir(sessDir);
          stats.unshift({ label: 'Claude Oturumu', value: String(files.length) });
          source = '~/.claude/sessions';
        } catch {
          // ignore
        }
        note = 'Claude Code 429 ve kullanım limitleri çalıştırma sırasında otomatik yakalanıp kaydedilir.';
      } else {
        note = 'Bu CLI kalan kotayı raporlamıyor; X-code 429/limit hatalarını ve yedek geçişleri otomatik kaydeder.';
      }
    } catch {
      note = 'Canlı kullanım verisi alınamadı — 429 geçmişi gösteriliyor.';
    }
  }

  let status: AgentUsageSnapshot['status'] = 'unknown';
  const activeCooldown =
    history.cooldownUntil && new Date(history.cooldownUntil).getTime() > Date.now();

  if (activeCooldown) {
    status = 'exhausted';
  } else if (quotas.length > 0) {
    const minPct = Math.min(...quotas.map((q) => q.remainingPercent));
    if (minPct <= 0) status = 'exhausted';
    else if (minPct <= 20) status = 'low';
    else status = 'ok';
  } else if (history.rateLimitLast24h > 0) {
    status = 'low';
  } else if (stats.length > 0) {
    status = 'ok';
  }

  return {
    agentId: agent.id,
    agentName: agent.name,
    accentColor: agent.accentColor,
    status,
    source,
    quotas,
    stats,
    rateLimitCount: history.rateLimitCount,
    rateLimitLast24h: history.rateLimitLast24h,
    lastRateLimitAt: history.lastRateLimitAt,
    lastRateLimitError: history.lastRateLimitError,
    cooldownUntil: activeCooldown ? history.cooldownUntil : undefined,
    checkedAt: new Date().toISOString(),
    note
  };
}
