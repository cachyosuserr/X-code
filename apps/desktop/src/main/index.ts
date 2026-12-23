import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import { AutomationScheduler, isBwrapAvailable, summarizeAutomationRun, XCodeEngine } from '@x-code/core';
import {
  APP_VERSION,
  type AgentStreamEvent,
  type AgentUpdatePatch,
  type AppSettings,
  type AutomationRecord,
  type PermissionDecision,
  type PermissionRequest,
  type SendPromptRequest
} from '@x-code/shared';
import type { InstallTarget } from '@x-code/agents';
import { TerminalRunner } from './terminal.js';
import { AppUpdaterController } from './updater.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;
let engine: XCodeEngine;
let updater: AppUpdaterController;
let scheduler: AutomationScheduler;
let terminalRunner: TerminalRunner;

function broadcastEvent(event: AgentStreamEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('xcode:event', event);
  }
}

function resolvePreloadPath(): string {
  const distCandidate = path.join(__dirname, 'preload.cjs');
  if (fs.existsSync(distCandidate)) return distCandidate;
  return path.resolve(__dirname, '../../src/main/preload.cjs');
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1020,
    minHeight: 680,
    frame: false,
    backgroundColor: '#0d0d0f',
    title: 'X-code',
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    const indexHtml = path.resolve(__dirname, '../renderer/index.html');
    void mainWindow.loadFile(indexHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function recordAutomationRun(id: string, lastStatus: string): void {
  const current = engine.listAutomations().find((a) => a.id === id);
  if (current) engine.saveAutomation({ ...current, lastRunAt: new Date().toISOString(), lastStatus });
}

async function runAutomation(auto: AutomationRecord, label: string, unattended = false) {
  try {
    const conversation = engine.createConversation({
      projectId: auto.projectId,
      title: `[${label}] ${auto.name}`,
      mode: auto.mode,
      chiefAgentId: auto.chiefAgentId
    });
    const { tasks } = await engine.sendPrompt(
      {
        conversationId: conversation.id,
        prompt: auto.prompt,
        mode: auto.mode,
        chiefAgentId: auto.chiefAgentId,
        selectedWorkerIds: auto.workerAgentIds,
        isolationMode: 'worktree',
        approvalMode: 'safe'
      },
      { unattended }
    );
    const status = summarizeAutomationRun(tasks);
    recordAutomationRun(auto.id, status);
    return { conversation, tasks, status };
  } catch (err) {
    recordAutomationRun(auto.id, `error: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
}

function registerIpcHandlers(): void {
  // Window
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) return shell.openExternal(url);
    return undefined;
  });
  ipcMain.handle('app:systemInfo', async () => ({
    username: os.userInfo().username || 'User',
    hostname: os.hostname(),
    platform: process.platform,
    version: app.getVersion() || APP_VERSION,
    bwrapAvailable: await isBwrapAvailable(),
    isPackaged: app.isPackaged
  }));

  // Agents
  ipcMain.handle('agents:list', () => engine.getAgents());
  ipcMain.handle('agents:refresh', () => engine.refreshAgents(true));
  ipcMain.handle('agents:toggle', (_e, agentId: string, enabled: boolean) =>
    engine.toggleAgent(agentId, enabled)
  );
  ipcMain.handle('agents:config', (_e, agentId: string, patch: AgentUpdatePatch) =>
    engine.updateAgentConfig(agentId, patch)
  );
  ipcMain.handle('agents:install', (_e, agentId: string, target: InstallTarget = 'cli') =>
    engine.installAgent(agentId, target)
  );
  ipcMain.handle('agents:update', (_e, agentId: string) => engine.updateAgent(agentId));
  ipcMain.handle('agents:checkUpdates', () => engine.checkAllAgentUpdates());

  // Projects
  ipcMain.handle('projects:list', () => engine.listProjects());
  ipcMain.handle('projects:add', (_e, dirPath: string) => engine.addProject(dirPath));
  ipcMain.handle('projects:delete', (_e, id: string) => engine.deleteProject(id));
  ipcMain.handle('projects:listFiles', (_e, projectId: string) => engine.listProjectFiles(projectId));
  ipcMain.handle('projects:pick', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Proje Klasörü Seç',
      properties: ['openDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return engine.addProject(res.filePaths[0]);
  });
  ipcMain.handle('projects:pickImages', async () => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Görsel / Referans Dosya Ekle',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Görseller', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] },
        { name: 'Tüm Dosyalar', extensions: ['*'] }
      ]
    });
    return res.canceled ? [] : res.filePaths;
  });

  // Conversations & Prompt
  ipcMain.handle('conversations:list', (_e, projectId?: string) => engine.listConversations(projectId));
  ipcMain.handle('conversations:create', (_e, opts) => engine.createConversation(opts));
  ipcMain.handle('conversations:delete', (_e, id: string) => engine.deleteConversation(id));
  ipcMain.handle('messages:list', (_e, conversationId: string) => engine.listMessages(conversationId));
  ipcMain.handle('prompt:send', (_e, req: SendPromptRequest) => engine.sendPrompt(req));

  // Permissions
  ipcMain.handle('permissions:list', () => engine.listPermissionRequests());
  ipcMain.handle('permissions:respond', (_e, id: string, decision: PermissionDecision) =>
    engine.respondToPermission(id, decision)
  );

  // Tasks
  ipcMain.handle('tasks:list', (_e, filter?: { conversationId?: string; projectId?: string }) =>
    engine.listTasks(filter)
  );
  ipcMain.handle('tasks:cancel', (_e, taskId: string) => engine.cancelTask(taskId));
  ipcMain.handle('tasks:approve', (_e, taskId: string) => engine.approveAndMergeTask(taskId));
  ipcMain.handle('tasks:reject', (_e, taskId: string) => engine.rejectTask(taskId));
  ipcMain.handle('tasks:review', (_e, taskId: string, reviewerAgentId: string) =>
    engine.reviewTask(taskId, reviewerAgentId)
  );
  ipcMain.handle('tasks:revise', (_e, taskId: string, instructions: string) =>
    engine.reviseTask(taskId, instructions)
  );
  ipcMain.handle('tasks:overlaps', (_e, projectId: string) => engine.detectFileOverlaps(projectId));
  ipcMain.handle('tasks:synthesizeArena', (_e, batchId: string, chiefAgentId: string) =>
    engine.synthesizeArenaBatch(batchId, chiefAgentId)
  );

  // Built-in Terminal / Auth Runner
  ipcMain.handle('terminal:run', (_e, command: string, projectId?: string) => {
    const project = projectId ? engine.listProjects().find((p) => p.id === projectId) : undefined;
    const cwd = project?.path ?? process.cwd();
    return terminalRunner.run(command, cwd);
  });
  ipcMain.handle('terminal:input', (_e, data: string) => terminalRunner.write(data));
  ipcMain.handle('terminal:stop', () => {
    terminalRunner.stop();
  });

  // Shared Project Memory (Notes)
  ipcMain.handle('notes:list', (_e, projectId: string) => engine.listNotes(projectId));
  ipcMain.handle('notes:save', (_e, projectId: string, key: string, content: string) =>
    engine.saveNote(projectId, key, content, 'user')
  );
  ipcMain.handle('notes:delete', (_e, id: string) => engine.deleteNote(id));

  // Usage, Quotas & Rate-Limit History
  ipcMain.handle('usage:snapshots', () => engine.getUsageSnapshots());
  ipcMain.handle('usage:events', (_e, limit = 100, agentId?: string) =>
    engine.listRateLimitEvents(limit, agentId)
  );
  ipcMain.handle('usage:clearEvents', (_e, agentId?: string) =>
    engine.clearRateLimitEvents(agentId)
  );
  ipcMain.handle('usage:clearCooldown', (_e, agentId: string) =>
    engine.clearAgentCooldown(agentId)
  );

  // Automations
  ipcMain.handle('automations:list', (_e, projectId?: string) => engine.listAutomations(projectId));
  ipcMain.handle(
    'automations:save',
    (_e, auto: Omit<AutomationRecord, 'id' | 'createdAt'> & { id?: string }) =>
      engine.saveAutomation(auto)
  );
  ipcMain.handle('automations:delete', (_e, id: string) => engine.deleteAutomation(id));
  ipcMain.handle('automations:runNow', async (_e, id: string) => {
    const auto = engine.listAutomations().find((a) => a.id === id);
    if (!auto) throw new Error('Otomasyon bulunamadı.');
    const { conversation, tasks } = await runAutomation(auto, 'Otomasyon');
    return { conversation, tasks };
  });

  // Settings & Updater
  ipcMain.handle('settings:get', () => engine.getSettings());
  ipcMain.handle('settings:save', (_e, patch: Partial<AppSettings>) => engine.saveSettings(patch));
  ipcMain.handle('updater:status', () => updater.getStatus());
  ipcMain.handle('updater:check', () => updater.checkForUpdates());
  ipcMain.handle('updater:download', () => updater.downloadUpdate());
  ipcMain.handle('updater:install', () => updater.quitAndInstall());
}

app.whenReady().then(async () => {
  engine = new XCodeEngine();
  engine.interactivePermissions = true;
  await engine.init();

  // Seed current working project in unpackaged dev mode if user has none yet
  if (!app.isPackaged && engine.listProjects().length === 0) {
    const defaultProj = path.resolve(__dirname, '../../../..');
    if (fs.existsSync(defaultProj)) {
      await engine.addProject(defaultProj);
    }
  }

  engine.on('event', (evt: AgentStreamEvent) => {
    broadcastEvent(evt);
    if (evt.type === 'permission_request' && !mainWindow?.isFocused() && Notification.isSupported()) {
      const request = evt.payload as PermissionRequest;
      const notification = new Notification({ title: `${request.agentName} izin istiyor`, body: request.title });
      notification.on('click', () => mainWindow?.show());
      notification.show();
    }
  });

  updater = new AppUpdaterController((status) => {
    broadcastEvent({
      type: 'app_update',
      payload: status,
      timestamp: new Date().toISOString()
    });
  });

  terminalRunner = new TerminalRunner((chunk, done) => {
    broadcastEvent({
      type: 'terminal_output',
      text: chunk,
      payload: { done: Boolean(done) },
      timestamp: new Date().toISOString()
    });
  });

  scheduler = new AutomationScheduler(
    () => engine.listAutomations(),
    async (auto) => {
      const { conversation, status } = await runAutomation(auto, 'Cron', true);
      const ok = status === 'completed';
      broadcastEvent({
        type: 'automation_triggered',
        conversationId: conversation.id,
        text: `Otomasyon ${ok ? 'tamamlandı' : 'başarısız oldu'}: ${auto.name}`,
        timestamp: new Date().toISOString()
      });
      if (Notification.isSupported()) {
        new Notification({
          title: `X-code Otomasyon: ${auto.name}`,
          body: ok ? 'Zamanlanmış çoklu AI görevi tamamlandı.' : status
        }).show();
      }
    }
  );
  scheduler.start();

  registerIpcHandlers();
  createWindow();

  if (engine.getSettings().autoCheckUpdates) {
    setTimeout(() => {
      void updater.checkForUpdates();
    }, 3500).unref();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  scheduler?.stop();
  terminalRunner?.stop();
  engine?.close();
  if (process.platform !== 'darwin') app.quit();
});
