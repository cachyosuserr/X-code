import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Eye,
  FileDiff,
  GitMerge,
  Play,
  Plus,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
  X
} from 'lucide-react';
import type { AgentRecord, ProjectNote, TaskRecord } from '@x-code/shared';

interface InspectorDrawerProps {
  tasks: TaskRecord[];
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  agents: AgentRecord[];
  liveEvents: Array<{ timestamp: string; label: string; detail: string }>;
  notes: ProjectNote[];
  onSaveNote: (key: string, content: string) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  terminalOutput: string;
  terminalRunning: boolean;
  onRunTerminal: (command: string) => Promise<void>;
  onSendTerminalInput: (data: string) => Promise<void>;
  onStopTerminal: () => Promise<void>;
  onClearTerminal: () => void;
  onApprove: (taskId: string) => Promise<void>;
  onReject: (taskId: string) => Promise<void>;
  onCancel?: (taskId: string) => Promise<void>;
  onReview: (taskId: string, reviewerAgentId: string) => Promise<void>;
  onRevise: (taskId: string, instructions: string) => Promise<void>;
  onClose: () => void;
}

const BASE_QUICK_COMMANDS = [
  { label: 'git status', cmd: 'git status -sb' },
  { label: 'x-code discover', cmd: 'x-code discover' },
  { label: 'npm test', cmd: 'npm test' },
  { label: 'devin auth', cmd: 'devin auth status' },
  { label: 'kilo auth', cmd: 'kilo auth list' }
];

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  tasks,
  selectedTaskId,
  onSelectTask,
  agents,
  liveEvents,
  notes,
  onSaveNote,
  onDeleteNote,
  terminalOutput,
  terminalRunning,
  onRunTerminal,
  onSendTerminalInput,
  onStopTerminal,
  onClearTerminal,
  onApprove,
  onReject,
  onCancel,
  onReview,
  onRevise,
  onClose
}) => {
  const [tab, setTab] = useState<'diff' | 'events' | 'terminal' | 'memory'>('diff');
  const [termInput, setTermInput] = useState('');
  const [noteKey, setNoteKey] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [reviseText, setReviseText] = useState('');
  const [reviewerId, setReviewerId] = useState(
    agents.find((a) => a.enabled && a.status === 'installed')?.id ?? 'claude'
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const selected = tasks.find((t) => t.id === selectedTaskId) ?? tasks[0] ?? null;
  const enabledAgents = agents.filter((a) => a.enabled && a.status === 'installed');
  const effectiveReviewerId = enabledAgents.some((a) => a.id === reviewerId)
    ? reviewerId
    : enabledAgents[0]?.id ?? '';
  const codexBin = agents.find((a) => a.id === 'codex')?.binaryPath;
  const quickCommands = [
    ...BASE_QUICK_COMMANDS.slice(0, 3),
    { label: 'codex doctor', cmd: `${codexBin ? `"${codexBin}"` : 'codex'} doctor` },
    ...BASE_QUICK_COMMANDS.slice(3)
  ];

  const renderDiff = (diff: string) => {
    const lines = diff.split('\n');
    return lines.map((line, i) => {
      let cls = 'text-zinc-400';
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) {
        cls = 'text-sky-300 font-semibold';
      } else if (line.startsWith('@@')) {
        cls = 'text-purple-300 bg-purple-500/10';
      } else if (line.startsWith('+')) {
        cls = 'text-emerald-300 bg-emerald-500/10';
      } else if (line.startsWith('-')) {
        cls = 'text-red-300 bg-red-500/10';
      }
      return (
        <div key={i} className={`px-2 font-mono text-[11px] leading-5 whitespace-pre ${cls}`}>
          {line}
        </div>
      );
    });
  };

  return (
    <aside className="w-[390px] shrink-0 h-full flex flex-col bg-[#111114] border-l border-white/[0.06]">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setTab('diff')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors ${
              tab === 'diff' ? 'bg-white/[0.09] text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <FileDiff className="w-3.5 h-3.5" />
            <span>Diff & Onay ({tasks.length})</span>
          </button>
          <button
            onClick={() => setTab('events')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors ${
              tab === 'events' ? 'bg-white/[0.09] text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>Akış</span>
          </button>
          <button
            onClick={() => setTab('terminal')}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] transition-colors ${
              tab === 'terminal' ? 'bg-white/[0.09] text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Terminal</span>
          </button>
          <button
            onClick={() => setTab('memory')}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] transition-colors ${
              tab === 'memory' ? 'bg-white/[0.09] text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Hafıza ({notes.length})</span>
          </button>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {tab === 'memory' ? (
        <div className="flex-1 flex flex-col overflow-hidden p-3 space-y-3">
          <div className="text-[11.5px] text-zinc-400 leading-relaxed">
            Buraya eklenen mimari kararlar ve proje kuralları tüm aktif AI ajanlarına (Şef, Konsey, Arena, Zincir) otomatik aktarılır.
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!noteKey.trim() || !noteContent.trim()) return;
              await onSaveNote(noteKey.trim(), noteContent.trim());
              setNoteKey('');
              setNoteContent('');
            }}
            className="rounded-xl bg-[#16161a] border border-white/[0.08] p-2.5 space-y-2"
          >
            <input
              value={noteKey}
              onChange={(e) => setNoteKey(e.target.value)}
              placeholder="Başlık (ör. API Sözleşmesi, Stil Kuralı)"
              className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-[#258cf4]/50"
            />
            <textarea
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              rows={2}
              placeholder="Tüm AI ajanlarının uyması gereken not veya mimari karar..."
              className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-[12px] text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-[#258cf4]/50 resize-none"
            />
            <button
              type="submit"
              disabled={!noteKey.trim() || !noteContent.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] disabled:opacity-40 text-white text-[12px] font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Hafızaya Ekle</span>
            </button>
          </form>

          <div className="flex-1 overflow-y-auto space-y-2">
            {notes.length === 0 ? (
              <div className="text-center text-[12px] text-zinc-500 py-8">
                Bu proje için henüz paylaşımlı not eklenmedi.
              </div>
            ) : (
              notes.map((n) => (
                <div
                  key={n.id}
                  className="rounded-xl bg-[#16161a] border border-white/[0.07] p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-sky-300">{n.key}</span>
                    <button
                      onClick={() => void onDeleteNote(n.id)}
                      className="p-1 rounded text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <p className="text-[12px] text-zinc-300 whitespace-pre-wrap leading-relaxed">
                    {n.content}
                  </p>
                  <div className="text-[10px] text-zinc-500 font-mono">
                    {n.authorAgentId} · {new Date(n.createdAt).toLocaleString('tr-TR')}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === 'terminal' ? (
        <div className="flex-1 flex flex-col overflow-hidden p-3 space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {quickCommands.map((q) => (
              <button
                key={q.label}
                onClick={() => void onRunTerminal(q.cmd)}
                className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[11px] font-mono text-zinc-300"
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="flex-1 rounded-xl bg-[#09090b] border border-white/[0.08] overflow-auto p-3 font-mono text-[11.5px] text-zinc-200 whitespace-pre-wrap">
            {terminalOutput || 'Proje veya AI auth/test komutlarını buradan çalıştırabilirsiniz...'}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              value={termInput}
              onChange={(e) => setTermInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (terminalRunning) {
                    void onSendTerminalInput(termInput);
                    setTermInput('');
                  } else if (termInput.trim()) {
                    void onRunTerminal(termInput.trim());
                    setTermInput('');
                  }
                }
              }}
              placeholder={
                terminalRunning
                  ? 'Çalışan komuta girdi gönder (Enter)...'
                  : 'Komut yaz (ör. npm run build, git diff)...'
              }
              className="flex-1 bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-[12px] font-mono text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-[#258cf4]/50"
            />
            {terminalRunning ? (
              <>
                <button
                  onClick={() => {
                    void onSendTerminalInput(termInput);
                    setTermInput('');
                  }}
                  title="Girdi Gönder (stdin)"
                  className="p-2 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] text-white"
                >
                  <Play className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => void onStopTerminal()}
                  title="Durdur"
                  className="p-2 rounded-lg bg-red-500/80 hover:bg-red-500 text-white"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  if (!termInput.trim()) return;
                  void onRunTerminal(termInput.trim());
                  setTermInput('');
                }}
                title="Çalıştır"
                className="p-2 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] text-white"
              >
                <Play className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={onClearTerminal}
              title="Temizle"
              className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-400 hover:text-zinc-200"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : tab === 'events' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5 font-mono text-[11px]">
          {liveEvents.length === 0 ? (
            <div className="text-zinc-500 text-center py-10 font-sans text-[12.5px]">
              Henüz canlı ACP/CLI olayı yok.
            </div>
          ) : (
            liveEvents.map((ev, idx) => (
              <div key={idx} className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-2.5 py-1.5">
                <div className="flex items-center justify-between text-zinc-500 text-[10px]">
                  <span className="text-sky-400">{ev.label}</span>
                  <span>{new Date(ev.timestamp).toLocaleTimeString('tr-TR')}</span>
                </div>
                <div className="text-zinc-300 mt-0.5 break-words">{ev.detail}</div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Task Selector Strip */}
          {tasks.length > 0 && (
            <div className="px-3 py-2 border-b border-white/[0.05] flex gap-1.5 overflow-x-auto shrink-0">
              {tasks.map((t) => (
                <button
                  key={t.id}
                  onClick={() => onSelectTask(t.id)}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] shrink-0 border transition-colors ${
                    selected?.id === t.id
                      ? 'bg-white/[0.1] border-white/[0.15] text-white'
                      : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t.agentName} · {t.status}
                </button>
              ))}
            </div>
          )}

          {!selected ? (
            <div className="flex-1 flex items-center justify-center text-[12.5px] text-zinc-500 px-6 text-center">
              Bir ajan görevi çalıştığında diff, risk skoru, doğrulama testi ve onay butonları burada görünür.
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {/* Task Metadata */}
              <div className="rounded-xl bg-[#16161a] border border-white/[0.07] p-3 space-y-2 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    {selected.agentName}{' '}
                    <span className="font-mono text-[10.5px] text-zinc-400 uppercase">
                      ({selected.protocol})
                    </span>
                  </span>
                  <span
                    className={`text-[10.5px] px-2 py-0.5 rounded-full font-medium ${
                      selected.riskLevel === 'high'
                        ? 'bg-red-500/15 text-red-300 border border-red-500/30'
                        : selected.riskLevel === 'medium'
                          ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    }`}
                  >
                    Risk: {selected.riskLevel.toUpperCase()}
                  </span>
                </div>

                <div className="text-zinc-400 text-[11.5px] line-clamp-2">{selected.prompt}</div>

                {selected.error && (
                  <div className="rounded-lg bg-red-500/12 border border-red-500/30 px-2.5 py-1.5 text-[11px] text-red-200 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                    <span className="break-words">{selected.error}</span>
                  </div>
                )}

                {selected.riskReasons.length > 0 && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-2.5 py-1.5 text-[11px] text-amber-200 space-y-0.5">
                    {selected.riskReasons.map((r, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{r}</span>
                      </div>
                    ))}
                  </div>
                )}

                {selected.filesChanged.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {selected.filesChanged.map((f) => (
                      <span
                        key={f}
                        className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300"
                      >
                        {f}
                      </span>
                    ))}
                  </div>
                )}

                {selected.status === 'running' && onCancel && (
                  <div className="pt-1">
                    <button
                      onClick={async () => {
                        setBusyAction('cancel');
                        try {
                          await onCancel(selected.id);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      disabled={busyAction !== null}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[12px] font-medium disabled:opacity-40"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>{busyAction === 'cancel' ? 'İptal ediliyor...' : 'Görevi İptal Et'}</span>
                    </button>
                  </div>
                )}

                {selected.status === 'awaiting_approval' && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={async () => {
                        setBusyAction('approve');
                        try {
                          await onApprove(selected.id);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      disabled={busyAction !== null}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-medium disabled:opacity-40"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>{busyAction === 'approve' ? 'Birleştiriliyor...' : 'Onayla & Birleştir'}</span>
                    </button>
                    <button
                      onClick={async () => {
                        setBusyAction('reject');
                        try {
                          await onReject(selected.id);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      disabled={busyAction !== null}
                      className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[12px]"
                    >
                      Reddet
                    </button>
                  </div>
                )}

                {selected.status === 'merged' && (
                  <div className="flex items-center gap-1.5 text-emerald-400 text-[12px] font-medium">
                    <Check className="w-3.5 h-3.5" />
                    <span>Ana projeye güvenle birleştirildi.</span>
                  </div>
                )}
              </div>

              {/* Cross-Agent Peer Review */}
              {selected.diff && (
                <div className="rounded-xl bg-[#16161a] border border-white/[0.07] p-3 space-y-2">
                  <div className="text-[11.5px] font-medium text-zinc-300 flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-purple-400" />
                    <span>Çapraz Ajan İncelemesi (Salt-Okunur)</span>
                  </div>
                  <div className="flex gap-1.5">
                    <select
                      value={effectiveReviewerId}
                      onChange={(e) => setReviewerId(e.target.value)}
                      className="flex-1 bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2 py-1 text-[11.5px] text-zinc-200"
                    >
                      {enabledAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={async () => {
                        if (!effectiveReviewerId) return;
                        setBusyAction('review');
                        try {
                          await onReview(selected.id, effectiveReviewerId);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      disabled={busyAction !== null || !effectiveReviewerId}
                      className="px-2.5 py-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/35 text-purple-200 text-[11.5px]"
                    >
                      {busyAction === 'review' ? 'İnceleniyor...' : 'İncelet'}
                    </button>
                  </div>

                  {selected.peerReview && (
                    <pre className="text-[11px] font-mono text-zinc-300 bg-[#0b0b0e] rounded-lg p-2 max-h-40 overflow-y-auto whitespace-pre-wrap">
                      {selected.peerReview}
                    </pre>
                  )}

                  {selected.status === 'running' && onCancel && (
                  <div className="pt-1">
                    <button
                      onClick={async () => {
                        setBusyAction('cancel');
                        try {
                          await onCancel(selected.id);
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                      disabled={busyAction !== null}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[12px] font-medium disabled:opacity-40"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>{busyAction === 'cancel' ? 'İptal ediliyor...' : 'Görevi İptal Et'}</span>
                    </button>
                  </div>
                )}

                {selected.status === 'awaiting_approval' && (
                    <div className="flex gap-1.5 pt-1">
                      <input
                        value={reviseText}
                        onChange={(e) => setReviseText(e.target.value)}
                        placeholder="Aynı worktree için revizyon talimatı..."
                        className="flex-1 bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2 py-1 text-[11.5px] text-zinc-200 placeholder-zinc-500"
                      />
                      <button
                        onClick={async () => {
                          if (!reviseText.trim()) return;
                          setBusyAction('revise');
                          try {
                            await onRevise(selected.id, reviseText.trim());
                            setReviseText('');
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        disabled={busyAction !== null || !reviseText.trim()}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-[11.5px] inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Revize</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Diff Viewer */}
              <div className="rounded-xl bg-[#0a0a0c] border border-white/[0.07] overflow-hidden">
                <div className="px-3 py-1.5 border-b border-white/[0.06] text-[11px] text-zinc-400 font-mono">
                  Unified Diff
                </div>
                <div className="max-h-[380px] overflow-auto py-1.5">
                  {selected.diff ? (
                    renderDiff(selected.diff)
                  ) : (
                    <div className="px-3 py-4 text-[12px] text-zinc-500">
                      Dosya değişikliği üretilmedi.
                    </div>
                  )}
                </div>
              </div>

              {selected.verifyOutput && (
                <div className="rounded-xl bg-[#0a0a0c] border border-white/[0.07] overflow-hidden">
                  <div className="px-3 py-1.5 border-b border-white/[0.06] text-[11px] text-zinc-400">
                    Doğrulama Çıktısı ({selected.verifyPassed ? 'BAŞARILI' : 'BAŞARISIZ'})
                  </div>
                  <pre className="p-2.5 text-[11px] font-mono text-zinc-300 max-h-40 overflow-auto whitespace-pre-wrap">
                    {selected.verifyOutput}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
