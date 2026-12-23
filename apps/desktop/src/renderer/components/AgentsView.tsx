import React, { useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench
} from 'lucide-react';
import {
  SPECIALTY_PRESETS,
  type AgentRecord,
  type AgentRole,
  type AgentUpdatePatch,
  type ProtocolType,
  type ReasoningEffort
} from '@x-code/shared';

interface AgentsViewProps {
  agents: AgentRecord[];
  installLogs: string[];
  onRefresh: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onToggle: (agentId: string, enabled: boolean) => Promise<void>;
  onConfig: (agentId: string, patch: AgentUpdatePatch) => Promise<void>;
  onInstall: (agentId: string, target: 'cli' | 'acp') => Promise<void>;
  onUpdateAgent: (agentId: string) => Promise<void>;
  onClearLogs: () => void;
}

export const AgentsView: React.FC<AgentsViewProps> = ({
  agents,
  installLogs,
  onRefresh,
  onCheckUpdates,
  onToggle,
  onConfig,
  onInstall,
  onUpdateAgent,
  onClearLogs
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      await onCheckUpdates();
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleInstall = async (agentId: string, target: 'cli' | 'acp') => {
    setBusyId(`${agentId}:${target}`);
    try {
      await onInstall(agentId, target);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdate = async (agentId: string) => {
    setBusyId(`${agentId}:update`);
    try {
      await onUpdateAgent(agentId);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateAll = async () => {
    const targets = agents.filter((a) => a.status === 'installed' && a.updateAvailable);
    for (const t of targets) {
      await handleUpdate(t.id);
    }
  };

  const updateCount = agents.filter((a) => a.status === 'installed' && a.updateAvailable).length;

  return (
    <div className="h-full overflow-y-auto px-8 py-6 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight">Agents & Plugins</h1>
          <p className="text-[13px] text-zinc-400 mt-0.5">
            Cihazdaki tüm AI ajanları otomatik tanınır. İstediğin ajanı Şef seç, devre dışı bırak veya tek tıkla CLI / ACP sürümünü kur.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Yeniden Tara</span>
          </button>

          <button
            onClick={() => void handleCheckUpdates()}
            disabled={checkingUpdates}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors"
          >
            <ArrowUpCircle className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-pulse text-sky-400' : ''}`} />
            <span>Sürümleri Denetle</span>
          </button>

          {updateCount > 0 && (
            <button
              onClick={() => void handleUpdateAll()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] text-[12.5px] font-medium text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Tümünü Güncelle ({updateCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Protocol Priority Banner */}
      <div className="rounded-xl bg-[#141418] border border-white/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px]">
        <div className="flex items-center gap-2 text-zinc-300">
          <Cpu className="w-4 h-4 text-[#258cf4]" />
          <span className="font-medium text-white">Protokol Önceliği:</span>
          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-mono text-[11px]">
            1. ACP (Birincil)
          </span>
          <span className="text-zinc-600">→</span>
          <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/25 font-mono text-[11px]">
            2. CLI Stream
          </span>
          <span className="text-zinc-600">→</span>
          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25 font-mono text-[11px]">
            3. MCP (Son Seçenek & Şef Köprüsü)
          </span>
        </div>
        <span className="text-zinc-500">İzole araç dizini: ~/.local/share/x-code/toolchains</span>
      </div>

      {/* Agent Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {agents.map((agent) => {
          const isInstalled = agent.status === 'installed';
          const isGuiOnly = agent.status === 'gui_only';
          const canInstallAcp =
            isInstalled && Boolean(agent.installSpec.acpPackageName) && !agent.acpBinaryPath;
          const canInstallCli = !isInstalled && agent.installSpec.kind !== 'info_only';
          const canUpdate =
            isInstalled &&
            (agent.installSpec.kind === 'npm_local' || Boolean(agent.installSpec.updateCommand));

          return (
            <div
              key={agent.id}
              className={`rounded-xl border p-4 transition-all flex flex-col justify-between gap-3.5 ${
                isInstalled && agent.enabled
                  ? 'bg-[#151519] border-white/[0.09]'
                  : 'bg-[#111114] border-white/[0.05] opacity-85'
              }`}
            >
              <div>
                {/* Card Top */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0 shadow-sm"
                      style={{ backgroundColor: agent.accentColor }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[14px] font-semibold text-white">{agent.name}</h3>
                        <span className="text-[11px] text-zinc-500">{agent.vendor}</span>
                        {agent.version && (
                          <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                            v{agent.version}
                          </span>
                        )}
                        {agent.updateAvailable && agent.latestVersion && (
                          <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-[#258cf4]/20 text-sky-300 border border-[#258cf4]/40">
                            → v{agent.latestVersion}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">{agent.description}</p>
                    </div>
                  </div>

                  {/* Enable / Disable Toggle */}
                  {isInstalled && (
                    <button
                      disabled={agent.availableProtocols.length === 0}
                      onClick={() => void onToggle(agent.id, !agent.enabled)}
                      title={
                        agent.availableProtocols.length === 0
                          ? 'Bu ajan başsız (headless) görev kabul etmediği için etkinleştirilemez'
                          : agent.enabled
                            ? 'Ajanı Devre Dışı Bırak'
                            : 'Ajanı Etkinleştir'
                      }
                      className={`relative w-10 h-5 rounded-full transition-colors shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${
                        agent.enabled ? 'bg-[#258cf4]' : 'bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                          agent.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  )}
                </div>

                {/* Status / Protocol Badges */}
                <div className="flex items-center flex-wrap gap-1.5 mt-3">
                  {isInstalled ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                      <CheckCircle2 className="w-3 h-3" />
                      {agent.enabled ? 'Aktif' : 'Devre Dışı'}
                    </span>
                  ) : isGuiOnly ? (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-300 border border-amber-500/25">
                      <ShieldAlert className="w-3 h-3" />
                      Yalnızca GUI Kurulu
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-white/[0.05] text-zinc-400">
                      Kurulu Değil
                    </span>
                  )}

                  {agent.availableProtocols.map((p) => (
                    <span
                      key={p}
                      className={`text-[10.5px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                        p === agent.preferredProtocol
                          ? 'bg-[#258cf4]/15 border-[#258cf4]/40 text-sky-300'
                          : 'bg-white/[0.04] border-white/[0.07] text-zinc-400'
                      }`}
                    >
                      {p}
                    </span>
                  ))}

                  {agent.binaryPath && (
                    <span className="text-[10.5px] font-mono text-zinc-500 truncate max-w-[220px]" title={agent.binaryPath}>
                      {agent.binaryPath}
                    </span>
                  )}
                </div>

                {agent.statusNote && (
                  <p className="text-[11.5px] text-zinc-400 bg-white/[0.03] border border-white/[0.05] rounded-lg px-2.5 py-1.5 mt-2.5">
                    {agent.statusNote}
                  </p>
                )}

                {/* Agent Specialty Tags (used by Conductor for smart task routing) */}
                {isInstalled && (
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {SPECIALTY_PRESETS.map((tag) => {
                      const active = (agent.specialties ?? []).includes(tag);
                      return (
                        <button
                          key={tag}
                          disabled={!agent.enabled}
                          onClick={() => {
                            const current = agent.specialties ?? [];
                            const next = active
                              ? current.filter((t) => t !== tag)
                              : [...current, tag];
                            void onConfig(agent.id, { specialties: next });
                          }}
                          className={`text-[10.5px] px-1.5 py-0.5 rounded border transition-colors disabled:opacity-40 ${
                            active
                              ? 'bg-[#258cf4]/18 border-[#258cf4]/40 text-sky-200'
                              : 'bg-white/[0.02] border-white/[0.06] text-zinc-500 hover:text-zinc-300'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Controls Row */}
              <div className="pt-2.5 border-t border-white/[0.05] flex flex-wrap items-center justify-between gap-2">
                {isInstalled ? (
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      value={agent.role}
                      disabled={!agent.enabled}
                      onChange={(e) => void onConfig(agent.id, { role: e.target.value as AgentRole })}
                      className="bg-[#1b1b20] border border-white/[0.08] rounded-md px-2 py-1 text-[11.5px] text-zinc-200 focus:outline-none disabled:opacity-40"
                    >
                      <option value="chief_worker">Şef + İşçi</option>
                      <option value="worker">Sadece İşçi</option>
                      <option value="reviewer">Sadece İnceleyici</option>
                      <option value="disabled">Devre Dışı</option>
                    </select>

                    {agent.availableProtocols.length > 1 && (
                      <select
                        value={agent.preferredProtocol}
                        disabled={!agent.enabled}
                        onChange={(e) =>
                          void onConfig(agent.id, { preferredProtocol: e.target.value as ProtocolType })
                        }
                        className="bg-[#1b1b20] border border-white/[0.08] rounded-md px-2 py-1 text-[11.5px] text-zinc-200 font-mono uppercase focus:outline-none disabled:opacity-40"
                      >
                        {agent.availableProtocols.map((p) => (
                          <option key={p} value={p}>
                            {p.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    )}

                    <select
                      value={agent.selectedModel}
                      disabled={!agent.enabled}
                      onChange={(e) => void onConfig(agent.id, { selectedModel: e.target.value })}
                      className="bg-[#1b1b20] border border-white/[0.08] rounded-md px-2 py-1 text-[11.5px] text-zinc-200 focus:outline-none disabled:opacity-40 max-w-[200px]"
                    >
                      {(agent.modelOptions && agent.modelOptions.length > 0
                        ? agent.modelOptions
                        : agent.models.map((id) => ({ id, label: id }))
                      ).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>

                    {agent.supportsEffort && (
                      <select
                        value={agent.selectedEffort ?? 'default'}
                        disabled={!agent.enabled}
                        title="Akıl Yürütme (Reasoning Effort) Düzeyi"
                        onChange={(e) =>
                          void onConfig(agent.id, { selectedEffort: e.target.value as ReasoningEffort })
                        }
                        className="bg-[#1b1b20] border border-white/[0.08] rounded-md px-2 py-1 text-[11.5px] text-zinc-200 focus:outline-none disabled:opacity-40"
                      >
                        <option value="default">Effort: Auto</option>
                        <option value="none">None</option>
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="xhigh">XHigh</option>
                        <option value="max">Max</option>
                      </select>
                    )}
                  </div>
                ) : (
                  <button
                    onClick={() => void window.xcodeApi.openExternal(agent.installSpec.docsUrl)}
                    className="inline-flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-zinc-200"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Belgeler</span>
                  </button>
                )}

                <div className="flex items-center gap-1.5">
                  {canInstallAcp && (
                    <button
                      onClick={() => void handleInstall(agent.id, 'acp')}
                      disabled={busyId !== null}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11.5px] font-medium disabled:opacity-40 transition-colors"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>{busyId === `${agent.id}:acp` ? 'Kuruluyor...' : 'ACP Kur'}</span>
                    </button>
                  )}

                  {canInstallCli && (
                    <button
                      onClick={() => void handleInstall(agent.id, 'cli')}
                      disabled={busyId !== null}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#258cf4] hover:bg-[#3b9cff] text-white text-[11.5px] font-medium disabled:opacity-40 transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      <span>
                        {busyId === `${agent.id}:cli`
                          ? 'İndiriliyor...'
                          : agent.installSpec.acpPackageName
                            ? 'CLI + ACP Kur'
                            : 'CLI Kur'}
                      </span>
                    </button>
                  )}

                  {canUpdate && (
                    <button
                      onClick={() => void handleUpdate(agent.id)}
                      disabled={busyId !== null}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] font-medium border disabled:opacity-40 transition-colors ${
                        agent.updateAvailable
                          ? 'bg-[#258cf4]/20 border-[#258cf4]/40 text-sky-300 hover:bg-[#258cf4]/30'
                          : 'bg-white/[0.05] border-white/[0.08] text-zinc-300 hover:bg-white/[0.09]'
                      }`}
                    >
                      <Wrench className="w-3 h-3" />
                      <span>{busyId === `${agent.id}:update` ? 'Güncelleniyor...' : 'Güncelle'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Installer Terminal Log */}
      {installLogs.length > 0 && (
        <div className="rounded-xl bg-[#0a0a0c] border border-white/[0.08] overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.06] bg-white/[0.02]">
            <span className="flex items-center gap-2 text-[12px] text-zinc-300 font-medium">
              <Terminal className="w-3.5 h-3.5 text-[#258cf4]" />
              <span>Kurulum & Güncelleme Günlüğü</span>
            </span>
            <button onClick={onClearLogs} className="text-[11px] text-zinc-500 hover:text-zinc-300">
              Temizle
            </button>
          </div>
          <pre className="p-3.5 text-[11.5px] font-mono text-zinc-300 max-h-56 overflow-y-auto whitespace-pre-wrap">
            {installLogs.join('\n')}
          </pre>
        </div>
      )}
    </div>
  );
};
