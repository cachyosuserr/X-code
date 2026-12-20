import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  Crown,
  FolderGit2,
  GitBranch,
  Layers,
  Laptop,
  ListChecks,
  Plus,
  Radio,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  Users,
  Zap
} from 'lucide-react';
import type {
  AgentRecord,
  ApprovalMode,
  IsolationMode,
  OrchestrationMode,
  ProjectRecord
} from '@x-code/shared';

interface ComposerProps {
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onPickProject: () => void;
  agents: AgentRecord[];
  onToggleAgent: (agentId: string, enabled: boolean) => void;
  chiefAgentId: string;
  chiefModel: string;
  onSelectChief: (agentId: string, model: string) => void;
  mode: OrchestrationMode;
  onSelectMode: (mode: OrchestrationMode) => void;
  isolationMode: IsolationMode;
  onSelectIsolation: (mode: IsolationMode) => void;
  approvalMode: ApprovalMode;
  onSelectApproval: (mode: ApprovalMode) => void;
  bwrapAvailable: boolean;
  isBusy: boolean;
  onSend: (prompt: string, batchLines?: string[]) => void;
  onStop: () => void;
}

const MODE_META: Record<
  OrchestrationMode,
  { label: string; short: string; desc: string; icon: React.ReactNode }
> = {
  conductor: {
    label: 'Orkestra (Şef)',
    short: 'Şef',
    desc: 'Seçili Şef AI görevi planlar ve aktif diğer AI ajanlarına dağıtır',
    icon: <Crown className="w-3.5 h-3.5 text-amber-400" />
  },
  broadcast: {
    label: 'Toplu Görev',
    short: 'Toplu',
    desc: 'Aynı görevi veya satır bazlı görev listesini tüm aktif AI havuzuna paralel gönderir',
    icon: <Radio className="w-3.5 h-3.5 text-sky-400" />
  },
  arena: {
    label: 'Paralel Arena',
    short: 'Arena',
    desc: 'Aynı istemi tüm aktif AI ajanlarında paralel çalıştırır, diff ve skorları yan yana kıyaslar',
    icon: <Swords className="w-3.5 h-3.5 text-purple-400" />
  },
  direct: {
    label: 'Tekil Sohbet',
    short: 'Tekil',
    desc: 'Yalnızca seçili tek AI ajanı ile doğrudan iletişim kurar',
    icon: <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
  }
};

