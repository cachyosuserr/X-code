import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { PermissionDecision, PermissionRequest } from '@x-code/shared';

const KIND_LABELS: Record<string, string> = {
  execute: 'Komut çalıştırma',
  edit: 'Dosya düzenleme',
  delete: 'Dosya silme',
  move: 'Dosya taşıma',
  read: 'Dosya okuma',
  search: 'Arama',
  fetch: 'Ağ erişimi'
};

interface PermissionPromptsProps {
  requests: PermissionRequest[];
  onRespond: (id: string, decision: PermissionDecision) => Promise<void>;
}

export const PermissionPrompts: React.FC<PermissionPromptsProps> = ({ requests, onRespond }) => {
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const request = requests[0];
  if (!request) return null;

  const respond = async (decision: PermissionDecision) => {
    setRespondingId(request.id);
    try {
      await onRespond(request.id, decision);
    } finally {
      setRespondingId(null);
    }
  };
  const disabled = respondingId === request.id;

  return (
    <div
      role="alertdialog"
      aria-label="Ajan izin isteği"
      className="fixed top-14 right-4 z-50 w-[420px] max-w-[calc(100vw-2rem)] rounded-2xl bg-[#18181d] border border-amber-500/40 shadow-2xl p-4 space-y-3"
    >
      <div className="flex items-center gap-2 text-[13px] text-white">
        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
        <span className="font-medium">{request.agentName} izin istiyor</span>
        {requests.length > 1 && (
          <span className="ml-auto text-[11px] text-zinc-400">+{requests.length - 1} bekliyor</span>
        )}
      </div>

      <div className="text-[12px] text-zinc-400">
        {KIND_LABELS[request.kind] ?? 'Araç kullanımı'} ·{' '}
        <span className={request.sandboxed ? 'text-emerald-400' : 'text-amber-400'}>
          {request.sandboxed ? 'sandbox içinde' : 'sandbox dışında'}
        </span>
      </div>
      <div className="text-[12.5px] text-zinc-200 break-words max-h-24 overflow-y-auto">{request.title}</div>
      {request.detail && (
        <pre className="max-h-48 overflow-auto rounded-lg bg-black/40 p-2.5 text-[11.5px] text-zinc-200 whitespace-pre-wrap break-all">
          {request.detail}
        </pre>
      )}
      {request.locations.length > 0 && (
        <div className="max-h-24 overflow-y-auto text-[11px] font-mono text-zinc-400 break-all">
          {request.locations.map((location) => (
            <div key={location}>{location}</div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <button
          disabled={disabled}
          onClick={() => void respond('reject')}
          className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-zinc-200 disabled:opacity-50"
        >
          Reddet
        </button>
        <button
          disabled={disabled}
          onClick={() => void respond('allow_task')}
          className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-zinc-200 disabled:opacity-50"
        >
          Bu görevde hep izin ver
        </button>
        <button
          disabled={disabled}
          onClick={() => void respond('allow_once')}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[12px] text-white font-medium disabled:opacity-50"
        >
          Bir kez izin ver
        </button>
      </div>
    </div>
  );
};
