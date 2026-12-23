import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  ListOrdered,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Terminal
} from 'lucide-react';
import {
  APP_VERSION,
  type AgentRecord,
  type AppSettings,
  type AppUpdateStatus,
  type ApprovalMode,
  type IsolationMode
} from '@x-code/shared';

interface SettingsViewProps {
  settings: AppSettings;
  agents: AgentRecord[];
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateStatus: AppUpdateStatus | null;
  onCheckUpdate: () => Promise<void>;
  onDownloadUpdate: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  bwrapAvailable: boolean;
  isPackaged: boolean;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  agents,
  onSaveSettings,
  updateStatus,
  onCheckUpdate,
  onDownloadUpdate,
  onInstallUpdate,
  bwrapAvailable,
  isPackaged
}) => {
  const knownIds = agents.map((a) => a.id);
  const orderedIds = [
    ...settings.fallbackOrder.filter((id) => knownIds.length === 0 || knownIds.includes(id)),
    ...knownIds.filter((id) => !settings.fallbackOrder.includes(id))
  ];

  const moveFallback = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= orderedIds.length) return;
    const next = [...orderedIds];
    const [item] = next.splice(index, 1);
    next.splice(nextIdx, 0, item);
    void onSaveSettings({ fallbackOrder: next });
  };
  return (
    <div className="h-full overflow-y-auto px-8 py-6 max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Settings</h1>
        <p className="text-[13px] text-zinc-400 mt-0.5">
          X-code v2 otomatik güncelleme, sandbox izolasyon politikası ve doğrulama ayarları.
        </p>
      </div>

      {/* App Auto-Update Card */}
      <section className="rounded-xl bg-[#151519] border border-white/[0.08] p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[14.5px] font-semibold text-white flex items-center gap-2">
              <Download className="w-4 h-4 text-[#258cf4]" />
              <span>Uygulama Güncellemeleri (GitHub Releases)</span>
            </h2>
            <p className="text-[12px] text-zinc-400 mt-0.5">
              Depo: <span className="font-mono text-zinc-300">cachyosuserr/X-code</span> · Mevcut sürüm:{' '}
              <span className="font-mono text-white">v{updateStatus?.currentVersion ?? APP_VERSION}</span>
            </p>
          </div>

          <button
            onClick={() => void onCheckUpdate()}
            disabled={updateStatus?.status === 'checking'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] text-[12px] text-zinc-100 disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${updateStatus?.status === 'checking' ? 'animate-spin' : ''}`} />
            <span>Güncellemeleri Kontrol Et</span>
          </button>
        </div>

        {/* Status Box */}
        <div className="rounded-lg bg-[#0f0f12] border border-white/[0.06] px-3.5 py-3 text-[12.5px] flex flex-wrap items-center justify-between gap-3">
          {updateStatus?.status === 'available' ? (
            <>
              <div className="text-sky-300">
                Yeni sürüm mevcut: <span className="font-mono font-semibold">v{updateStatus.latestVersion}</span>
              </div>
              <div className="flex items-center gap-2">
                {isPackaged ? (
                  <button
                    onClick={() => void onDownloadUpdate()}
                    className="px-3 py-1.5 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] text-white text-[12px] font-medium"
                  >
                    Güncellemeyi İndir
                  </button>
                ) : (
                  <button
                    onClick={() =>
                      void window.xcodeApi.openExternal(
                        updateStatus.releaseUrl ?? 'https://github.com/cachyosuserr/X-code/releases'
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#258cf4] hover:bg-[#3b9cff] text-white text-[12px] font-medium"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Release Sayfasını Aç</span>
                  </button>
                )}
              </div>
            </>
          ) : updateStatus?.status === 'downloading' ? (
            <div className="w-full space-y-1.5">
              <div className="flex justify-between text-zinc-300 text-[12px]">
                <span>Güncelleme indiriliyor...</span>
                <span className="font-mono">{updateStatus.progress ?? 0}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-[#258cf4] transition-all"
                  style={{ width: `${updateStatus.progress ?? 0}%` }}
                />
              </div>
            </div>
          ) : updateStatus?.status === 'downloaded' ? (
            <>
              <span className="text-emerald-300">
                v{updateStatus.latestVersion} indirildi ve kuruluma hazır.
              </span>
              <button
                onClick={() => void onInstallUpdate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-medium"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Yeniden Başlat ve Güncelle</span>
              </button>
            </>
          ) : updateStatus?.status === 'error' ? (
            <span className="text-amber-400">Kontrol hatası: {updateStatus.error}</span>
          ) : (
            <span className="flex items-center gap-2 text-zinc-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>X-code güncel (v{updateStatus?.currentVersion ?? APP_VERSION}).</span>
            </span>
          )}
        </div>

        <label className="flex items-center justify-between text-[12.5px] text-zinc-300 cursor-pointer">
          <span>Açılışta GitHub Releases güncellemelerini otomatik kontrol et</span>
          <input
            type="checkbox"
            checked={settings.autoCheckUpdates}
            onChange={(e) => void onSaveSettings({ autoCheckUpdates: e.target.checked })}
            className="accent-[#258cf4] w-4 h-4"
          />
        </label>
      </section>

      {/* Sandbox & Verification Settings */}
      <section className="rounded-xl bg-[#151519] border border-white/[0.08] p-5 space-y-4">
        <h2 className="text-[14.5px] font-semibold text-white flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>İzolasyon, Sandbox ve Doğrulama Kapısı</span>
        </h2>

        <label className="flex items-center justify-between text-[12.5px] text-zinc-300 cursor-pointer">
          <div>
            <div>OS Seviyesi bubblewrap (`bwrap`) Sandbox</div>
            <div className="text-[11.5px] text-zinc-500">
              {bwrapAvailable
                ? 'bubblewrap kurulu — ~/.ssh, ~/.gnupg, ~/.aws ve .env* dosyaları işçilerden gizlenir.'
                : 'bubblewrap (bwrap) sistemde bulunamadı — kurulduğunda otomatik etkinleşir.'}
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.enableSandbox}
            onChange={(e) => void onSaveSettings({ enableSandbox: e.target.checked })}
            className="accent-[#258cf4] w-4 h-4"
          />
        </label>

        <div className="space-y-1.5">
          <label className="text-[12.5px] text-zinc-300 flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5 text-zinc-400" />
            <span>Pre-Merge & Post-Merge Doğrulama Komutu (opsiyonel)</span>
          </label>
          <input
            value={settings.verifyCommand}
            onChange={(e) => void onSaveSettings({ verifyCommand: e.target.value })}
            placeholder="ör. npm run typecheck && npm test"
            className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-2 text-[12.5px] font-mono text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-[#258cf4]/50"
          />
          <p className="text-[11px] text-zinc-500">
            Birleştirme sonrası bu komut başarısız olursa değişiklikler otomatik Git rollback ile geri alınır.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-[12px] text-zinc-400">Varsayılan İzolasyon Modu</label>
            <select
              value={settings.defaultIsolation}
              onChange={(e) => void onSaveSettings({ defaultIsolation: e.target.value as IsolationMode })}
              className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-1.5 text-[12.5px] text-zinc-100"
            >
              <option value="worktree">Isolated Worktrees (Önerilen)</option>
              <option value="local">Local Checkout</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[12px] text-zinc-400">Varsayılan Onay Politikası</label>
            <select
              value={settings.defaultApproval}
              onChange={(e) => void onSaveSettings({ defaultApproval: e.target.value as ApprovalMode })}
              className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-1.5 text-[12.5px] text-zinc-100"
            >
              <option value="safe">Safe (İşlem Bazlı Onay)</option>
              <option value="plan">Plan (Salt-Okunur)</option>
              <option value="turbo">Turbo (Tam Otonom)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-[12px] text-zinc-400">Paralel İşçi Limiti</label>
            <input
              type="number"
              min={1}
              max={12}
              value={settings.maxParallelWorkers}
              onChange={(e) =>
                void onSaveSettings({ maxParallelWorkers: Math.max(1, Number(e.target.value) || 4) })
              }
              className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-1.5 text-[12.5px] text-zinc-100"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[12px] text-zinc-400">Boşta Zaman Aşımı (saniye)</label>
            <input
              type="number"
              min={30}
              max={1800}
              value={settings.idleTimeoutSec}
              onChange={(e) =>
                void onSaveSettings({ idleTimeoutSec: Math.max(30, Number(e.target.value) || 180) })
              }
              className="w-full bg-[#0e0e11] border border-white/[0.08] rounded-lg px-3 py-1.5 text-[12.5px] text-zinc-100"
            />
          </div>
        </div>
      </section>

      {/* Rate-Limit Fallback Priority Order */}
      <section className="rounded-xl bg-[#151519] border border-white/[0.08] p-5 space-y-3">
        <div>
          <h2 className="text-[14.5px] font-semibold text-white flex items-center gap-2">
            <ListOrdered className="w-4 h-4 text-amber-400" />
            <span>429 / Kota Sınırı Yedek Ajan Sırası</span>
          </h2>
          <p className="text-[12px] text-zinc-400 mt-0.5">
            Bir ajan kota sınırına takıldığında X-code otomatik olarak aşağıdaki sırada ilk müsait aktif ajana geçer.
          </p>
        </div>

        <div className="space-y-1.5">
          {orderedIds.map((id, idx) => {
            const agent = agents.find((a) => a.id === id);
            return (
              <div
                key={id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[#0f0f12] border border-white/[0.06] px-3 py-2 text-[12px]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[11px] font-mono text-zinc-500 w-5">{idx + 1}.</span>
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: agent?.accentColor ?? '#71717a' }}
                  />
                  <span className="text-zinc-200 font-medium truncate">{agent?.name ?? id}</span>
                  {agent && (
                    <span className="text-[10.5px] text-zinc-500">
                      {agent.status === 'installed' ? (agent.enabled ? 'Aktif' : 'Devre Dışı') : 'Kurulu Değil'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    disabled={idx === 0}
                    onClick={() => moveFallback(idx, -1)}
                    title="Yukarı Taşı"
                    className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.12] text-zinc-300 disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    disabled={idx === orderedIds.length - 1}
                    onClick={() => moveFallback(idx, 1)}
                    title="Aşağı Taşı"
                    className="p-1 rounded bg-white/[0.05] hover:bg-white/[0.12] text-zinc-300 disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
