import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div className="h-screen w-screen bg-[#0d0d0f] text-zinc-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#151519] border border-red-500/35 p-6 space-y-4 shadow-2xl">
          <div className="flex items-center gap-2.5 text-red-300">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h1 className="text-[15px] font-semibold text-white">Beklenmeyen Arayüz Hatası</h1>
          </div>
          <p className="text-[12.5px] text-zinc-400 leading-relaxed">
            X-code arayüzü beklenmeyen bir hatayla karşılaştı. Arka plandaki verileriniz güvende.
          </p>
          <pre className="rounded-lg bg-[#0a0a0c] border border-white/[0.07] p-3 text-[11px] font-mono text-red-200 overflow-auto max-h-40 whitespace-pre-wrap">
            {this.state.error.message}
          </pre>
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={() => this.setState({ error: null })}
              className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-zinc-200"
            >
              Tekrar Dene
            </button>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] text-[12px] font-medium text-white"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Yeniden Yükle</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
