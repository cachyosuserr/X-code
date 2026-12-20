import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gauge,
  RefreshCw,
  RotateCcw,
  Trash2
} from 'lucide-react';
import type { AgentUsageSnapshot, RateLimitEvent } from '@x-code/shared';

interface LimitsViewProps {
  snapshots: AgentUsageSnapshot[];
  events: RateLimitEvent[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onClearCooldown: (agentId: string) => Promise<void>;
  onClearEvents: (agentId?: string) => Promise<void>;
}

function formatResetCountdown(iso?: string): string | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return iso;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return 'Sıfırlandı';
  const totalMin = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMin / (60 * 24));
  const hours = Math.floor((totalMin % (60 * 24)) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}g ${hours}s sonra`;
  if (hours > 0) return `${hours}s ${mins}dk sonra`;
  return `${mins}dk sonra`;
}

export const LimitsView: React.FC<LimitsViewProps> = ({
  snapshots,
  events,
  loading,
  onRefresh,
  onClearCooldown,
  onClearEvents
}) => {
  const [filterAgentId, setFilterAgentId] = useState<string>('all');

  const filteredEvents =
    filterAgentId === 'all' ? events : events.filter((e) => e.agentId === filterAgentId);

  const lowOrExhaustedCount = snapshots.filter(
    (s) => s.status === 'low' || s.status === 'exhausted'
  ).length;
  const total24hHits = snapshots.reduce((sum, s) => sum + s.rateLimitLast24h, 0);

  return (
    <div className="h-full overflow-y-auto px-8 py-6 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight flex items-center gap-2.5">
            <Gauge className="w-5 h-5 text-[#258cf4]" />
            <span>Limitler & Kotalar</span>
          </h1>
          <p className="text-[13px] text-zinc-400 mt-0.5">
            Cihazdaki tüm AI ajanlarının canlı kota/kullanım durumları ve kalıcı 429 / limit bitme kayıt geçmişi.
          </p>
        </div>

        <button
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[12.5px] text-zinc-200 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Taranıyor...' : 'Kotaları Yenile'}</span>
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl bg-[#151519] border border-white/[0.07] p-3.5">
          <div className="text-[11.5px] text-zinc-500">Takip Edilen Aktif AI</div>
          <div className="text-2xl font-semibold text-white mt-1 tabular-nums">
            {snapshots.length}
          </div>
        </div>
        <div className="rounded-xl bg-[#151519] border border-white/[0.07] p-3.5">
          <div className="text-[11.5px] text-zinc-500">Düşük Kota / Beklemede</div>
          <div
            className={`text-2xl font-semibold mt-1 tabular-nums ${
              lowOrExhaustedCount > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {lowOrExhaustedCount}
          </div>
        </div>
        <div className="rounded-xl bg-[#151519] border border-white/[0.07] p-3.5">
          <div className="text-[11.5px] text-zinc-500">Son 24 Saat 429 / Limit Hatası</div>
          <div
            className={`text-2xl font-semibold mt-1 tabular-nums ${
              total24hHits > 0 ? 'text-red-400' : 'text-zinc-200'
            }`}
          >
            {total24hHits}
          </div>
        </div>
      </div>

      {/* Per-Agent Quota Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {snapshots.length === 0 ? (
          <div className="md:col-span-2 rounded-xl border border-dashed border-white/[0.08] p-8 text-center text-[13px] text-zinc-500">
            Kota verisi yükleniyor veya kurulu AI ajanı bulunamadı...
          </div>
        ) : (
          snapshots.map((snap) => {
            const cooldownLabel = formatResetCountdown(snap.cooldownUntil);
            return (
              <div
                key={snap.agentId}
                className={`rounded-xl border p-4 space-y-3 flex flex-col justify-between ${
                  snap.status === 'exhausted'
                    ? 'bg-red-500/[0.04] border-red-500/30'
                    : snap.status === 'low'
                      ? 'bg-amber-500/[0.04] border-amber-500/25'
                      : 'bg-[#151519] border-white/[0.07]'
                }`}
              >
                <div className="space-y-3">
                  {/* Top Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: snap.accentColor }}
                      />
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-white">{snap.agentName}</div>
                        <div className="text-[11px] font-mono text-zinc-500">{snap.source}</div>
                      </div>
                    </div>

                    {snap.status === 'exhausted' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/30 text-red-300 font-medium shrink-0">
                        <AlertTriangle className="w-3 h-3" />
                        Limit Doldu
                      </span>
                    ) : snap.status === 'low' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium shrink-0">
                        <AlertTriangle className="w-3 h-3" />
                        Düşük Kota
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        Uygun
                      </span>
                    )}
                  </div>

                  {/* Active Cooldown Banner */}
                  {snap.cooldownUntil && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-red-500/10 border border-red-500/25 px-2.5 py-1.5 text-[11.5px] text-red-200">
                      <span className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Bekleme süresi: {cooldownLabel}</span>
                      </span>
                      <button
                        onClick={() => void onClearCooldown(snap.agentId)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 text-red-100 text-[11px]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Sıfırla
                      </button>
                    </div>
                  )}

                  {/* Live Quota Progress Bars */}
                  {snap.quotas.length > 0 && (
                    <div className="space-y-2.5">
                      {snap.quotas.map((q, idx) => {
                        const barColor =
                          q.remainingPercent <= 10
                            ? 'bg-red-500'
                            : q.remainingPercent <= 25
                              ? 'bg-amber-400'
                              : 'bg-emerald-400';
                        const resetText = formatResetCountdown(q.resetAt);
                        return (
                          <div key={idx} className="space-y-1">
                            <div className="flex items-center justify-between text-[11.5px] gap-2">
                              <span className="text-zinc-200 truncate">
                                <span className="font-medium">{q.group}</span>{' '}
                                <span className="text-zinc-500">· {q.label}</span>
                              </span>
                              <span className="font-mono font-semibold text-white shrink-0 tabular-nums">
                                %{Math.round(q.remainingPercent)}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${barColor}`}
                                style={{ width: `${Math.max(2, q.remainingPercent)}%` }}
                              />
                            </div>
                            {resetText && (
                              <div className="text-[10.5px] text-zinc-500 flex items-center gap-1">
                                <Clock className="w-2.5 h-2.5" />
                                <span>Yenilenme: {resetText}</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Usage Stats Grid */}
                  {snap.stats.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {snap.stats.map((st, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg bg-[#0f0f12] border border-white/[0.05] px-2.5 py-1.5"
                        >
                          <div className="text-[10px] text-zinc-500 truncate">{st.label}</div>
                          <div className="text-[12.5px] font-mono font-medium text-zinc-100 mt-0.5">
                            {st.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {snap.note && (
                    <p className="text-[11px] text-zinc-500 leading-relaxed">{snap.note}</p>
                  )}
                </div>

                {/* Bottom 429 Summary */}
                <div className="pt-2.5 border-t border-white/[0.05] flex items-center justify-between text-[11px] text-zinc-400">
                  <span>
                    Toplam 429/Limit: <strong className="text-zinc-200">{snap.rateLimitCount}</strong>
                    {snap.rateLimitLast24h > 0 && (
                      <span className="text-amber-300 ml-1.5">
                        (24s: {snap.rateLimitLast24h})
                      </span>
                    )}
                  </span>
                  {snap.lastRateLimitAt && (
                    <span className="font-mono text-zinc-500">
                      Son: {new Date(snap.lastRateLimitAt).toLocaleString('tr-TR')}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Persistent Rate-Limit Event Log */}
      <section className="rounded-xl bg-[#151519] border border-white/[0.07] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.06]">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-white">
            <Activity className="w-4 h-4 text-amber-400" />
            <span>Kalıcı Limit / 429 Kayıt Geçmişi ({filteredEvents.length})</span>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={filterAgentId}
              onChange={(e) => setFilterAgentId(e.target.value)}
              className="bg-[#0e0e11] border border-white/[0.08] rounded-md px-2 py-1 text-[11.5px] text-zinc-200 focus:outline-none"
            >
              <option value="all">Tüm Ajanlar</option>
              {snapshots.map((s) => (
                <option key={s.agentId} value={s.agentId}>
                  {s.agentName}
                </option>
              ))}
            </select>

            {filteredEvents.length > 0 && (
              <button
                onClick={() =>
                  void onClearEvents(filterAgentId === 'all' ? undefined : filterAgentId)
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.05] hover:bg-red-500/20 text-[11.5px] text-zinc-300 hover:text-red-300 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                <span>Temizle</span>
              </button>
            )}
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="p-8 text-center text-[12.5px] text-zinc-500">
            Henüz kaydedilmiş bir 429 / kota bitme olayı yok. Bir ajan limit sınırına ulaştığında otomatik olarak SQLite veritabanına kaydedilir ve yedek ajana geçilir.
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] max-h-80 overflow-y-auto">
            {filteredEvents.map((ev) => (
              <div key={ev.id} className="px-4 py-3 text-[12px] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-white">{ev.agentName}</span>
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                      {ev.model}
                    </span>
                    <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-red-500/15 text-red-300">
                      {ev.protocol} · 429
                    </span>
                    {ev.fallbackAgentName && (
                      <span className="text-[11px] text-emerald-300">
                        → Yedek: <strong>{ev.fallbackAgentName}</strong>
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500">
                    {new Date(ev.createdAt).toLocaleString('tr-TR')}
                  </span>
                </div>
                <p className="text-[11.5px] font-mono text-zinc-400 break-words line-clamp-2">
                  {ev.errorText}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
