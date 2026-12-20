import React, { useState } from 'react';
import { Clock, Play, Plus, Trash2 } from 'lucide-react';
import type { AgentRecord, AutomationRecord, OrchestrationMode, ProjectRecord } from '@x-code/shared';

interface AutomationsViewProps {
  automations: AutomationRecord[];
  projects: ProjectRecord[];
  activeProjectId: string | null;
  agents: AgentRecord[];
  onSave: (auto: Omit<AutomationRecord, 'id' | 'createdAt'> & { id?: string }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRunNow: (id: string) => Promise<void>;
}

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  automations,
  projects,
  activeProjectId,
  agents,
  onSave,
  onDelete,
  onRunNow
}) => {
  const installed = agents.filter((a) => a.status === 'installed' && a.enabled);
  const [name, setName] = useState('');
  const [cron, setCron] = useState('0 2 * * *');
  const [mode, setMode] = useState<OrchestrationMode>('conductor');
  const [chiefId, setChiefId] = useState(installed[0]?.id ?? 'antigravity');
  const [prompt, setPrompt] = useState('');
  const [runningId, setRunningId] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const projectId = activeProjectId ?? projects[0]?.id;
    if (!projectId || !name.trim() || !prompt.trim()) return;
    await onSave({
      name: name.trim(),
      projectId,
      cronExpression: cron.trim() || '0 2 * * *',
      mode,
      chiefAgentId: chiefId,
      workerAgentIds: installed.map((a) => a.id),
      prompt: prompt.trim(),
      enabled: true
    });
    setName('');
    setPrompt('');
  };

  return (
    <div className="h-full overflow-y-auto px-8 py-6 max-w-4xl mx-auto space-y-6">
      <div>
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-semibold text-white tracking-tight">Automations</h1>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
            Cron Zamanlayıcı Aktif
          </span>
        </div>
        <p className="text-[13px] text-zinc-400 mt-0.5">
          Zamanlanmış veya tek tıkla tetiklenebilir çoklu AI ajan iş akışları — tamamlandığında Linux masaüstü bildirimi gönderir.
        </p>
      </div>

      {/* Create Automation Form */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="rounded-xl bg-[#151519] border border-white/[0.08] p-4 space-y-3"
      >
        <div className="text-[13px] font-medium text-white flex items-center gap-2">
          <Plus className="w-4 h-4 text-[#258cf4]" />
          <span>Yeni Çoklu Ajan Otomasyonu</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Otomasyon adı (ör. Gece Kod İnceleme)"
            className="bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-2 text-[12.5px] text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#258cf4]/50"
          />
          <input
            value={cron}
            onChange={(e) => setCron(e.target.value)}
            placeholder="Cron (0 2 * * *)"
            className="bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-2 text-[12.5px] font-mono text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#258cf4]/50"
          />
          <div className="flex gap-2">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as OrchestrationMode)}
              className="flex-1 bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2.5 py-2 text-[12px] text-zinc-200 focus:outline-none"
            >
              <option value="conductor">Orkestra (Şef)</option>
              <option value="council">Konsey (Tartışma)</option>
              <option value="pipeline">Kodla → İncele → Düzelt</option>
              <option value="broadcast">Toplu Görev</option>
              <option value="arena">Paralel Arena</option>
            </select>
            <select
              value={chiefId}
              onChange={(e) => setChiefId(e.target.value)}
              className="flex-1 bg-[#0e0e11] border border-white/[0.08] rounded-lg px-2.5 py-2 text-[12px] text-zinc-200 focus:outline-none"
            >
              {installed.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={2}
          placeholder="Otomasyon görevi... (ör. Son değişikliklerde güvenlik ve performans sorunlarını tara, birim testleri güncelle)"
          className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-2 text-[12.5px] text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#258cf4]/50 resize-none"
        />

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!name.trim() || !prompt.trim()}
            className="px-3.5 py-1.5 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] disabled:opacity-40 text-[12.5px] font-medium text-white transition-colors"
          >
            Otomasyon Ekle
          </button>
        </div>
      </form>

      {/* Automations List */}
      <div className="space-y-2.5">
        {automations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.08] p-8 text-center text-[13px] text-zinc-500">
            Henüz kayıtlı otomasyon yok.
          </div>
        ) : (
          automations.map((auto) => (
            <div
              key={auto.id}
              className="rounded-xl bg-[#151519] border border-white/[0.07] p-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Clock className="w-3.5 h-3.5 text-zinc-400" />
                  <span className="text-[14px] font-medium text-white">{auto.name}</span>
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                    {auto.cronExpression}
                  </span>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#258cf4]/15 text-sky-300 uppercase">
                    {auto.mode}
                  </span>
                </div>
                <p className="text-[12.5px] text-zinc-400 mt-1 truncate">{auto.prompt}</p>
                {auto.lastRunAt && (
                  <p className="text-[11px] text-zinc-500 mt-1">
                    Son çalışma: {new Date(auto.lastRunAt).toLocaleString('tr-TR')} ({auto.lastStatus})
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={async () => {
                    setRunningId(auto.id);
                    try {
                      await onRunNow(auto.id);
                    } finally {
                      setRunningId(null);
                    }
                  }}
                  disabled={runningId !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[12px] text-zinc-100 disabled:opacity-40"
                >
                  <Play className="w-3 h-3" />
                  <span>{runningId === auto.id ? 'Çalışıyor...' : 'Şimdi Çalıştır'}</span>
                </button>
                <button
                  onClick={() => void onDelete(auto.id)}
                  className="p-2 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-white/[0.05]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
