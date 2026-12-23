import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  Crown,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitPullRequestDraft,
  ImagePlus,
  Layers,
  Laptop,
  ListChecks,
  MessageSquareMore,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  Users,
  X,
  Zap
} from 'lucide-react';
import type {
  AgentModelOption,
  AgentRecord,
  ApprovalMode,
  IsolationMode,
  OrchestrationMode,
  ProjectRecord,
  ReasoningEffort
} from '@x-code/shared';

interface ComposerProps {
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  onSelectProject: (id: string) => void;
  onPickProject: () => void;
  agents: AgentRecord[];
  onToggleAgent: (agentId: string, enabled: boolean) => void;
  onRefreshAgents: () => Promise<void>;
  chiefAgentId: string;
  chiefModel: string;
  chiefEffort: ReasoningEffort;
  onSelectChief: (agentId: string, model: string, effort?: ReasoningEffort) => void;
  mode: OrchestrationMode;
  onSelectMode: (mode: OrchestrationMode) => void;
  isolationMode: IsolationMode;
  onSelectIsolation: (mode: IsolationMode) => void;
  approvalMode: ApprovalMode;
  onSelectApproval: (mode: ApprovalMode) => void;
  bwrapAvailable: boolean;
  isBusy: boolean;
  projectFiles: string[];
  onSend: (
    prompt: string,
    opts?: { batchLines?: string[]; attachedFiles?: string[]; attachedImages?: string[] }
  ) => void;
  onStop: () => void;
}

const MODE_META: Record<
  OrchestrationMode,
  { label: string; short: string; desc: string; icon: React.ReactNode }
> = {
  conductor: {
    label: 'Orkestra (Şef)',
    short: 'Şef',
    desc: 'Seçili Şef AI görevi planlar ve uzmanlıklarına göre aktif diğer AI ajanlarına dağıtır',
    icon: <Crown className="w-3.5 h-3.5 text-amber-400" />
  },
  council: {
    label: 'Konsey (Tartışma)',
    short: 'Konsey',
    desc: 'Tüm aktif AI ajanları bağımsız mimari görüş üretir, Şef ortak nihai karar sentezler',
    icon: <MessageSquareMore className="w-3.5 h-3.5 text-cyan-400" />
  },
  pipeline: {
    label: 'Kodla → İncele → Düzelt',
    short: 'Zincir',
    desc: 'Bir AI kodu yazar, farklı bir AI ailesi çapraz inceler, sorun varsa otomatik revize edilir',
    icon: <GitPullRequestDraft className="w-3.5 h-3.5 text-emerald-400" />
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
    desc: 'Yalnızca seçili (veya @etiketli) tek AI ajanı ile doğrudan iletişim kurar',
    icon: <Sparkles className="w-3.5 h-3.5 text-zinc-300" />
  }
};