export const Composer: React.FC<ComposerProps> = ({
  projects,
  activeProject,
  onSelectProject,
  onPickProject,
  agents,
  onToggleAgent,
  chiefAgentId,
  chiefModel,
  onSelectChief,
  mode,
  onSelectMode,
  isolationMode,
  onSelectIsolation,
  approvalMode,
  onSelectApproval,
  bwrapAvailable,
  isBusy,
  onSend,
  onStop
}) => {
  const [text, setText] = useState('');
  const [splitLinesAsBatch, setSplitLinesAsBatch] = useState(false);
  const [openMenu, setOpenMenu] = useState<'project' | 'isolation' | 'chief' | 'roster' | 'mode' | 'approval' | null>(
    null
  );
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const installedAgents = agents.filter((a) => a.status === 'installed');
  const enabledAgents = installedAgents.filter((a) => a.enabled);
  const chief = agents.find((a) => a.id === chiefAgentId) ?? enabledAgents[0];

  const handleSubmit = () => {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    const batchLines =
      mode === 'broadcast' && splitLinesAsBatch
        ? trimmed
            .split('\n')
            .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
            .filter(Boolean)
        : undefined;
    setText('');
    onSend(trimmed, batchLines);
  };

  return (
    <div ref={containerRef} className="w-full max-w-[760px] mx-auto px-4 pb-5 pt-2 shrink-0">
      <div className="rounded-2xl bg-[#16161a] border border-white/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.55)] overflow-visible">
        {/* Top Context Bar — exact structure of reference screenshot */}
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/[0.05] text-[12px] text-zinc-400">
          <div className="flex items-center gap-3 flex-wrap">
            {/* Host */}
            <div className="flex items-center gap-1.5 text-zinc-300">
              <Laptop className="w-3.5 h-3.5 text-zinc-500" />
              <span>This computer</span>
              {bwrapAvailable && (
                <span
                  title="bubblewrap (bwrap) OS seviyesi sandbox aktif"
                  className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                >
                  <ShieldCheck className="w-2.5 h-2.5" />
                  bwrap
                </span>
              )}
            </div>

            {/* Project Picker */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'project' ? null : 'project')}
                className="flex items-center gap-1.5 text-zinc-300 hover:text-white transition-colors"
              >
                <FolderGit2 className="w-3.5 h-3.5 text-zinc-500" />
                <span>{activeProject?.name ?? 'Proje Seç'}</span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>
              {openMenu === 'project' && (
                <div className="absolute bottom-full left-0 mb-2 w-64 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-1.5 z-40">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        onSelectProject(p.id);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] flex items-center justify-between ${
                        p.id === activeProject?.id
                          ? 'bg-white/[0.1] text-white'
                          : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <span className="truncate">{p.name}</span>
                      <span className="text-[10px] text-zinc-500 font-mono">{p.gitBranch}</span>
                    </button>
                  ))}
                  <div className="my-1 border-t border-white/[0.06]" />
                  <button
                    onClick={() => {
                      setOpenMenu(null);
                      onPickProject();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] text-[#60a5fa] hover:bg-white/[0.06]"
                  >
                    + Başka Klasör Aç...
                  </button>
                </div>
              )}
            </div>

            {/* Isolation Mode Picker */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'isolation' ? null : 'isolation')}
                className="flex items-center gap-1.5 text-zinc-300 hover:text-white transition-colors"
              >
                <GitBranch className="w-3.5 h-3.5 text-zinc-500" />
                <span>{isolationMode === 'worktree' ? 'Isolated Worktrees' : 'Local Checkout'}</span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>
              {openMenu === 'isolation' && (
                <div className="absolute bottom-full left-0 mb-2 w-60 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-1.5 z-40">
                  <button
                    onClick={() => {
                      onSelectIsolation('worktree');
                      setOpenMenu(null);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-[12px] ${
                      isolationMode === 'worktree' ? 'bg-white/[0.1] text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="font-medium">Isolated Worktrees</div>
                    <div className="text-[11px] text-zinc-500">Her ajan ayrı git worktree + diff onayı</div>
                  </button>
                  <button
                    onClick={() => {
                      onSelectIsolation('local');
                      setOpenMenu(null);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-[12px] ${
                      isolationMode === 'local' ? 'bg-white/[0.1] text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="font-medium">Local Checkout</div>
                    <div className="text-[11px] text-zinc-500">Doğrudan çalışma klasöründe yürüt</div>
                  </button>
                </div>
              )}
            </div>
          </div>

          {mode === 'broadcast' && (
            <button
              onClick={() => setSplitLinesAsBatch((v) => !v)}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border transition-colors ${
                splitLinesAsBatch
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'border-white/[0.08] text-zinc-400 hover:text-zinc-200'
              }`}
              title="Her satırı ayrı bir görev olarak aktif AI havuzuna dağıt"
            >
              <ListChecks className="w-3 h-3" />
              <span>Satır = Görev</span>
            </button>
          )}
        </div>

        {/* Prompt Input */}
        <div className="px-3.5 pt-3 pb-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={3}
            placeholder={
              mode === 'conductor'
                ? `Orkestra Şefi (${chief?.name ?? 'AI'}) için görev yazın — diğer aktif AI'lara otomatik dağıtır...`
                : mode === 'arena'
                  ? `Paralel Arena: Aynı görevi aktif ${enabledAgents.length} AI ajanına aynı anda gönderip karşılaştırın...`
                  : mode === 'broadcast'
                    ? splitLinesAsBatch
                      ? 'Her satıra bir görev yazın (aktif AI havuzuna paralel dağıtılır)...'
                      : `Toplu Görev: Aktif ${enabledAgents.length} AI ajanına aynı anda komut verin...`
                    : `${chief?.name ?? 'AI'} ile doğrudan konuşun...`
            }
            className="w-full bg-transparent text-[13.5px] text-zinc-100 placeholder-zinc-500 resize-none focus:outline-none leading-relaxed max-h-48"
          />
        </div>

        {/* Bottom Controls Strip — matching screenshot */}
        <div className="flex items-center justify-between px-3 py-2.5 gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* + Button */}
            <button
              onClick={onPickProject}
              title="Proje Klasörü Ekle"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>

            {/* Chief / Conductor Agent + Model Selector */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'chief' ? null : 'chief')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-200 hover:bg-white/[0.07] transition-colors"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: chief?.accentColor ?? '#258cf4' }}
                />
                <span className="font-medium">
                  {mode === 'conductor' ? `Şef: ${chief?.name ?? 'Seç'}` : chief?.name ?? 'AI Seç'}
                </span>
                <span className="text-zinc-500 text-[11px]">{chiefModel}</span>
                {chief && (
                  <span className="text-[10px] px-1 py-0.2 rounded bg-white/[0.07] text-zinc-400 uppercase font-mono">
                    {chief.preferredProtocol}
                  </span>
                )}
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>

              {openMenu === 'chief' && (
                <div className="absolute bottom-full left-0 mb-2 w-72 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-2 z-40 space-y-1 max-h-80 overflow-y-auto">
                  <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                    Orkestra Şefi & Model Seçimi
                  </div>
                  {enabledAgents.length === 0 ? (
                    <div className="px-2 py-2 text-[12px] text-zinc-500">
                      Etkin kurulu ajan yok. Agents & Plugins sekmesinden açın.
                    </div>
                  ) : (
                    enabledAgents.map((a) => (
                      <div key={a.id} className="rounded-lg bg-white/[0.03] p-1.5">
                        <button
                          onClick={() => {
                            onSelectChief(a.id, a.selectedModel);
                            setOpenMenu(null);
                          }}
                          className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-[12px] ${
                            a.id === chiefAgentId
                              ? 'bg-[#258cf4]/20 text-white'
                              : 'text-zinc-200 hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: a.accentColor }} />
                            <span className="font-medium">{a.name}</span>
                          </span>
                          <span className="text-[10px] uppercase font-mono text-zinc-400">
                            {a.preferredProtocol}
                          </span>
                        </button>
                        <div className="flex flex-wrap gap-1 mt-1 px-2">
                          {a.models.map((m) => (
                            <button
                              key={m}
                              onClick={() => {
                                onSelectChief(a.id, m);
                                setOpenMenu(null);
                              }}
                              className={`text-[10.5px] px-1.5 py-0.5 rounded border transition-colors ${
                                a.id === chiefAgentId && chiefModel === m
                                  ? 'bg-[#258cf4]/25 border-[#258cf4]/50 text-sky-200'
                                  : 'border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Active Agents Quick Enable/Disable Roster */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'roster' ? null : 'roster')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] transition-colors"
                title="Aktif AI Ajanlarını Hızlıca Aç / Kapat"
              >
                <Users className="w-3.5 h-3.5 text-zinc-400" />
                <span className="tabular-nums">
                  {enabledAgents.length}/{installedAgents.length} AI
                </span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>

              {openMenu === 'roster' && (
                <div className="absolute bottom-full left-0 mb-2 w-72 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-2 z-40 space-y-1">
                  <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                    Aktif AI Havuzu (Aç / Devre Dışı Bırak)
                  </div>
                  {installedAgents.map((a) => (
                    <label
                      key={a.id}
                      className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-white/[0.05] cursor-pointer text-[12px]"
                    >
                      <span className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: a.accentColor }} />
                        <span className={a.enabled ? 'text-zinc-100' : 'text-zinc-500 line-through'}>
                          {a.name}
                        </span>
                        <span className="text-[10px] font-mono uppercase text-zinc-500">
                          {a.preferredProtocol}
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={a.enabled}
                        onChange={(e) => onToggleAgent(a.id, e.target.checked)}
                        className="accent-[#258cf4] w-3.5 h-3.5 rounded cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right side: Mode + Approval + Send */}
          <div className="flex items-center gap-1.5">
            {/* Orchestration Mode Picker */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'mode' ? null : 'mode')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-white/[0.07] transition-colors"
              >
                {MODE_META[mode].icon}
                <span>{MODE_META[mode].short}</span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>

              {openMenu === 'mode' && (
                <div className="absolute bottom-full right-0 mb-2 w-72 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-1.5 z-40 space-y-0.5">
                  {(Object.keys(MODE_META) as OrchestrationMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => {
                        onSelectMode(m);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors ${
                        mode === m ? 'bg-white/[0.1] text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-[12.5px] font-medium">
                        {MODE_META[m].icon}
                        <span>{MODE_META[m].label}</span>
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">{MODE_META[m].desc}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Approval / Turbo Picker */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'approval' ? null : 'approval')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-white/[0.07] transition-colors"
              >
                {approvalMode === 'turbo' ? (
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Layers className="w-3.5 h-3.5 text-zinc-400" />
                )}
                <span className="capitalize">{approvalMode === 'safe' ? 'Güvenli' : approvalMode === 'turbo' ? 'Turbo' : 'Plan'}</span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>

              {openMenu === 'approval' && (
                <div className="absolute bottom-full right-0 mb-2 w-56 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-1.5 z-40 space-y-0.5">
                  {(
                    [
                      ['safe', 'Güvenli', 'Diff ve risk onayı ister'],
                      ['turbo', 'Turbo', 'Hızlı otomatik izin akışı'],
                      ['plan', 'Plan (Salt-Okunur)', 'Yalnızca analiz ve plan']
                    ] as Array<[ApprovalMode, string, string]>
                  ).map(([val, lbl, sub]) => (
                    <button
                      key={val}
                      onClick={() => {
                        onSelectApproval(val);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] ${
                        approvalMode === val ? 'bg-white/[0.1] text-white' : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="font-medium">{lbl}</div>
                      <div className="text-[11px] text-zinc-500">{sub}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Primary Send / Stop Button */}
            {isBusy ? (
              <button
                onClick={onStop}
                title="Çalışan Ajanları Durdur"
                className="w-8 h-8 rounded-full bg-red-500/90 hover:bg-red-500 text-white flex items-center justify-center transition-colors shadow-md"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                onClick={handleSubmit}
                disabled={!text.trim()}
                title="Gönder (Enter)"
                className="w-8 h-8 rounded-full bg-[#258cf4] hover:bg-[#3b9cff] disabled:opacity-35 disabled:hover:bg-[#258cf4] text-white flex items-center justify-center transition-colors shadow-md"
              >
                <ArrowUp className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
