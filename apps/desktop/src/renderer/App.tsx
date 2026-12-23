import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  FileDiff,
  GitMerge,
  Loader2,
  Search,
  Sparkles,
  Swords,
  Wand2,
  XCircle
} from 'lucide-react';
import {
  APP_VERSION,
  type AgentRecord,
  type AgentStreamEvent,
  type AgentUpdatePatch,
  type AgentUsageSnapshot,
  type AppSettings,
  type AppUpdateStatus,
  type ApprovalMode,
  type AutomationRecord,
  type ConversationRecord,
  type IsolationMode,
  type MessageRecord,
  type OrchestrationMode,
  type PermissionRequest,
  type ProjectNote,
  type ProjectRecord,
  type RateLimitEvent,
  type ReasoningEffort,
  type TaskRecord
} from '@x-code/shared';
import { AgentsView } from './components/AgentsView';
import { AutomationsView } from './components/AutomationsView';
import { Composer } from './components/Composer';
import { InspectorDrawer } from './components/InspectorDrawer';
import { LimitsView } from './components/LimitsView';
import { MarkdownContent } from './components/MarkdownContent';
import { PermissionPrompts } from './components/PermissionPrompts';
import { SettingsView } from './components/SettingsView';
import { Sidebar, type ActiveNavView } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';

function parseMessageMeta(metaJson?: string): {
  taskId?: string;
  filesChanged?: string[];
  status?: string;
} | null {
  if (!metaJson) return null;
  try {
    return JSON.parse(metaJson) as { taskId?: string; filesChanged?: string[]; status?: string };
  } catch {
    return null;
  }
}

