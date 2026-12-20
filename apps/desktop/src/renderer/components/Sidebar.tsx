import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FolderGit2,
  FolderPlus,
  Gauge,
  LayoutGrid,
  MessageSquare,
  Plus,
  Settings,
  Trash2
} from 'lucide-react';
import type { AgentRecord, ConversationRecord, ProjectRecord } from '@x-code/shared';

export type ActiveNavView = 'chat' | 'automations' | 'agents' | 'limits' | 'settings';

interface SidebarProps {
  activeView: ActiveNavView;
  onSelectView: (view: ActiveNavView) => void;
  projects: ProjectRecord[];
  activeProjectId: string | null;
  onSelectProject: (id: string) => void;
  onAddProject: () => void;
  conversations: ConversationRecord[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  agents: AgentRecord[];
  limitAlertCount: number;
  version: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  projects,
  activeProjectId,
  onSelectProject,
  onAddProject,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  agents,
  limitAlertCount,
  version
}) => {
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [convsOpen, setConvsOpen] = useState(true);

  const activeAgentCount = agents.filter((a) => a.enabled && a.status === 'installed').length;
  const installedCount = agents.filter((a) => a.status === 'installed').length;

  return (
    <aside className="w-[244px] shrink-0 h-full flex flex-col bg-[#111114] border-r border-white/[0.05] select-none">
      {/* Primary actions matching reference screenshot */}
      <div className="p-2.5 space-y-1">
        <button
          onClick={onNewConversation}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium transition-all ${
            activeView === 'chat' && !activeConversationId
              ? 'bg-white/[0.11] text-white border border-white/[0.08]'
              : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.10] border border-white/[0.05]'
          }`}
        >
          <Plus className="w-4 h-4 text-zinc-300" />
          <span>New Conversation</span>
        </button>

        <button
          onClick={() => onSelectView('automations')}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors ${
            activeView === 'automations'
              ? 'bg-white/[0.09] text-white font-medium'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span>Automations</span>
        </button>

        <button
          onClick={() => onSelectView('agents')}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] transition-colors ${
            activeView === 'agents'
              ? 'bg-white/[0.09] text-white font-medium'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <LayoutGrid className="w-4 h-4 shrink-0" />
            <span>Agents & Plugins</span>
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-zinc-300 tabular-nums">
            {activeAgentCount}/{installedCount}
          </span>
        </button>

        <button
          onClick={() => onSelectView('limits')}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] transition-colors ${
            activeView === 'limits'
              ? 'bg-white/[0.09] text-white font-medium'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Gauge className="w-4 h-4 shrink-0" />
            <span>Limits & Quotas</span>
          </span>
          {limitAlertCount > 0 && (
            <span className="text-[10.5px] px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/35 text-amber-300 tabular-nums">
              {limitAlertCount}!
            </span>
          )}
        </button>
      </div>

      {/* Scrollable Projects & Conversations */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
        {/* Projects section */}
        <div>
          <div className="flex items-center justify-between px-1.5 mb-1">
            <button
              onClick={() => setProjectsOpen((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors"
            >
              <span>Projects</span>
              {projectsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>
            <button
              onClick={onAddProject}
              title="Proje Klasörü Ekle"
              className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {projectsOpen && (
            <div className="space-y-0.5">
              {projects.length === 0 ? (
                <button
                  onClick={onAddProject}
                  className="w-full text-left px-2.5 py-1.5 rounded-md text-[12px] text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.04]"
                >
                  + Proje klasörü seç...
                </button>
              ) : (
                projects.map((p) => {
                  const selected = p.id === activeProjectId;
                  return (
                    <button
                      key={p.id}
                      onClick={() => onSelectProject(p.id)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[12.5px] transition-colors ${
                        selected
                          ? 'bg-white/[0.08] text-zinc-100'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <FolderGit2 className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                        <span className="truncate">{p.name}</span>
                      </span>
                      <span className="text-[10px] text-zinc-500 shrink-0 ml-1.5 font-mono">
                        {p.gitBranch}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Conversations section */}
        <div>
          <div className="flex items-center justify-between px-1.5 mb-1">
            <button
              onClick={() => setConvsOpen((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors"
            >
              <span>Conversations</span>
              {convsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>
            <button
              onClick={onNewConversation}
              title="Yeni Konuşma"
              className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {convsOpen && (
            <div className="space-y-0.5">
              {conversations.length === 0 ? (
                <div className="px-2.5 py-1.5 text-[12px] text-zinc-600">Henüz konuşma yok</div>
              ) : (
                conversations.map((c) => {
                  const selected = activeView === 'chat' && c.id === activeConversationId;
                  return (
                    <div
                      key={c.id}
                      onClick={() => onSelectConversation(c.id)}
                      className={`group flex items-center justify-between px-2.5 py-1.5 rounded-md text-[12.5px] cursor-pointer transition-colors ${
                        selected
                          ? 'bg-white/[0.08] text-zinc-100'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <MessageSquare className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                        <span className="truncate">{c.title}</span>
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteConversation(c.id);
                        }}
                        title="Konuşmayı Sil"
                        className="opacity-0 group-hover:opacity-100 p-1 rounded text-zinc-500 hover:text-red-400 transition-all"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Settings matching reference screenshot */}
      <div className="p-2.5 border-t border-white/[0.05] flex items-center justify-between">
        <button
          onClick={() => onSelectView('settings')}
          className={`flex-1 flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors ${
            activeView === 'settings'
              ? 'bg-white/[0.09] text-white font-medium'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          <span>Settings</span>
        </button>
        <span className="text-[10.5px] text-zinc-600 font-mono pr-2">v{version}</span>
      </div>
    </aside>
  );
};
