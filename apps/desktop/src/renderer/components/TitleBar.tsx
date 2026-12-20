import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Minus,
  PanelLeft,
  PanelRight,
  Search,
  Square,
  X
} from 'lucide-react';
import type { AppUpdateStatus } from '@x-code/shared';

interface TitleBarProps {
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  onToggleSidebar: () => void;
  onToggleInspector: () => void;
  onOpenSearch: () => void;
  onBack: () => void;
  onForward: () => void;
  canBack: boolean;
  canForward: boolean;
  updateStatus: AppUpdateStatus | null;
  onOpenUpdates: () => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  sidebarOpen,
  inspectorOpen,
  onToggleSidebar,
  onToggleInspector,
  onOpenSearch,
  onBack,
  onForward,
  canBack,
  canForward,
  updateStatus,
  onOpenUpdates
}) => {
  const hasUpdate = updateStatus?.status === 'available' || updateStatus?.status === 'downloaded';

  return (
    <header className="app-drag h-10 shrink-0 flex items-center justify-between px-3 bg-[#0d0d0f] border-b border-white/[0.05] select-none">
      {/* Left navigation matching reference screenshot */}
      <div className="app-no-drag flex items-center gap-1.5">
        <div className="flex items-center gap-1.5 pr-1.5 mr-0.5">
          <svg viewBox="0 0 32 32" className="w-4 h-4 text-zinc-200" fill="none">
            <path
              d="M7 26L14.2 7.2C14.8 5.6 17.2 5.6 17.8 7.2L25 26H21L16 12.6L11 26H7Z"
              fill="currentColor"
            />
            <circle cx="16" cy="22.5" r="2.2" fill="#258cf4" />
          </svg>
        </div>

        <button
          onClick={onToggleSidebar}
          title={sidebarOpen ? 'Kenar çubuğunu gizle' : 'Kenar çubuğunu göster'}
          className={`p-1.5 rounded-md transition-colors ${
            sidebarOpen ? 'text-zinc-300 hover:bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]'
          }`}
        >
          <PanelLeft className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={onBack}
          disabled={!canBack}
          title="Geri"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={onForward}
          disabled={!canForward}
          title="İleri"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] disabled:opacity-30 disabled:hover:bg-transparent transition-colors"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={onOpenSearch}
          title="Hızlı Ara (Ctrl+K)"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Right inspector & window controls */}
      <div className="app-no-drag flex items-center gap-1">
        {hasUpdate && (
          <button
            onClick={onOpenUpdates}
            className="mr-2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#258cf4]/15 border border-[#258cf4]/35 text-[#60a5fa] text-[11px] font-medium hover:bg-[#258cf4]/25 transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>v{updateStatus?.latestVersion} hazır</span>
          </button>
        )}

        <button
          onClick={onToggleInspector}
          title={inspectorOpen ? 'Denetçi panelini gizle' : 'Diff & Orkestra panelini aç'}
          className={`p-1.5 rounded-md transition-colors ${
            inspectorOpen ? 'text-zinc-200 bg-white/[0.08]' : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]'
          }`}
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-3.5 bg-white/[0.08] mx-1" />

        <button
          onClick={() => void window.xcodeApi.windowMinimize()}
          title="Küçült"
          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => void window.xcodeApi.windowMaximize()}
          title="Ekranı Kapla"
          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          onClick={() => void window.xcodeApi.windowClose()}
          title="Kapat"
          className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-red-500/80 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
