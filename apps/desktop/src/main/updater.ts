import { app } from 'electron';
import electronUpdater from 'electron-updater';
import { APP_VERSION, type AppUpdateStatus } from '@x-code/shared';

const { autoUpdater } = electronUpdater;

const GITHUB_RELEASES_API = 'https://api.github.com/repos/cachyosuserr/X-code/releases/latest';
const GITHUB_RELEASES_WEB = 'https://github.com/cachyosuserr/X-code/releases';

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export class AppUpdaterController {
  private status: AppUpdateStatus;
  private onChange: (status: AppUpdateStatus) => void;

  constructor(onChange: (status: AppUpdateStatus) => void) {
    this.onChange = onChange;
    this.status = {
      currentVersion: app.getVersion() || APP_VERSION,
      status: 'idle',
      releaseUrl: GITHUB_RELEASES_WEB
    };

    if (app.isPackaged) {
      autoUpdater.autoDownload = false;
      autoUpdater.on('checking-for-update', () => this.update({ status: 'checking', error: undefined }));
      autoUpdater.on('update-available', (info) =>
        this.update({
          status: 'available',
          latestVersion: info.version,
          releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined,
          releaseUrl: `${GITHUB_RELEASES_WEB}/tag/v${info.version}`
        })
      );
      autoUpdater.on('update-not-available', (info) =>
        this.update({ status: 'up_to_date', latestVersion: info.version })
      );
      autoUpdater.on('download-progress', (p) =>
        this.update({ status: 'downloading', progress: Math.round(p.percent) })
      );
      autoUpdater.on('update-downloaded', (info) =>
        this.update({ status: 'downloaded', latestVersion: info.version, progress: 100 })
      );
      autoUpdater.on('error', (err) =>
        this.update({ status: 'error', error: err.message })
      );
    }
  }

  private update(patch: Partial<AppUpdateStatus>): void {
    this.status = { ...this.status, ...patch };
    this.onChange(this.status);
  }

  getStatus(): AppUpdateStatus {
    return this.status;
  }

  async checkForUpdates(): Promise<AppUpdateStatus> {
    this.update({ status: 'checking', error: undefined });
    if (app.isPackaged) {
      try {
        await autoUpdater.checkForUpdates();
        return this.status;
      } catch (err) {
        this.update({ status: 'error', error: err instanceof Error ? err.message : String(err) });
        return this.status;
      }
    }

    // Unpackaged / dev mode: check GitHub Releases API directly
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(GITHUB_RELEASES_API, {
        signal: controller.signal,
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `X-code-Desktop/${APP_VERSION}` }
      });
      clearTimeout(timer);

      if (res.status === 404) {
        this.update({ status: 'up_to_date', latestVersion: this.status.currentVersion });
        return this.status;
      }
      if (!res.ok) {
        throw new Error(`GitHub API HTTP ${res.status}`);
      }
      const data = (await res.json()) as { tag_name?: string; body?: string; html_url?: string };
      const latest = (data.tag_name ?? this.status.currentVersion).replace(/^v/i, '');
      const hasNewer = compareSemver(latest, this.status.currentVersion) > 0;
      this.update({
        status: hasNewer ? 'available' : 'up_to_date',
        latestVersion: latest,
        releaseNotes: data.body,
        releaseUrl: data.html_url ?? GITHUB_RELEASES_WEB
      });
      return this.status;
    } catch (err) {
      this.update({
        status: 'error',
        error: err instanceof Error ? err.message : 'Güncelleme kontrol edilemedi'
      });
      return this.status;
    }
  }

  async downloadUpdate(): Promise<AppUpdateStatus> {
    if (!app.isPackaged) {
      return this.status;
    }
    this.update({ status: 'downloading', progress: 0 });
    await autoUpdater.downloadUpdate();
    return this.status;
  }

  quitAndInstall(): void {
    if (app.isPackaged) {
      autoUpdater.quitAndInstall();
    }
  }
}