export const App: React.FC = () => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [navHistory, setNavHistory] = useState<ActiveNavView[]>(['chat']);
  const [navIndex, setNavIndex] = useState(0);
  const activeView = navHistory[navIndex] ?? 'chat';

  const [username, setUsername] = useState('User');
  const [version, setVersion] = useState(APP_VERSION);
  const [bwrapAvailable, setBwrapAvailable] = useState(false);
  const [isPackaged, setIsPackaged] = useState(false);

  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [automations, setAutomations] = useState<AutomationRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null);

  const [mode, setMode] = useState<OrchestrationMode>('conductor');
  const [chiefAgentId, setChiefAgentId] = useState('antigravity');
  const [chiefModel, setChiefModel] = useState('auto');
  const [chiefEffort, setChiefEffort] = useState<ReasoningEffort>('default');
  const [isolationMode, setIsolationMode] = useState<IsolationMode>('worktree');
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('safe');

  const [streamingByTask, setStreamingByTask] = useState<Record<string, string>>({});
  const [installLogs, setInstallLogs] = useState<string[]>([]);
  const [liveEvents, setLiveEvents] = useState<Array<{ timestamp: string; label: string; detail: string }>>([]);
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const [notes, setNotes] = useState<ProjectNote[]>([]);
  const [usageSnapshots, setUsageSnapshots] = useState<AgentUsageSnapshot[]>([]);
  const [rateLimitEvents, setRateLimitEvents] = useState<RateLimitEvent[]>([]);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [overlaps, setOverlaps] = useState<Array<{ file: string; taskIds: string[] }>>([]);
  const [terminalOutput, setTerminalOutput] = useState('');
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [synthesizingBatchId, setSynthesizingBatchId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [isSending, setIsSending] = useState(false);
  const [permissionRequests, setPermissionRequests] = useState<PermissionRequest[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeConversationIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeConversationIdRef.current = activeConversationId;
  }, [activeConversationId]);

  const navigateTo = useCallback(
    (view: ActiveNavView) => {
      if (view === activeView) return;
      setNavHistory((prev) => [...prev.slice(0, navIndex + 1), view]);
      setNavIndex((idx) => idx + 1);
    },
    [activeView, navIndex]
  );

  const refreshUsage = useCallback(async () => {
    setLoadingUsage(true);
    try {
      const [snaps, evts] = await Promise.all([
        window.xcodeApi.getUsageSnapshots(),
        window.xcodeApi.listRateLimitEvents(150)
      ]);
      setUsageSnapshots(snaps);
      setRateLimitEvents(evts);
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  // Load live usage & rate-limit history on boot
  useEffect(() => {
    void refreshUsage();
  }, [refreshUsage]);
  useEffect(() => {
    const boot = async () => {
      const [sys, agentList, projList, sett, upd, autoList] = await Promise.all([
        window.xcodeApi.getSystemInfo(),
        window.xcodeApi.listAgents(),
        window.xcodeApi.listProjects(),
        window.xcodeApi.getSettings(),
        window.xcodeApi.getUpdateStatus(),
        window.xcodeApi.listAutomations()
      ]);

      setUsername(sys.username);
      setVersion(sys.version);
      setBwrapAvailable(sys.bwrapAvailable);
      setIsPackaged(sys.isPackaged);
      setAgents(agentList);
      setProjects(projList);
      setSettings(sett);
      setUpdateStatus(upd);
      setAutomations(autoList);
      setIsolationMode(sett.defaultIsolation);
      setApprovalMode(sett.defaultApproval);

      const firstEnabled = agentList.find((a) => a.enabled && a.status === 'installed');
      if (firstEnabled) {
        setChiefAgentId(firstEnabled.id);
        setChiefModel(firstEnabled.selectedModel);
        setChiefEffort(firstEnabled.selectedEffort ?? 'default');
      }

      if (projList[0]) {
        setActiveProjectId(projList[0].id);
        const convs = await window.xcodeApi.listConversations(projList[0].id);
        setConversations(convs);
      }
    };
    void boot();
  }, []);

  // Load conversations, project files, notes & overlaps when project changes
  useEffect(() => {
    if (!activeProjectId) return;
    void Promise.all([
      window.xcodeApi.listConversations(activeProjectId),
      window.xcodeApi.listProjectFiles(activeProjectId),
      window.xcodeApi.detectOverlaps(activeProjectId),
      window.xcodeApi.listNotes(activeProjectId)
    ]).then(([convs, files, ovs, noteList]) => {
      setConversations(convs);
      setProjectFiles(files);
      setOverlaps(ovs);
      setNotes(noteList);
    });
  }, [activeProjectId]);

  // Load messages & tasks when conversation changes
  useEffect(() => {
    setStreamingByTask({});
    if (!activeConversationId) {
      setMessages([]);
      setTasks([]);
      return;
    }
    void Promise.all([
      window.xcodeApi.listMessages(activeConversationId),
      window.xcodeApi.listTasks({ conversationId: activeConversationId })
    ]).then(([msgs, tks]) => {
      setMessages(msgs);
      setTasks(tks);
    });
  }, [activeConversationId]);

  // Real-time stream subscription
  useEffect(() => {
    const unsub = window.xcodeApi.onEvent((evt: AgentStreamEvent) => {
      if (evt.type === 'agents_updated' && Array.isArray(evt.payload)) {
        setAgents(evt.payload as AgentRecord[]);
      } else if (evt.type === 'app_update' && evt.payload) {
        setUpdateStatus(evt.payload as AppUpdateStatus);
      } else if (evt.type === 'terminal_output' && evt.text) {
        setTerminalOutput((prev) => (prev + evt.text!).slice(-40_000));
        const meta = evt.payload as { done?: boolean } | undefined;
        if (meta?.done) setTerminalRunning(false);
      } else if (evt.type === 'automation_triggered' && evt.text) {
        setLiveEvents((prev) => [
          { timestamp: evt.timestamp, label: 'cron', detail: evt.text! },
          ...prev.slice(0, 120)
        ]);
        void window.xcodeApi.listAutomations().then(setAutomations);
      } else if (evt.type === 'rate_limit' && evt.payload) {
        const re = evt.payload as RateLimitEvent;
        setRateLimitEvents((prev) => [re, ...prev]);
        setLiveEvents((prev) => [
          { timestamp: evt.timestamp, label: `${re.agentName} · 429`, detail: evt.text ?? re.errorText },
          ...prev.slice(0, 120)
        ]);
        void refreshUsage();
      } else if (evt.type === 'permission_request' || evt.type === 'permission_resolved') {
        void window.xcodeApi.listPermissionRequests().then(setPermissionRequests);
      } else if (evt.type === 'install_log' && evt.text) {
        setInstallLogs((prev) => [...prev.slice(-250), evt.text!]);
      } else if (evt.type === 'chunk' && evt.taskId && evt.text) {
        if (evt.conversationId && evt.conversationId !== activeConversationIdRef.current) return;
        setStreamingByTask((prev) => ({
          ...prev,
          [evt.taskId!]: (prev[evt.taskId!] ?? '') + evt.text!
        }));
      } else if (evt.type === 'tool_call' || evt.type === 'status') {
        setLiveEvents((prev) => [
          {
            timestamp: evt.timestamp,
            label: `${evt.agentId ?? 'system'} · ${evt.type === 'tool_call' ? evt.toolName ?? 'tool' : 'status'}`,
            detail: evt.text ?? ''
          },
          ...prev.slice(0, 120)
        ]);
      } else if (evt.type === 'task_updated' && evt.payload) {
        const updated = evt.payload as TaskRecord;
        if (updated.conversationId !== activeConversationIdRef.current) return;
        setTasks((prev) => {
          const exists = prev.some((t) => t.id === updated.id);
          return exists ? prev.map((t) => (t.id === updated.id ? updated : t)) : [updated, ...prev];
        });
        if (updated.status !== 'running') {
          setStreamingByTask((prev) => {
            const copy = { ...prev };
            delete copy[updated.id];
            return copy;
          });
        }
        if (updated.status === 'awaiting_approval') {
          setSelectedTaskId(updated.id);
          setInspectorOpen(true);
        }
      } else if (evt.type === 'message_added' && evt.payload) {
        const msg = evt.payload as MessageRecord;
        if (msg.conversationId !== activeConversationIdRef.current) return;
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
    });
    void window.xcodeApi.listPermissionRequests().then(setPermissionRequests);
    return unsub;
  }, []);

  // Keyboard shortcut Ctrl+K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingByTask]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId]
  );

  const runningTasks = useMemo(() => tasks.filter((t) => t.status === 'running'), [tasks]);
  const isBusy = isSending || runningTasks.length > 0;

  useEffect(() => {
    if (!isBusy) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isBusy]);

  useEffect(() => {
    if (!activeProjectId) return;
    void window.xcodeApi.detectOverlaps(activeProjectId).then(setOverlaps);
  }, [activeProjectId, tasks]);
  const enabledAgents = useMemo(
    () => agents.filter((a) => a.enabled && a.status === 'installed'),
    [agents]
  );

  const handlePickProject = async () => {
    const added = await window.xcodeApi.pickAndAddProject();
    if (!added) return;
    const list = await window.xcodeApi.listProjects();
    setProjects(list);
    setActiveProjectId(added.id);
    setActiveConversationId(null);
  };

  const handleNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setTasks([]);
    navigateTo('chat');
  };

  const handleSendPrompt = async (
    prompt: string,
    opts?: { batchLines?: string[]; attachedFiles?: string[]; attachedImages?: string[] }
  ) => {
    let projId = activeProjectId;
    if (!projId) {
      const added = await window.xcodeApi.pickAndAddProject();
      if (!added) return;
      const list = await window.xcodeApi.listProjects();
      setProjects(list);
      projId = added.id;
      setActiveProjectId(projId);
    }

    let convId = activeConversationId;
    if (!convId) {
      const conv = await window.xcodeApi.createConversation({
        projectId: projId,
        title: prompt.slice(0, 64),
        mode,
        chiefAgentId,
        chiefModel,
        isolationMode,
        approvalMode
      });
      convId = conv.id;
      activeConversationIdRef.current = conv.id;
      setActiveConversationId(conv.id);
      const convs = await window.xcodeApi.listConversations(projId);
      setConversations(convs);
    }

    setIsSending(true);
    try {
      await window.xcodeApi.sendPrompt({
        conversationId: convId,
        prompt,
        mode,
        chiefAgentId,
        chiefModel,
        chiefEffort,
        isolationMode,
        approvalMode,
        batchTasks: opts?.batchLines,
        attachedFiles: opts?.attachedFiles,
        attachedImages: opts?.attachedImages
      });
      const [convs, msgs, tks] = await Promise.all([
        window.xcodeApi.listConversations(projId),
        window.xcodeApi.listMessages(convId),
        window.xcodeApi.listTasks({ conversationId: convId })
      ]);
      setConversations(convs);
      setMessages(msgs);
      setTasks(tks);
    } catch (err) {
      setLiveEvents((prev) => [
        {
          timestamp: new Date().toISOString(),
          label: 'error',
          detail: err instanceof Error ? err.message : String(err)
        },
        ...prev
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleStopAll = async () => {
    for (const t of runningTasks) {
      await window.xcodeApi.cancelTask(t.id);
    }
    setIsSending(false);
  };

  const handleToggleAgent = async (agentId: string, enabled: boolean) => {
    const updated = await window.xcodeApi.toggleAgent(agentId, enabled);
    setAgents(updated);
  };

  const handleApproveTask = async (taskId: string) => {
    setActionError(null);
    const res = await window.xcodeApi.approveTask(taskId);
    if (!res.ok) {
      setActionError(res.error ?? 'Yama birleştirilemedi.');
      setSelectedTaskId(taskId);
      setInspectorOpen(true);
    }
    if (activeConversationId) {
      setTasks(await window.xcodeApi.listTasks({ conversationId: activeConversationId }));
    }
  };

  // Group Arena/Broadcast tasks by batchId for side-by-side comparison cards
  const arenaBatches = useMemo(() => {
    const map = new Map<string, TaskRecord[]>();
    for (const t of tasks) {
      if ((t.kind === 'arena' || t.kind === 'broadcast') && t.batchId) {
        const arr = map.get(t.batchId) ?? [];
        arr.push(t);
        map.set(t.batchId, arr);
      }
    }
    return Array.from(map.entries()).filter(([, list]) => list.length > 1);
  }, [tasks]);

  const limitAlertCount = useMemo(
    () => usageSnapshots.filter((s) => s.status === 'low' || s.status === 'exhausted').length,
    [usageSnapshots]
  );

  const greetingName = username.charAt(0).toUpperCase() + username.slice(1);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0d0d0f] text-[#e4e4e7] overflow-hidden">
      <TitleBar
        sidebarOpen={sidebarOpen}
        inspectorOpen={inspectorOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleInspector={() => setInspectorOpen((v) => !v)}
        onOpenSearch={() => setSearchOpen(true)}
        onBack={() => setNavIndex((i) => Math.max(0, i - 1))}
        onForward={() => setNavIndex((i) => Math.min(navHistory.length - 1, i + 1))}
        canBack={navIndex > 0}
        canForward={navIndex < navHistory.length - 1}
        updateStatus={updateStatus}
        onOpenUpdates={() => navigateTo('settings')}
      />

      <div className="flex-1 flex overflow-hidden">
        {sidebarOpen && (
          <Sidebar
            activeView={activeView}
            onSelectView={navigateTo}
            projects={projects}
            activeProjectId={activeProjectId}
            onSelectProject={(id) => {
              setActiveProjectId(id);
              setActiveConversationId(null);
              navigateTo('chat');
            }}
            onAddProject={() => void handlePickProject()}
            conversations={conversations}
            activeConversationId={activeConversationId}
            onSelectConversation={(id) => {
              setActiveConversationId(id);
              navigateTo('chat');
            }}
            onNewConversation={handleNewConversation}
            onDeleteConversation={async (id) => {
              await window.xcodeApi.deleteConversation(id);
              if (activeConversationId === id) setActiveConversationId(null);
              if (activeProjectId) {
                setConversations(await window.xcodeApi.listConversations(activeProjectId));
              }
            }}
            agents={agents}
            limitAlertCount={limitAlertCount}
            version={version}
          />
        )}

        {/* Main Workspace Canvas */}
        <main className="flex-1 flex flex-col overflow-hidden relative bg-[#0d0d0f]">
          {actionError && (
            <div className="mx-6 mt-3 flex items-center justify-between gap-3 rounded-xl bg-red-500/12 border border-red-500/35 px-3.5 py-2 text-[12px] text-red-200 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span className="truncate">{actionError}</span>
              </div>
              <button
                onClick={() => setActionError(null)}
                className="px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 text-red-100 text-[11px] shrink-0"
              >
                Kapat
              </button>
            </div>
          )}
          {activeView === 'agents' && (
            <AgentsView
              agents={agents}
              installLogs={installLogs}
              onRefresh={async () => {
                setAgents(await window.xcodeApi.refreshAgents());
              }}
              onCheckUpdates={async () => {
                setAgents(await window.xcodeApi.checkAgentUpdates());
              }}
              onToggle={handleToggleAgent}
              onConfig={async (id: string, patch: AgentUpdatePatch) => {
                setAgents(await window.xcodeApi.updateAgentConfig(id, patch));
              }}
              onInstall={async (id, target) => {
                await window.xcodeApi.installAgent(id, target);
                setAgents(await window.xcodeApi.listAgents());
              }}
              onUpdateAgent={async (id) => {
                await window.xcodeApi.updateAgent(id);
                setAgents(await window.xcodeApi.listAgents());
              }}
              onClearLogs={() => setInstallLogs([])}
            />
          )}

          {activeView === 'automations' && (
            <AutomationsView
              automations={automations}
              projects={projects}
              activeProjectId={activeProjectId}
              agents={agents}
              onSave={async (auto) => {
                await window.xcodeApi.saveAutomation(auto);
                setAutomations(await window.xcodeApi.listAutomations());
              }}
              onDelete={async (id) => {
                await window.xcodeApi.deleteAutomation(id);
                setAutomations(await window.xcodeApi.listAutomations());
              }}
              onRunNow={async (id) => {
                const res = await window.xcodeApi.runAutomationNow(id);
                setAutomations(await window.xcodeApi.listAutomations());
                setActiveConversationId(res.conversation.id);
                if (activeProjectId) {
                  setConversations(await window.xcodeApi.listConversations(activeProjectId));
                }
                navigateTo('chat');
              }}
            />
          )}

          {activeView === 'limits' && (
            <LimitsView
              snapshots={usageSnapshots}
              events={rateLimitEvents}
              loading={loadingUsage}
              onRefresh={refreshUsage}
              onClearCooldown={async (agentId) => {
                await window.xcodeApi.clearAgentCooldown(agentId);
                await refreshUsage();
              }}
              onClearEvents={async (agentId) => {
                await window.xcodeApi.clearRateLimitEvents(agentId);
                await refreshUsage();
              }}
            />
          )}

          {activeView === 'settings' && settings && (
            <SettingsView
              settings={settings}
              agents={agents}
              onSaveSettings={async (patch) => {
                const saved = await window.xcodeApi.saveSettings(patch);
                setSettings(saved);
                if (patch.defaultIsolation) setIsolationMode(saved.defaultIsolation);
                if (patch.defaultApproval) setApprovalMode(saved.defaultApproval);
              }}
              updateStatus={updateStatus}
              onCheckUpdate={async () => {
                setUpdateStatus(await window.xcodeApi.checkAppUpdates());
              }}
              onDownloadUpdate={async () => {
                setUpdateStatus(await window.xcodeApi.downloadAppUpdate());
              }}
              onInstallUpdate={async () => {
                await window.xcodeApi.installAppUpdate();
              }}
              bwrapAvailable={bwrapAvailable}
              isPackaged={isPackaged}
            />
          )}

          {activeView === 'chat' && (
            <div className="flex-1 flex flex-col overflow-hidden ambient-hero-glow">
              {/* Empty Welcome Screen — matching uploaded reference screenshot */}
              {messages.length === 0 && runningTasks.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center px-6 pb-8 select-none">
                  <div className="mb-5 opacity-45">
                    <svg viewBox="0 0 64 64" className="w-16 h-16 text-zinc-400" fill="none">
                      <path
                        d="M14 52L28.5 14.5C29.8 11.2 34.2 11.2 35.5 14.5L50 52H41.5L32 25.5L22.5 52H14Z"
                        fill="url(#xcodeGrad)"
                      />
                      <defs>
                        <linearGradient id="xcodeGrad" x1="32" y1="10" x2="32" y2="54" gradientUnits="userSpaceOnUse">
                          <stop stopColor="#a1a1aa" />
                          <stop offset="1" stopColor="#27272a" />
                        </linearGradient>
                      </defs>
                    </svg>
                  </div>

                  <h1 className="text-[22px] font-medium text-zinc-200 tracking-tight text-center">
                    Good to see you, {greetingName}. What&apos;s next?
                  </h1>

                  {/* Subtle Live Orchestra Roster Summary */}
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2 max-w-xl">
                    {enabledAgents.map((a) => {
                      const isChief = a.id === chiefAgentId;
                      return (
                        <button
                          key={a.id}
                          onClick={() => {
                            setChiefAgentId(a.id);
                            setChiefModel(a.selectedModel);
                            setChiefEffort(a.selectedEffort ?? 'default');
                          }}
                          title={isChief ? 'Aktif Orkestra Şefi' : 'Şef olarak seç'}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] border transition-colors ${
                            isChief
                              ? 'bg-white/[0.08] border-white/[0.16] text-white'
                              : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]'
                          }`}
                        >
                          {isChief ? (
                            <Crown className="w-3 h-3 text-amber-400" />
                          ) : (
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: a.accentColor }} />
                          )}
                          <span>{a.name}</span>
                          <span className="text-[10px] font-mono uppercase text-zinc-500">
                            {a.preferredProtocol}
                          </span>
                        </button>
                      );
                    })}
                    {enabledAgents.length === 0 && (
                      <button
                        onClick={() => navigateTo('agents')}
                        className="text-[12px] text-[#60a5fa] hover:underline"
                      >
                        Agents & Plugins ekranından AI ajanlarını etkinleştir veya indir →
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                /* Active Multi-Agent Conversation Stream */
                <div className="flex-1 overflow-y-auto px-6 py-5">
                  <div className="max-w-[780px] mx-auto space-y-4">
                    {/* Live Orchestra Status Strip with Elapsed Timers */}
                    {runningTasks.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-[#151519] border border-[#258cf4]/30">
                        <Loader2 className="w-4 h-4 text-[#258cf4] animate-spin shrink-0" />
                        <span className="text-[12px] text-zinc-200 font-medium">
                          Orkestra çalışıyor ({runningTasks.length} aktif ajan):
                        </span>
                        {runningTasks.map((t) => {
                          const elapsedSec = t.startedAt
                            ? Math.max(0, Math.floor((nowTick - new Date(t.startedAt).getTime()) / 1000))
                            : 0;
                          return (
                            <div
                              key={t.id}
                              className="inline-flex items-center rounded-md bg-white/[0.06] overflow-hidden"
                            >
                              <button
                                onClick={() => {
                                  setSelectedTaskId(t.id);
                                  setInspectorOpen(true);
                                }}
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12]"
                              >
                                <span>{t.agentName}</span>
                                <span className="text-[10px] font-mono uppercase text-sky-300">{t.protocol}</span>
                                <span className="text-[10px] font-mono text-zinc-400 tabular-nums">{elapsedSec}s</span>
                              </button>
                              <button
                                onClick={() => void window.xcodeApi.cancelTask(t.id)}
                                title={`${t.agentName} görevini iptal et`}
                                className="px-1.5 py-0.5 text-zinc-400 hover:text-red-300 hover:bg-red-500/20 transition-colors"
                              >
                                <XCircle className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* File Overlap Conflict Alert */}
                    {overlaps.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[12px] text-amber-200">
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>
                            Dosya çakışması tespit edildi:{' '}
                            <span className="font-mono text-amber-100">
                              {overlaps.map((o) => o.file).join(', ')}
                            </span>
                          </span>
                        </div>
                        <button
                          onClick={() => setInspectorOpen(true)}
                          className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 text-[11.5px] font-medium shrink-0"
                        >
                          Diffleri İncele
                        </button>
                      </div>
                    )}

                    {/* Messages */}
                    {messages.map((msg) => {
                      if (msg.senderRole === 'user') {
                        return (
                          <div key={msg.id} className="flex justify-end">
                            <div className="max-w-[82%] rounded-2xl bg-[#1e1e24] border border-white/[0.08] px-4 py-2.5 text-[13.5px] text-zinc-100 whitespace-pre-wrap leading-relaxed">
                              {msg.content}
                            </div>
                          </div>
                        );
                      }

                      if (msg.senderRole === 'system') {
                        return (
                          <div key={msg.id} className="flex justify-center">
                            <div className="px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.06] text-[11.5px] text-zinc-400">
                              {msg.content}
                            </div>
                          </div>
                        );
                      }

                      const meta = parseMessageMeta(msg.metaJson);
                      const linkedTask = meta?.taskId ? tasks.find((t) => t.id === meta.taskId) : undefined;

                      return (
                        <div
                          key={msg.id}
                          className="rounded-2xl bg-[#141418] border border-white/[0.06] p-4 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-[12px]">
                              {msg.senderRole === 'chief' ? (
                                <Crown className="w-3.5 h-3.5 text-amber-400" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                              )}
                              <span className="font-semibold text-white">{msg.agentName ?? 'AI'}</span>
                              {msg.protocol && (
                                <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                                  {msg.protocol}
                                </span>
                              )}
                              {linkedTask && (
                                <span className="text-[11px] text-zinc-500">{linkedTask.status}</span>
                              )}
                            </div>

                            {linkedTask && linkedTask.diff && (
                              <button
                                onClick={() => {
                                  setSelectedTaskId(linkedTask.id);
                                  setInspectorOpen(true);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] text-sky-300"
                              >
                                <FileDiff className="w-3 h-3" />
                                <span>Diff ({linkedTask.filesChanged.length})</span>
                              </button>
                            )}
                          </div>

                          <MarkdownContent content={msg.content} />

                          {linkedTask && linkedTask.status === 'awaiting_approval' && (
                            <div className="pt-2 border-t border-white/[0.05] flex items-center gap-2">
                              <button
                                onClick={() => void handleApproveTask(linkedTask.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[12px] font-medium"
                              >
                                <GitMerge className="w-3.5 h-3.5" />
                                <span>Yamayı Uygula</span>
                              </button>
                              <button
                                onClick={() => {
                                  setSelectedTaskId(linkedTask.id);
                                  setInspectorOpen(true);
                                }}
                                className="px-3 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-[12px]"
                              >
                                İncele
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Paralel Arena / Toplu Görev Side-by-Side Comparison */}
                    {arenaBatches.map(([batchId, batchTasks]) => (
                      <div
                        key={batchId}
                        className="rounded-2xl bg-[#131317] border border-purple-500/25 p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-purple-200">
                            <Swords className="w-4 h-4 text-purple-400" />
                            <span>Paralel Karşılaştırma ({batchTasks.length} Ajan)</span>
                          </div>
                          <button
                            disabled={synthesizingBatchId !== null}
                            onClick={async () => {
                              setSynthesizingBatchId(batchId);
                              try {
                                const synth = await window.xcodeApi.synthesizeArena(batchId, chiefAgentId);
                                if (activeConversationId) {
                                  const [msgs, tks] = await Promise.all([
                                    window.xcodeApi.listMessages(activeConversationId),
                                    window.xcodeApi.listTasks({ conversationId: activeConversationId })
                                  ]);
                                  setMessages(msgs);
                                  setTasks(tks);
                                }
                                setSelectedTaskId(synth.id);
                                setInspectorOpen(true);
                              } finally {
                                setSynthesizingBatchId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#258cf4]/20 hover:bg-[#258cf4]/30 border border-[#258cf4]/40 text-sky-200 text-[11.5px] font-medium disabled:opacity-40 transition-colors"
                          >
                            <Wand2 className="w-3.5 h-3.5" />
                            <span>
                              {synthesizingBatchId === batchId ? 'Sentezleniyor...' : 'Şef ile Hibrit Sentezle'}
                            </span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {batchTasks.map((t) => (
                            <div
                              key={t.id}
                              className="rounded-xl bg-[#19191f] border border-white/[0.07] p-3 flex flex-col justify-between gap-2"
                            >
                              <div>
                                <div className="flex items-center justify-between text-[12px]">
                                  <span className="font-semibold text-white">{t.agentName}</span>
                                  <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                                    {t.status === 'merged' || t.status === 'completed' ? (
                                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                    ) : t.status === 'failed' ? (
                                      <XCircle className="w-3 h-3 text-red-400" />
                                    ) : (
                                      <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
                                    )}
                                    {t.status}
                                  </span>
                                </div>
                                <p className="text-[12px] text-zinc-300 mt-1.5 line-clamp-5 whitespace-pre-wrap">
                                  {t.outputText || t.error || '...'}
                                </p>
                              </div>

                              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                                <span className="text-[11px] text-zinc-500">
                                  {t.filesChanged.length} dosya · Risk: {t.riskLevel}
                                </span>
                                <div className="flex gap-1.5">
                                  <button
                                    onClick={() => {
                                      setSelectedTaskId(t.id);
                                      setInspectorOpen(true);
                                    }}
                                    className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200"
                                  >
                                    Diff
                                  </button>
                                  {t.status === 'awaiting_approval' && (
                                    <button
                                      onClick={() => void handleApproveTask(t.id)}
                                      className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] text-white font-medium"
                                    >
                                      Kazananı Uygula
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}

                    {/* Live Streaming Chunks */}
                    {Object.entries(streamingByTask).map(([taskId, chunk]) => {
                      const tk = tasks.find((t) => t.id === taskId);
                      return (
                        <div
                          key={taskId}
                          className="rounded-2xl bg-[#141418] border border-[#258cf4]/30 p-4 space-y-2"
                        >
                          <div className="flex items-center gap-2 text-[12px] text-sky-300">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span className="font-medium">{tk?.agentName ?? 'Ajan'} yazıyor...</span>
                          </div>
                          <div className="text-[13px] text-zinc-200 whitespace-pre-wrap leading-relaxed">
                            {chunk}
                          </div>
                        </div>
                      );
                    })}

                    <div ref={chatEndRef} />
                  </div>
                </div>
              )}

              {/* Bottom Floating Composer */}
              <Composer
                projects={projects}
                activeProject={activeProject}
                onSelectProject={(id) => {
                  setActiveProjectId(id);
                  setActiveConversationId(null);
                }}
                onPickProject={() => void handlePickProject()}
                agents={agents}
                onToggleAgent={(id, en) => void handleToggleAgent(id, en)}
                onRefreshAgents={async () => {
                  setAgents(await window.xcodeApi.refreshAgents());
                }}
                chiefAgentId={chiefAgentId}
                chiefModel={chiefModel}
                chiefEffort={chiefEffort}
                onSelectChief={(id, model, effort) => {
                  setChiefAgentId(id);
                  setChiefModel(model);
                  const nextEff = effort ?? 'default';
                  setChiefEffort(nextEff);
                  void window.xcodeApi
                    .updateAgentConfig(id, { selectedModel: model, selectedEffort: nextEff })
                    .then((updated) => setAgents(updated));
                }}
                mode={mode}
                onSelectMode={setMode}
                isolationMode={isolationMode}
                onSelectIsolation={setIsolationMode}
                approvalMode={approvalMode}
                onSelectApproval={setApprovalMode}
                bwrapAvailable={bwrapAvailable}
                isBusy={isBusy}
                projectFiles={projectFiles}
                onSend={(p, opts) => void handleSendPrompt(p, opts)}
                onStop={() => void handleStopAll()}
              />
            </div>
          )}
        </main>

        {/* Collapsible Right Diff / Live Inspector Drawer */}
        {inspectorOpen && (
          <InspectorDrawer
            tasks={tasks}
            selectedTaskId={selectedTaskId}
            onSelectTask={setSelectedTaskId}
            agents={agents}
            liveEvents={liveEvents}
            notes={notes}
            onSaveNote={async (key, content) => {
              if (!activeProjectId) return;
              await window.xcodeApi.saveNote(activeProjectId, key, content);
              setNotes(await window.xcodeApi.listNotes(activeProjectId));
            }}
            onDeleteNote={async (id) => {
              await window.xcodeApi.deleteNote(id);
              if (activeProjectId) setNotes(await window.xcodeApi.listNotes(activeProjectId));
            }}
            terminalOutput={terminalOutput}
            terminalRunning={terminalRunning}
            onRunTerminal={async (cmd) => {
              setTerminalRunning(true);
              await window.xcodeApi.runTerminalCommand(cmd, activeProjectId ?? undefined);
            }}
            onSendTerminalInput={async (data) => {
              await window.xcodeApi.sendTerminalInput(data);
            }}
            onStopTerminal={async () => {
              await window.xcodeApi.stopTerminalCommand();
              setTerminalRunning(false);
            }}
            onClearTerminal={() => setTerminalOutput('')}
            onApprove={handleApproveTask}
            onReject={async (taskId) => {
              await window.xcodeApi.rejectTask(taskId);
              if (activeConversationId) {
                setTasks(await window.xcodeApi.listTasks({ conversationId: activeConversationId }));
              }
            }}
            onCancel={async (taskId) => {
              await window.xcodeApi.cancelTask(taskId);
              if (activeConversationId) {
                setTasks(await window.xcodeApi.listTasks({ conversationId: activeConversationId }));
              }
            }}
            onReview={async (taskId, revId) => {
              await window.xcodeApi.reviewTask(taskId, revId);
              if (activeConversationId) {
                setTasks(await window.xcodeApi.listTasks({ conversationId: activeConversationId }));
              }
            }}
            onRevise={async (taskId, instr) => {
              await window.xcodeApi.reviseTask(taskId, instr);
              if (activeConversationId) {
                setTasks(await window.xcodeApi.listTasks({ conversationId: activeConversationId }));
              }
            }}
            onClose={() => setInspectorOpen(false)}
          />
        )}
      </div>

      <PermissionPrompts
        requests={permissionRequests}
        onRespond={async (id, decision) => {
          await window.xcodeApi.respondToPermission(id, decision);
        }}
      />

      {/* Ctrl+K Quick Search Palette */}
      {searchOpen && (
        <div
          onClick={() => setSearchOpen(false)}
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-start justify-center pt-24"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[#18181d] border border-white/[0.1] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.07]">
              <Search className="w-4 h-4 text-zinc-400" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Konuşma, proje veya AI ajanı ara..."
                className="flex-1 bg-transparent text-[13.5px] text-white placeholder-zinc-500 focus:outline-none"
              />
              <span className="text-[10.5px] text-zinc-500 font-mono">ESC</span>
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {conversations
                .filter((c) => c.title.toLowerCase().includes(searchQuery.toLowerCase()))
                .map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setActiveConversationId(c.id);
                      navigateTo('chat');
                      setSearchOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-[12.5px] text-zinc-200 hover:bg-white/[0.07]"
                  >
                    {c.title}
                  </button>
                ))}
              {agents
                .filter((a) => a.name.toLowerCase().includes(searchQuery.toLowerCase()))
                .map((a) => (
                  <button
                    key={a.id}
                    onClick={() => {
                      navigateTo('agents');
                      setSearchOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-[12.5px] text-zinc-300 hover:bg-white/[0.07] flex justify-between"
                  >
                    <span>Ajan: {a.name}</span>
                    <span className="text-[11px] text-zinc-500">{a.status}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