export const Composer: React.FC<ComposerProps> = ({
  projects,
  activeProject,
  onSelectProject,
  onPickProject,
  agents,
  onToggleAgent,
  onRefreshAgents,
  chiefAgentId,
  chiefModel,
  chiefEffort,
  onSelectChief,
  mode,
  onSelectMode,
  isolationMode,
  onSelectIsolation,
  approvalMode,
  onSelectApproval,
  bwrapAvailable,
  isBusy,
  projectFiles,
  onSend,
  onStop
}) => {
  const [text, setText] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [splitLinesAsBatch, setSplitLinesAsBatch] = useState(false);
  const [openMenu, setOpenMenu] = useState<
    'project' | 'isolation' | 'chief' | 'roster' | 'mode' | 'approval' | 'attach' | null
  >(null);
  const [focusedPickerAgentId, setFocusedPickerAgentId] = useState<string>(chiefAgentId);
  const [modelSearch, setModelSearch] = useState('');
  const [customModelInput, setCustomModelInput] = useState('');
  const [refreshingModels, setRefreshingModels] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFocusedPickerAgentId(chiefAgentId);
  }, [chiefAgentId]);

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

  const focusedAgent =
    enabledAgents.find((a) => a.id === focusedPickerAgentId) ?? chief ?? enabledAgents[0];

  const chiefModelLabel = useMemo(() => {
    const found = chief?.modelOptions?.find((m) => m.id === chiefModel);
    return found?.label ?? chiefModel;
  }, [chief, chiefModel]);

  const { groupedFocusedModels, totalFilteredModels, truncatedCount } = useMemo(() => {
    const options: AgentModelOption[] =
      focusedAgent?.modelOptions && focusedAgent.modelOptions.length > 0
        ? focusedAgent.modelOptions
        : (focusedAgent?.models ?? []).map((id) => ({ id, label: id, group: focusedAgent?.name }));

    const q = modelSearch.trim().toLowerCase();
    const filtered = q
      ? options.filter(
          (m) =>
            m.label.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            (m.group ?? '').toLowerCase().includes(q) ||
            (m.badge ?? '').toLowerCase().includes(q)
        )
      : options;

    const MAX_RENDER = 90;
    const visible = filtered.slice(0, MAX_RENDER);

    const groups = new Map<string, AgentModelOption[]>();
    for (const opt of visible) {
      const g = opt.group ?? focusedAgent?.name ?? 'Modeller';
      const arr = groups.get(g) ?? [];
      arr.push(opt);
      groups.set(g, arr);
    }
    return {
      groupedFocusedModels: Array.from(groups.entries()),
      totalFilteredModels: filtered.length,
      truncatedCount: Math.max(0, filtered.length - visible.length)
    };
  }, [focusedAgent, modelSearch]);

  const focusedEffort: ReasoningEffort =
    focusedAgent?.id === chiefAgentId ? chiefEffort : focusedAgent?.selectedEffort ?? 'default';

  const activeEfforts: ReasoningEffort[] = useMemo(() => {
    const targetModel = focusedAgent?.id === chiefAgentId ? chiefModel : focusedAgent?.selectedModel;
    const selectedOpt = focusedAgent?.modelOptions?.find((m) => m.id === targetModel);
    if (selectedOpt?.efforts && selectedOpt.efforts.length > 0) return selectedOpt.efforts;
    if (focusedAgent?.supportsEffort) return ['default', 'low', 'medium', 'high', 'xhigh', 'max'];
    return [];
  }, [focusedAgent, chiefAgentId, chiefModel]);

  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return { agents: [], files: [] };
    const q = mentionQuery.toLowerCase();
    const matchedAgents = enabledAgents.filter(
      (a) => a.id.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)
    );
    const matchedFiles = projectFiles
      .filter((f) => f.toLowerCase().includes(q))
      .slice(0, 12);
    return { agents: matchedAgents.slice(0, 6), files: matchedFiles };
  }, [mentionQuery, enabledAgents, projectFiles]);

  const handleTextChange = (val: string) => {
    setText(val);
    const match = val.match(/(?:^|\s)@([^\s]*)$/);
    setMentionQuery(match ? match[1] : null);
  };

  const applyMentionAgent = (agentId: string) => {
    setText((prev) => prev.replace(/@([^\s]*)$/, `@${agentId} `));
    setMentionQuery(null);
  };

  const applyMentionFile = (filePath: string) => {
    setAttachedFiles((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
    setText((prev) => prev.replace(/(?:^|\s)@([^\s]*)$/, ' ').trimStart());
    setMentionQuery(null);
  };

  const handlePickImages = async () => {
    setOpenMenu(null);
    const picked = await window.xcodeApi.pickImages();
    if (picked.length > 0) {
      setAttachedImages((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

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
    const filesToSend = attachedFiles.length > 0 ? [...attachedFiles] : undefined;
    const imagesToSend = attachedImages.length > 0 ? [...attachedImages] : undefined;
    setText('');
    setAttachedFiles([]);
    setAttachedImages([]);
    setMentionQuery(null);
    onSend(trimmed, { batchLines, attachedFiles: filesToSend, attachedImages: imagesToSend });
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

        {/* Attached Files & Images Chips */}
        {(attachedFiles.length > 0 || attachedImages.length > 0) && (
          <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5">
            {attachedFiles.map((f) => (
              <span
                key={f}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-sky-500/12 border border-sky-500/30 text-[11px] font-mono text-sky-200"
              >
                <FileCode2 className="w-3 h-3" />
                <span className="max-w-[200px] truncate">{f}</span>
                <button
                  onClick={() => setAttachedFiles((prev) => prev.filter((x) => x !== f))}
                  className="hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            {attachedImages.map((img) => (
              <span
                key={img}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-purple-500/12 border border-purple-500/30 text-[11px] font-mono text-purple-200"
              >
                <ImagePlus className="w-3 h-3" />
                <span className="max-w-[180px] truncate">{img.split('/').pop()}</span>
                <button
                  onClick={() => setAttachedImages((prev) => prev.filter((x) => x !== img))}
                  className="hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Prompt Input with @agent / @file Autocomplete Popover */}
        <div className="px-3.5 pt-3 pb-2 relative">
          {mentionQuery !== null &&
            (mentionMatches.agents.length > 0 || mentionMatches.files.length > 0) && (
              <div className="absolute bottom-full left-3.5 mb-2 w-80 max-h-64 overflow-y-auto rounded-xl bg-[#1c1c22] border border-white/[0.12] shadow-2xl p-1.5 z-50 space-y-1">
                {mentionMatches.agents.length > 0 && (
                  <div>
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      AI Ajanı Etiketle (@ajan)
                    </div>
                    {mentionMatches.agents.map((a) => (
                      <button
                        key={a.id}
                        onClick={() => applyMentionAgent(a.id)}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-white/[0.08] flex items-center justify-between text-[12px] text-zinc-200"
                      >
                        <span className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: a.accentColor }} />
                          <span>@{a.id}</span>
                          <span className="text-zinc-500 text-[11px]">{a.name}</span>
                        </span>
                        <span className="text-[10px] font-mono uppercase text-zinc-500">
                          {a.preferredProtocol}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {mentionMatches.files.length > 0 && (
                  <div>
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Proje Dosyası Ekle (@dosya)
                    </div>
                    {mentionMatches.files.map((f) => (
                      <button
                        key={f}
                        onClick={() => applyMentionFile(f)}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-white/[0.08] flex items-center gap-2 text-[11.5px] font-mono text-zinc-300 truncate"
                      >
                        <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span className="truncate">{f}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

          <textarea
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && mentionQuery !== null) {
                setMentionQuery(null);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={3}
            placeholder={
              mode === 'conductor'
                ? `Orkestra Şefi (${chief?.name ?? 'AI'}) için görev yazın... (@dosya veya @ajan etiketleyebilirsiniz)`
                : mode === 'council'
                  ? `Konsey: ${enabledAgents.length} AI bağımsız görüş üretsin, Şef nihai kararı sentezlesin...`
                  : mode === 'pipeline'
                    ? `Zincir (Kodla → İncele → Düzelt): ${chief?.name ?? 'AI'} yazsın, diğer AI çapraz incelesin...`
                    : mode === 'arena'
                      ? `Paralel Arena: Aynı görevi aktif ${enabledAgents.length} AI ajanına paralel gönderip kıyaslayın...`
                      : mode === 'broadcast'
                        ? splitLinesAsBatch
                          ? 'Her satıra bir görev yazın (aktif AI havuzuna paralel dağıtılır)...'
                          : `Toplu Görev: Aktif ${enabledAgents.length} AI ajanına aynı anda komut verin...`
                        : `${chief?.name ?? 'AI'} ile doğrudan konuşun (@dosya ekleyebilirsiniz)...`
            }
            className="w-full bg-transparent text-[13.5px] text-zinc-100 placeholder-zinc-500 resize-none focus:outline-none leading-relaxed max-h-48"
          />
        </div>

        {/* Bottom Controls Strip — matching screenshot */}
        <div className="flex items-center justify-between px-3 py-2.5 gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* + Context / Image / File Attachment Menu */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu(openMenu === 'attach' ? null : 'attach')}
                title="Dosya, Görsel veya @ajan Ekle"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.07] transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
              {openMenu === 'attach' && (
                <div className="absolute bottom-full left-0 mb-2 w-56 rounded-xl bg-[#1c1c21] border border-white/[0.1] shadow-2xl p-1.5 z-50 space-y-0.5 text-[12px]">
                  <button
                    onClick={() => {
                      setOpenMenu(null);
                      setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}@`);
                      setMentionQuery('');
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-zinc-200 hover:bg-white/[0.07] flex items-center gap-2"
                  >
                    <AtSign className="w-3.5 h-3.5 text-sky-400" />
                    <span>@Dosya veya @Ajan Ekle</span>
                  </button>
                  <button
                    onClick={() => void handlePickImages()}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-zinc-200 hover:bg-white/[0.07] flex items-center gap-2"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-purple-400" />
                    <span>Görsel / Ekran Görüntüsü Ekle</span>
                  </button>
                  <button
                    onClick={() => {
                      setOpenMenu(null);
                      onPickProject();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-zinc-200 hover:bg-white/[0.07] flex items-center gap-2"
                  >
                    <FolderGit2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Başka Proje Klasörü Aç</span>
                  </button>
                </div>
              )}
            </div>

            {/* Chief / Conductor Agent + Rich Searchable Model & Effort Selector */}
            <div className="relative">
              <button
                onClick={() => {
                  setFocusedPickerAgentId(chiefAgentId);
                  setModelSearch('');
                  setOpenMenu(openMenu === 'chief' ? null : 'chief');
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-200 hover:bg-white/[0.07] transition-colors max-w-[320px]"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: chief?.accentColor ?? '#258cf4' }}
                />
                <span className="font-medium shrink-0">
                  {mode === 'conductor' ? `Şef: ${chief?.name ?? 'Seç'}` : chief?.name ?? 'AI Seç'}
                </span>
                <span className="text-zinc-400 text-[11.5px] truncate">{chiefModelLabel}</span>
                {chiefEffort !== 'default' && chief?.supportsEffort && (
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#258cf4]/20 text-sky-300 uppercase font-mono shrink-0">
                    {chiefEffort}
                  </span>
                )}
                {chief && (
                  <span className="text-[10px] px-1 py-0.2 rounded bg-white/[0.07] text-zinc-400 uppercase font-mono shrink-0">
                    {chief.preferredProtocol}
                  </span>
                )}
                <ChevronDown className="w-3 h-3 text-zinc-500 shrink-0" />
              </button>

              {openMenu === 'chief' && (
                <div className="absolute bottom-full left-0 mb-2 w-[580px] max-w-[92vw] h-[430px] rounded-2xl bg-[#18181d] border border-white/[0.11] shadow-[0_20px_60px_rgba(0,0,0,0.75)] flex overflow-hidden z-50">
                  {/* Left Column: Enabled Agents */}
                  <div className="w-[195px] shrink-0 bg-[#131317] border-r border-white/[0.06] flex flex-col">
                    <div className="px-3 py-2.5 border-b border-white/[0.06] text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                      AI Ajanları ({enabledAgents.length})
                    </div>
                    <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
                      {enabledAgents.length === 0 ? (
                        <div className="px-2 py-3 text-[12px] text-zinc-500">
                          Etkin kurulu ajan yok.
                        </div>
                      ) : (
                        enabledAgents.map((a) => {
                          const isFocused = a.id === focusedAgent?.id;
                          const isSelectedChief = a.id === chiefAgentId;
                          return (
                            <button
                              key={a.id}
                              onClick={() => {
                                setFocusedPickerAgentId(a.id);
                                setModelSearch('');
                              }}
                              className={`w-full text-left px-2.5 py-2 rounded-xl transition-colors ${
                                isFocused
                                  ? 'bg-white/[0.1] text-white'
                                  : 'text-zinc-300 hover:bg-white/[0.05]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: a.accentColor }}
                                  />
                                  <span className="text-[12.5px] font-medium truncate">{a.name}</span>
                                </span>
                                {isSelectedChief && <Crown className="w-3 h-3 text-amber-400 shrink-0" />}
                              </div>
                              <div className="flex items-center justify-between mt-1 pl-4 text-[10px] text-zinc-500 font-mono">
                                <span className="uppercase">{a.preferredProtocol}</span>
                                <span>{a.modelOptions?.length || a.models.length} model</span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Right Column: Searchable Grouped Models + Reasoning Effort */}
                  <div className="flex-1 flex flex-col min-w-0">
                    {/* Search + Refresh Header */}
                    <div className="p-2.5 border-b border-white/[0.06] flex items-center gap-2">
                      <div className="flex-1 flex items-center gap-2 bg-[#101014] border border-white/[0.08] rounded-lg px-2.5 py-1.5">
                        <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <input
                          autoFocus
                          value={modelSearch}
                          onChange={(e) => setModelSearch(e.target.value)}
                          placeholder={`${focusedAgent?.name ?? 'AI'} modellerinde ara (ör. neon, opus, astra, swe)...`}
                          className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 focus:outline-none"
                        />
                      </div>
                      <button
                        onClick={async () => {
                          setRefreshingModels(true);
                          try {
                            await onRefreshAgents();
                          } finally {
                            setRefreshingModels(false);
                          }
                        }}
                        disabled={refreshingModels}
                        title="Cihazdaki güncel model listelerini yeniden çek"
                        className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshingModels ? 'animate-spin' : ''}`} />
                      </button>
                    </div>

                    {/* Grouped Model List */}
                    <div className="flex-1 overflow-y-auto p-2 space-y-3">
                      {groupedFocusedModels.length === 0 ? (
                        <div className="py-10 text-center text-[12px] text-zinc-500">
                          Aramayla eşleşen model bulunamadı.
                        </div>
                      ) : (
                        groupedFocusedModels.map(([groupName, items]) => (
                          <div key={groupName} className="space-y-1">
                            <div className="px-2 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500">
                              {groupName}
                            </div>
                            {items.map((opt) => {
                              const isActive =
                                focusedAgent?.id === chiefAgentId && chiefModel === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  onClick={() => {
                                    if (!focusedAgent) return;
                                    onSelectChief(focusedAgent.id, opt.id, focusedEffort);
                                    setOpenMenu(null);
                                  }}
                                  className={`w-full text-left px-2.5 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                                    isActive
                                      ? 'bg-[#258cf4]/18 border-[#258cf4]/45 text-white'
                                      : 'bg-transparent border-transparent hover:bg-white/[0.05] text-zinc-200'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-[12.5px] font-medium truncate">
                                        {opt.label}
                                      </span>
                                      {opt.badge && (
                                        <span
                                          className={`text-[10px] px-1.5 py-0.2 rounded-md font-medium shrink-0 ${
                                            opt.badge.toLowerCase() === 'free'
                                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                                              : 'bg-white/[0.08] text-zinc-300'
                                          }`}
                                        >
                                          {opt.badge}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10.5px] font-mono text-zinc-500 truncate mt-0.5">
                                      {opt.id}
                                    </div>
                                  </div>
                                  {isActive && <Check className="w-4 h-4 text-[#60a5fa] shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        ))
                      )}
                      {truncatedCount > 0 && (
                        <div className="px-2 py-2 text-center text-[11px] text-zinc-500 border-t border-white/[0.05]">
                          +{truncatedCount} model daha var (toplam {totalFilteredModels}) — yukarıdan arayın
                        </div>
                      )}
                    </div>

                    {/* Reasoning Effort Bar + Custom Model Input */}
                    <div className="p-2.5 border-t border-white/[0.06] bg-[#131317] space-y-2">
                      {activeEfforts.length > 0 && focusedAgent && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-zinc-400 shrink-0">Düşünme Düzeyi:</span>
                          <div className="flex items-center gap-1 flex-wrap justify-end">
                            {activeEfforts.map((eff) => (
                              <button
                                key={eff}
                                onClick={() =>
                                  onSelectChief(
                                    focusedAgent.id,
                                    focusedAgent.id === chiefAgentId
                                      ? chiefModel
                                      : focusedAgent.selectedModel,
                                    eff
                                  )
                                }
                                className={`px-2 py-0.5 rounded-md text-[10.5px] capitalize border transition-colors ${
                                  focusedEffort === eff
                                    ? 'bg-[#258cf4]/25 border-[#258cf4]/50 text-sky-200 font-medium'
                                    : 'border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                {eff === 'default' ? 'Auto' : eff}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {focusedAgent && (
                        <div className="flex items-center gap-1.5">
                          <input
                            value={customModelInput}
                            onChange={(e) => setCustomModelInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && customModelInput.trim()) {
                                onSelectChief(focusedAgent.id, customModelInput.trim(), focusedEffort);
                                setCustomModelInput('');
                                setOpenMenu(null);
                              }
                            }}
                            placeholder="Özel model ID gir (Enter)..."
                            className="flex-1 bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2.5 py-1 text-[11px] font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-[#258cf4]/40"
                          />
                          <button
                            disabled={!customModelInput.trim()}
                            onClick={() => {
                              if (!customModelInput.trim()) return;
                              onSelectChief(focusedAgent.id, customModelInput.trim(), focusedEffort);
                              setCustomModelInput('');
                              setOpenMenu(null);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-35 text-[11px] text-zinc-200"
                          >
                            Seç
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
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
                      ['safe', 'Güvenli', 'Komutlar ve diff için onay ister'],
                      ['turbo', 'Turbo', 'Tüm izinleri otomatik onaylar'],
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
