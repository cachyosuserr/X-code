import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAgentVersions,
  discoverAllAgents,
  getXCodeDataDir,
  installAgentToolchain,
  probeAgentUsage,
  updateAgentToolchain,
  type InstallTarget
} from '@x-code/agents';
import {
  executeWithProtocolNegotiation,
  type AcpPermissionRequest,
  type McpOrchestratorBridge,
  type ProtocolExecutionRequest
} from '@x-code/protocols';
import type {
  AgentRecord,
  AgentStreamEvent,
  AgentUpdatePatch,
  AgentUsageSnapshot,
  AppSettings,
  ApprovalMode,
  AutomationRecord,
  ConversationRecord,
  IsolationMode,
  MessageRecord,
  OrchestrationMode,
  PermissionDecision,
  PermissionRequest,
  ProjectNote,
  ProjectRecord,
  RateLimitEvent,
  SendPromptRequest,
  TaskRecord
} from '@x-code/shared';
import { hostMcpBridge, type McpBridgeHost } from './mcp-host.js';
import { decidePermission } from './permissions.js';
import { assessPatchRisk } from './risk.js';
import { buildBwrapSpawn, findSensitiveFiles, isBwrapAvailable } from './sandbox.js';
import { XCodeStore } from './store.js';
import {
  captureWorktreeDiff,
  cleanupWorktree,
  createTaskWorktree,
  inspectGitRepo,
  mergeDiffWithRollback,
  runVerifyCommand
} from './worktree.js';

interface DelegationSpec {
  agentId: string;
  prompt: string;
  model?: string;
}

function parseDelegationDirectives(chiefOutput: string): DelegationSpec[] {
  const regex = /```xcode-delegate\s*([\s\S]*?)```/gi;
  const specs: DelegationSpec[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(chiefOutput)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim()) as unknown;
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).agentId === 'string' &&
          typeof (item as Record<string, unknown>).prompt === 'string'
        ) {
          specs.push({
            agentId: String((item as Record<string, unknown>).agentId),
            prompt: String((item as Record<string, unknown>).prompt),
            model:
              typeof (item as Record<string, unknown>).model === 'string'
                ? String((item as Record<string, unknown>).model)
                : undefined
          });
        }
      }
    } catch {
      // ignore malformed JSON block
    }
  }
  return specs;
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'release',
  '.x-code',
  '.next',
  'target',
  '__pycache__',
  '.venv'
]);

async function walkProjectFiles(rootDir: string, maxFiles = 600): Promise<string[]> {
  const results: string[] = [];
  const queue: string[] = [''];

  while (queue.length > 0 && results.length < maxFiles) {
    const relDir = queue.shift()!;
    const absDir = path.join(rootDir, relDir);
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      if (IGNORED_DIRS.has(ent.name)) continue;
      const relPath = relDir ? path.join(relDir, ent.name) : ent.name;
      if (ent.isDirectory()) {
        queue.push(relPath);
      } else if (ent.isFile()) {
        results.push(relPath);
      }
    }
  }
  return results.sort();
}

export function buildConversationContext(
  messages: MessageRecord[],
  opts: { maxTurns?: number; maxCharsPerMessage?: number; maxTotalChars?: number } = {}
): string {
  const maxTurns = opts.maxTurns ?? 12;
  const maxCharsPerMessage = opts.maxCharsPerMessage ?? 2400;
  const maxTotalChars = opts.maxTotalChars ?? 12_000;

  const relevant = messages.filter((m) => m.senderRole !== 'system' && m.content.trim()).slice(-maxTurns);
  if (relevant.length === 0) return '';

  const selected: string[] = [];
  let totalChars = 0;

  for (let i = relevant.length - 1; i >= 0; i--) {
    const m = relevant[i];
    const speaker =
      m.senderRole === 'user'
        ? 'Kullanıcı'
        : m.senderRole === 'chief'
          ? `Şef · ${m.agentName ?? m.agentId ?? 'AI'}`
          : `Ajan · ${m.agentName ?? m.agentId ?? 'AI'}`;
    const raw = m.content.trim();
    const clipped =
      raw.length > maxCharsPerMessage ? `${raw.slice(0, maxCharsPerMessage)}\n... [kısaltıldı]` : raw;
    const entry = `[${speaker}]:\n${clipped}`;
    if (selected.length > 0 && totalChars + entry.length + 2 > maxTotalChars) break;
    selected.push(entry);
    totalChars += entry.length + 2;
  }

  return selected.reverse().join('\n\n');
}

async function buildEnrichedPrompt(
  projectPath: string,
  rawPrompt: string,
  attachedFiles?: string[],
  attachedImages?: string[]
): Promise<string> {
  const sections: string[] = [rawPrompt];

  if (attachedFiles && attachedFiles.length > 0) {
    const fileBlocks: string[] = [];
    for (const rel of attachedFiles.slice(0, 12)) {
      const resolved = path.resolve(projectPath, rel);
      const backRel = path.relative(projectPath, resolved);
      if (backRel.startsWith('..') || path.isAbsolute(backRel)) continue;
      try {
        const content = await fs.readFile(resolved, 'utf8');
        fileBlocks.push(
          `--- Eklenen Dosya: ${rel} ---\n\`\`\`\n${content.slice(0, 12_000)}\n\`\`\``
        );
      } catch {
        fileBlocks.push(`--- Eklenen Dosya: ${rel} (okunamadı) ---`);
      }
    }
    if (fileBlocks.length > 0) {
      sections.push('\nEklenen Proje Dosyaları:\n' + fileBlocks.join('\n\n'));
    }
  }

  if (attachedImages && attachedImages.length > 0) {
    sections.push(
      '\nEklenen Görseller / Referans Dosyalar:\n' +
        attachedImages.map((img) => `- ${img}`).join('\n')
    );
  }

  return sections.join('\n');
}

function extractMentionedAgentIds(prompt: string, availableIds: string[]): string[] {
  const found: string[] = [];
  const lower = prompt.toLowerCase();
  for (const id of availableIds) {
    const re = new RegExp(`(^|\\s)@${id}\\b`, 'i');
    if (re.test(lower)) found.push(id);
  }
  return found;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return results;
}

export async function resolveXCodeMcpCommand(socketPath: string): Promise<{
  command: string;
  args: string[];
  env?: Record<string, string>;
}> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const electronEnv = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;

  const bridgeCandidates = [
    ...(resourcesPath ? [path.join(resourcesPath, 'app.asar.unpacked', 'dist', 'main', 'mcp-bridge.cjs')] : []),
    path.resolve(here, '../../../apps/desktop/dist/main/mcp-bridge.cjs')
  ];
  for (const bridgeScript of bridgeCandidates) {
    try {
      await fs.access(bridgeScript);
      return {
        command: process.execPath,
        args: [bridgeScript, '--connect', socketPath],
        env: electronEnv
      };
    } catch {
      // try next candidate
    }
  }

  const cliCandidates = [
    path.resolve(here, '../../../apps/cli/dist/cli.js'),
    path.resolve(here, '../../cli/dist/cli.js'),
    ...(resourcesPath ? [path.join(resourcesPath, 'cli', 'dist', 'cli.js')] : [])
  ];
  const mcpArgs = ['mcp', '--connect', socketPath];
  for (const localCli of cliCandidates) {
    try {
      await fs.access(localCli);
      return {
        command: process.execPath,
        args: [localCli, ...mcpArgs],
        env: electronEnv
      };
    } catch {
      // try next candidate
    }
  }
  return { command: 'x-code', args: mcpArgs };
}

export class XCodeEngine extends EventEmitter {
  readonly store: XCodeStore;
  private agents: AgentRecord[] = [];
  private activeControllers = new Map<string, AbortController>();
  private mergeQueue: Promise<void> = Promise.resolve();
  private pendingPermissions = new Map<
    string,
    { request: PermissionRequest; resolve: (decision: PermissionDecision) => void }
  >();
  private unattendedCounts = new Map<string, number>();
  interactivePermissions = false;

  constructor(dbPath: string = path.join(getXCodeDataDir(), 'x-code.sqlite')) {
    super();
    this.store = new XCodeStore(dbPath);
  }

  private emitEvent(event: Omit<AgentStreamEvent, 'timestamp'>): void {
    const full: AgentStreamEvent = { ...event, timestamp: new Date().toISOString() };
    this.emit('event', full);
  }

  async init(): Promise<void> {
    await this.refreshAgents();
  }

  close(): void {
    for (const [, ctrl] of this.activeControllers) ctrl.abort();
    this.activeControllers.clear();
    this.store.close();
  }

  // --- Permissions ---
  listPermissionRequests(): PermissionRequest[] {
    return [...this.pendingPermissions.values()].map((p) => p.request);
  }

  respondToPermission(id: string, decision: PermissionDecision): boolean {
    const entry = this.pendingPermissions.get(id);
    if (!entry) return false;
    this.pendingPermissions.delete(id);
    entry.resolve(decision);
    this.emitEvent({
      type: 'permission_resolved',
      conversationId: entry.request.conversationId,
      taskId: entry.request.taskId,
      payload: { id, decision }
    });
    return true;
  }

  private askPermission(
    request: Omit<PermissionRequest, 'id' | 'createdAt'>,
    signal: AbortSignal
  ): Promise<PermissionDecision> {
    if (signal.aborted) return Promise.resolve('reject');
    const full: PermissionRequest = { ...request, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    return new Promise((resolve) => {
      this.pendingPermissions.set(full.id, { request: full, resolve });
      this.emitEvent({
        type: 'permission_request',
        conversationId: full.conversationId,
        taskId: full.taskId,
        agentId: full.agentId,
        payload: full
      });
    });
  }

  private rejectTaskPermissions(taskId: string): void {
    for (const { request } of this.pendingPermissions.values()) {
      if (request.taskId === taskId) this.respondToPermission(request.id, 'reject');
    }
  }

  // --- Agents ---
  async refreshAgents(forceRefreshModels = false): Promise<AgentRecord[]> {
    const prefs = this.store.getAllAgentPrefs();
    this.agents = await discoverAllAgents(prefs, forceRefreshModels);
    this.emitEvent({ type: 'agents_updated', payload: this.agents });
    return this.agents;
  }

  getAgents(): AgentRecord[] {
    return this.agents;
  }

  getAgent(id: string): AgentRecord | undefined {
    return this.agents.find((a) => a.id === id);
  }

  getEnabledWorkers(excludeId?: string): AgentRecord[] {
    return this.agents.filter(
      (a) =>
        a.enabled &&
        a.status === 'installed' &&
        a.role !== 'disabled' &&
        a.id !== excludeId
    );
  }

  async updateAgentConfig(agentId: string, patch: AgentUpdatePatch): Promise<AgentRecord[]> {
    this.store.saveAgentPrefs(agentId, patch);
    return this.refreshAgents();
  }

  async toggleAgent(agentId: string, enabled: boolean): Promise<AgentRecord[]> {
    const existing = this.getAgent(agentId);
    const nextRole = enabled
      ? existing?.role === 'disabled'
        ? 'chief_worker'
        : existing?.role ?? 'chief_worker'
      : 'disabled';
    this.store.saveAgentPrefs(agentId, { enabled, role: nextRole });
    return this.refreshAgents();
  }

  async installAgent(agentId: string, target: InstallTarget = 'cli'): Promise<{ ok: boolean; error?: string }> {
    const res = await installAgentToolchain(agentId, target, (line) => {
      this.emitEvent({ type: 'install_log', agentId, text: line });
    });
    await this.refreshAgents();
    return { ok: res.ok, error: res.error };
  }

  async updateAgent(agentId: string): Promise<{ ok: boolean; error?: string }> {
    const res = await updateAgentToolchain(agentId, (line) => {
      this.emitEvent({ type: 'install_log', agentId, text: line });
    });
    await this.refreshAgents();
    return { ok: res.ok, error: res.error };
  }

  async checkAllAgentUpdates(): Promise<AgentRecord[]> {
    this.agents = await checkAgentVersions(this.agents);
    this.emitEvent({ type: 'agents_updated', payload: this.agents });
    return this.agents;
  }

  // --- Projects & Conversations ---
  async addProject(dirPath: string): Promise<ProjectRecord> {
    const resolved = path.resolve(dirPath);
    const git = await inspectGitRepo(resolved);
    const now = new Date().toISOString();
    const record = this.store.upsertProject({
      id: crypto.randomUUID(),
      name: path.basename(resolved),
      path: resolved,
      isGitRepo: git.isGitRepo,
      gitBranch: git.gitBranch,
      createdAt: now,
      lastOpenedAt: now
    });
    return record;
  }

  listProjects(): ProjectRecord[] {
    return this.store.listProjects();
  }

  deleteProject(id: string): void {
    this.store.deleteProject(id);
  }

  async listProjectFiles(projectId: string): Promise<string[]> {
    const project = this.store.getProject(projectId);
    if (!project) return [];
    return walkProjectFiles(project.path, 600);
  }

  createConversation(opts: {
    projectId: string;
    title?: string;
    mode?: OrchestrationMode;
    chiefAgentId?: string;
    chiefModel?: string;
    isolationMode?: IsolationMode;
    approvalMode?: ApprovalMode;
  }): ConversationRecord {
    const settings = this.store.getSettings();
    const firstInstalled = this.agents.find((a) => a.enabled && a.status === 'installed');
    const now = new Date().toISOString();
    const conv: ConversationRecord = {
      id: crypto.randomUUID(),
      projectId: opts.projectId,
      title: opts.title ?? 'Yeni Konuşma',
      mode: opts.mode ?? 'conductor',
      chiefAgentId: opts.chiefAgentId ?? firstInstalled?.id ?? 'antigravity',
      chiefModel: opts.chiefModel ?? firstInstalled?.selectedModel ?? 'auto',
      isolationMode: opts.isolationMode ?? settings.defaultIsolation,
      approvalMode: opts.approvalMode ?? settings.defaultApproval,
      createdAt: now,
      updatedAt: now
    };
    this.store.saveConversation(conv);
    return conv;
  }

  listConversations(projectId?: string): ConversationRecord[] {
    return this.store.listConversations(projectId);
  }

  deleteConversation(id: string): void {
    this.store.deleteConversation(id);
  }

  listMessages(conversationId: string): MessageRecord[] {
    return this.store.listMessages(conversationId);
  }

  listTasks(filter?: { conversationId?: string; projectId?: string }): TaskRecord[] {
    return this.store.listTasks(filter);
  }

  getSettings(): AppSettings {
    return this.store.getSettings();
  }

  saveSettings(patch: Partial<AppSettings>): AppSettings {
    return this.store.saveSettings(patch);
  }

  // --- Automations ---
  listAutomations(projectId?: string): AutomationRecord[] {
    return this.store.listAutomations(projectId);
  }

  saveAutomation(auto: Omit<AutomationRecord, 'id' | 'createdAt'> & { id?: string }): AutomationRecord {
    const full: AutomationRecord = {
      ...auto,
      id: auto.id ?? crypto.randomUUID(),
      createdAt: new Date().toISOString()
    };
    this.store.saveAutomation(full);
    return full;
  }

  deleteAutomation(id: string): void {
    this.store.deleteAutomation(id);
  }

  // --- Shared Project Memory (Notes) ---
  listNotes(projectId: string): ProjectNote[] {
    return this.store.listNotes(projectId);
  }

  saveNote(projectId: string, key: string, content: string, authorAgentId = 'user'): ProjectNote {
    const note: ProjectNote = {
      id: crypto.randomUUID(),
      projectId,
      authorAgentId,
      key: key.trim(),
      content: content.trim(),
      createdAt: new Date().toISOString()
    };
    this.store.saveNote(note);
    return note;
  }

  deleteNote(id: string): void {
    this.store.deleteNote(id);
  }

  // --- Usage, Quotas & Rate-Limit History ---
  listRateLimitEvents(limit = 100, agentId?: string): RateLimitEvent[] {
    return this.store.listRateLimitEvents(limit, agentId);
  }

  clearRateLimitEvents(agentId?: string): void {
    this.store.clearRateLimitEvents(agentId);
  }

  clearAgentCooldown(agentId: string): void {
    this.store.setAgentCooldown(agentId, null);
  }

  async getUsageSnapshots(): Promise<AgentUsageSnapshot[]> {
    const installed = this.agents.filter((a) => a.status === 'installed');
    const allEvents = this.store.listRateLimitEvents(500);
    const taskCounts = this.store.countTasksByAgent();
    const cooldowns = this.store.getAgentCooldowns();
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;

    return Promise.all(
      installed.map((agent) => {
        const events = allEvents.filter((e) => e.agentId === agent.id);
        const recent = events.filter((e) => new Date(e.createdAt).getTime() >= dayAgo);
        const last = events[0];
        const xcodeTaskCount = taskCounts[agent.id] ?? 0;

        return probeAgentUsage(agent, {
          rateLimitCount: events.length,
          rateLimitLast24h: recent.length,
          lastRateLimitAt: last?.createdAt,
          lastRateLimitError: last?.errorText,
          cooldownUntil: cooldowns[agent.id],
          xcodeTaskCount
        });
      })
    );
  }

  // --- Prompt Execution (Conductor / Broadcast / Arena / Direct) ---
  async sendPrompt(
    req: SendPromptRequest,
    { unattended = false }: { unattended?: boolean } = {}
  ): Promise<{ userMessage: MessageRecord; tasks: TaskRecord[] }> {
    if (unattended) {
      this.unattendedCounts.set(req.conversationId, (this.unattendedCounts.get(req.conversationId) ?? 0) + 1);
    }
    try {
      return await this.executePrompt(req);
    } finally {
      if (unattended) {
        const remaining = (this.unattendedCounts.get(req.conversationId) ?? 1) - 1;
        if (remaining <= 0) this.unattendedCounts.delete(req.conversationId);
        else this.unattendedCounts.set(req.conversationId, remaining);
      }
    }
  }

  private async executePrompt(
    req: SendPromptRequest
  ): Promise<{ userMessage: MessageRecord; tasks: TaskRecord[] }> {
    const conv = this.store.getConversation(req.conversationId);
    if (!conv) throw new Error(`Konuşma bulunamadı: ${req.conversationId}`);
    const project = this.store.getProject(conv.projectId);
    if (!project) throw new Error(`Proje bulunamadı: ${conv.projectId}`);
    const maxParallel = this.store.getSettings().maxParallelWorkers;

    const updatedConv: ConversationRecord = {
      ...conv,
      title: conv.title === 'Yeni Konuşma' ? req.prompt.slice(0, 64) : conv.title,
      mode: req.mode,
      chiefAgentId: req.chiefAgentId,
      chiefModel: req.chiefModel ?? conv.chiefModel,
      isolationMode: req.isolationMode,
      approvalMode: req.approvalMode,
      updatedAt: new Date().toISOString()
    };
    this.store.saveConversation(updatedConv);

    const priorMessages = this.store.listMessages(conv.id);
    const historyBlock = buildConversationContext(priorMessages);

    const userMessage: MessageRecord = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      senderRole: 'user',
      content: req.prompt,
      metaJson:
        req.attachedFiles?.length || req.attachedImages?.length
          ? JSON.stringify({
              attachedFiles: req.attachedFiles ?? [],
              attachedImages: req.attachedImages ?? []
            })
          : undefined,
      createdAt: new Date().toISOString()
    };
    this.store.addMessage(userMessage);
    this.emitEvent({ type: 'message_added', conversationId: conv.id, payload: userMessage });

    const baseEnrichedPrompt = await buildEnrichedPrompt(
      project.path,
      req.prompt,
      req.attachedFiles,
      req.attachedImages
    );
    const sharedNotes = this.store.listNotes(project.id);
    const promptParts: string[] = [];
    if (historyBlock) {
      promptParts.push(`Önceki Konuşma Geçmişi (bağlam için):\n${historyBlock}`);
    }
    promptParts.push(baseEnrichedPrompt);
    if (sharedNotes.length > 0) {
      promptParts.push(
        `Paylaşımlı Proje Hafızası (Kurallar & Mimari Notlar):\n${sharedNotes
          .map((n) => `- [${n.key}]: ${n.content}`)
          .join('\n')}`
      );
    }
    const enrichedPrompt = promptParts.join('\n\n');

    const enabledPool = this.agents.filter(
      (a) => a.enabled && a.status === 'installed' && a.role !== 'disabled'
    );
    const mentionedIds = extractMentionedAgentIds(
      req.prompt,
      enabledPool.map((a) => a.id)
    );

    if (req.mode === 'direct') {
      const targetId = mentionedIds[0] ?? req.chiefAgentId;
      const targetAgent = this.getAgent(targetId);
      const task = await this.runSingleTask({
        conversationId: conv.id,
        project,
        agentId: targetId,
        model: targetId === req.chiefAgentId ? req.chiefModel : targetAgent?.selectedModel,
        effort: targetId === req.chiefAgentId ? req.chiefEffort : targetAgent?.selectedEffort,
        prompt: enrichedPrompt,
        attachedImages: req.attachedImages,
        kind: 'chief',
        isolationMode: req.isolationMode,
        approvalMode: req.approvalMode
      });
      return { userMessage, tasks: [task] };
    }

    if (req.mode === 'council') {
      const councilPool =
        mentionedIds.length > 0
          ? enabledPool.filter((a) => mentionedIds.includes(a.id))
          : enabledPool.filter(
              (a) =>
                !req.selectedWorkerIds ||
                req.selectedWorkerIds.length === 0 ||
                req.selectedWorkerIds.includes(a.id)
            );

      if (councilPool.length === 0) {
        this.appendSystemMessage(conv.id, 'Konsey modu için en az bir aktif AI ajanı gerekli.');
        return { userMessage, tasks: [] };
      }

      const batchId = crypto.randomUUID();
      this.appendSystemMessage(
        conv.id,
        `Konsey (Tartışma) başlatıldı: ${councilPool.map((a) => a.name).join(', ')} bağımsız analiz üretiyor, ardından Şef ortak karar sentezleyecek.`
      );

      const proposalPrompt = [
        'Sen çoklu AI Mimari Konseyinin bir üyesisin. Görevi salt-okunur olarak analiz et.',
        'Net, somut bir mimari öneri, potansiyel riskler ve adım adım uygulama planı sun.',
        '',
        enrichedPrompt
      ].join('\n');

      const proposals = await runWithConcurrency(councilPool, maxParallel, (member) =>
        this.runSingleTask({
          conversationId: conv.id,
          project,
          batchId,
          agentId: member.id,
          model: member.selectedModel,
          effort: member.selectedEffort,
          prompt: proposalPrompt,
          attachedImages: req.attachedImages,
          kind: 'reviewer',
          isolationMode: 'local',
          approvalMode: 'plan',
          readOnly: true
        })
      );

      const summaryInput = proposals
        .map(
          (p) =>
            `### ${p.agentName} (${p.model}) Önerisi:\n${(p.outputText || p.error || '(çıktı yok)').slice(0, 6000)}`
        )
        .join('\n\n---\n\n');

      const synthesisPrompt = [
        'Sen Konsey Orkestra Şefisin. Aşağıda farklı AI ajanlarının aynı problem için ürettiği bağımsız öneriler var.',
        '1) Ortak uzlaşılan noktaları özetle,',
        '2) Çelişen görüşleri kıyasla ve hangisinin daha doğru olduğunu gerekçelendir,',
        '3) Nihai en güçlü karar ve adım adım uygulama planını sun.',
        '',
        `Orijinal İstek:\n${req.prompt}`,
        '',
        summaryInput
      ].join('\n');

      const chiefSynthesis = await this.runSingleTask({
        conversationId: conv.id,
        project,
        batchId,
        agentId: req.chiefAgentId,
        model: req.chiefModel,
        effort: req.chiefEffort,
        prompt: synthesisPrompt,
        kind: 'chief',
        isolationMode: 'local',
        approvalMode: 'plan',
        readOnly: true
      });

      return { userMessage, tasks: [...proposals, chiefSynthesis] };
    }

    if (req.mode === 'pipeline') {
      const implementerId = mentionedIds[0] ?? req.chiefAgentId;
      const reviewer = enabledPool.find((a) => a.id !== implementerId);

      this.appendSystemMessage(
        conv.id,
        `Otomatik Zincir (Kodla → İncele → Düzelt) başladı: Kodlayıcı=${this.getAgent(implementerId)?.name ?? implementerId}${reviewer ? ` → İnceleyici=${reviewer.name}` : ''}`
      );

      const implTask = await this.runSingleTask({
        conversationId: conv.id,
        project,
        agentId: implementerId,
        model: implementerId === req.chiefAgentId ? req.chiefModel : undefined,
        effort: implementerId === req.chiefAgentId ? req.chiefEffort : undefined,
        prompt: enrichedPrompt,
        attachedImages: req.attachedImages,
        kind: 'worker',
        isolationMode: 'worktree',
        approvalMode: req.approvalMode
      });

      const allTasks: TaskRecord[] = [implTask];

      if (reviewer && implTask.diff && implTask.diff.trim()) {
        this.appendSystemMessage(
          conv.id,
          `${reviewer.name} üretilen değişikliği salt-okunur çapraz incelemeden geçiriyor...`
        );
        const reviewed = await this.reviewTask(implTask.id, reviewer.id);
        const reviewText = reviewed.peerReview ?? '';
        const needsRevision =
          /\b(critical|bug|hata|sorun|security|güvenlik|revise|düzelt|fix required|eksik)\b/i.test(
            reviewText
          ) && !/\b(lgtm|no issues|sorun yok|hata bulunmadı)\b/i.test(reviewText);

        if (needsRevision && implTask.worktreePath) {
          this.appendSystemMessage(
            conv.id,
            `İnceleme geri bildirimine göre ${implTask.agentName} aynı worktree üzerinde otomatik revizyon yapıyor...`
          );
          const revised = await this.reviseTask(implTask.id, reviewText.slice(0, 6000));
          allTasks.push(revised);
        }
      }

      return { userMessage, tasks: allTasks };
    }

    if (req.mode === 'arena' || req.mode === 'broadcast') {
      const activePool =
        mentionedIds.length > 0
          ? enabledPool.filter((a) => mentionedIds.includes(a.id))
          : enabledPool.filter(
              (a) =>
                !req.selectedWorkerIds ||
                req.selectedWorkerIds.length === 0 ||
                req.selectedWorkerIds.includes(a.id)
            );

      if (activePool.length === 0) {
        this.appendSystemMessage(
          conv.id,
          'Toplu görev için aktif ve kurulu en az bir AI ajanı etkinleştirilmelidir.'
        );
        return { userMessage, tasks: [] };
      }

      const batchId = crypto.randomUUID();
      if (req.mode === 'broadcast' && req.batchTasks && req.batchTasks.length > 0) {
        const tasks = await runWithConcurrency(req.batchTasks, maxParallel, (subPrompt, i) => {
          const worker = activePool[i % activePool.length];
          return this.runSingleTask({
            conversationId: conv.id,
            project,
            batchId,
            agentId: worker.id,
            model: worker.selectedModel,
            effort: worker.selectedEffort,
            prompt: subPrompt,
            kind: 'broadcast',
            isolationMode: 'worktree',
            approvalMode: req.approvalMode
          });
        });
        return { userMessage, tasks };
      }

      const tasks = await runWithConcurrency(activePool, maxParallel, (worker) =>
        this.runSingleTask({
          conversationId: conv.id,
          project,
          batchId,
          agentId: worker.id,
          model: worker.selectedModel,
          effort: worker.selectedEffort,
          prompt: enrichedPrompt,
          attachedImages: req.attachedImages,
          kind: req.mode === 'arena' ? 'arena' : 'broadcast',
          isolationMode: 'worktree',
          approvalMode: req.approvalMode
        })
      );
      return { userMessage, tasks };
    }

    // Conductor (Şef / Orkestra) Mode
    const workers = this.getEnabledWorkers(req.chiefAgentId).filter(
      (w) =>
        w.role !== 'reviewer' &&
        (mentionedIds.length > 0
          ? mentionedIds.includes(w.id)
          : !req.selectedWorkerIds ||
            req.selectedWorkerIds.length === 0 ||
            req.selectedWorkerIds.includes(w.id))
    );

    const workerSummary =
      workers.length > 0
        ? workers
            .map(
              (w) =>
                `- agentId: "${w.id}" (${w.name}, protokol: ${w.preferredProtocol.toUpperCase()}, model: ${w.selectedModel}, uzmanlıklar: [${w.specialties.join(', ') || 'Genel'}], rol: ${w.role})`
            )
            .join('\n')
        : '(Şu an başka aktif yardımcı ajan yok — görevi doğrudan kendin tamamla.)';

    const chiefPrompt = [
      'Sen X-code Orkestra Şefi (Conductor) olarak görev yapıyorsun.',
      'Yalnızca bulunduğun çalışma dizininde (projenin izole kopyası) çalış; değişiklikler kullanıcı onayıyla ana projeye aktarılır.',
      'Aktif Yardımcı AI Ajanları ve Uzmanlık Alanları:',
      workerSummary,
      '',
      'Eğer işi yardımcı ajanların uzmanlıklarına göre bölmek istiyorsan, cevabında aşağıdaki JSON blok formatını kullanabilirsin (X-code bunları izole git worktree + bwrap sandbox içinde paralel çalıştırır):',
      '```xcode-delegate',
      '[{"agentId": "devin", "prompt": "Alt görev açıklaması"}]',
      '```',
      'Eğer görev tek seferde doğrudan yanıtlanabilecek veya çözülebilecek bir şeyse doğrudan yanıtla.',
      '',
      `Kullanıcı İsteği:\n${enrichedPrompt}`
    ].join('\n');

    const chiefTask = await this.runSingleTask({
      conversationId: conv.id,
      project,
      agentId: req.chiefAgentId,
      model: req.chiefModel,
      effort: req.chiefEffort,
      prompt: chiefPrompt,
      attachedImages: req.attachedImages,
      kind: 'chief',
      isolationMode: req.isolationMode,
      approvalMode: req.approvalMode,
      attachOrchestratorMcp: true
    });

    const delegations = parseDelegationDirectives(chiefTask.outputText);
    const delegatedTasks: TaskRecord[] = [];
    if (delegations.length > 0) {
      const batchId = crypto.randomUUID();
      const validDelegations = delegations.filter((d) => {
        const a = this.getAgent(d.agentId);
        return a && a.enabled && a.status === 'installed';
      });
      if (validDelegations.length > 0) {
        this.appendSystemMessage(
          conv.id,
          `Orkestra Şefi ${validDelegations.length} alt görevi uzman işçi ajanlara paralel dağıttı.`
        );
        const results = await runWithConcurrency(validDelegations, maxParallel, (d) =>
          this.runSingleTask({
            conversationId: conv.id,
            project,
            batchId,
            agentId: d.agentId,
            model: d.model,
            prompt: d.prompt,
            kind: 'worker',
            isolationMode: 'worktree',
            approvalMode: req.approvalMode
          })
        );
        delegatedTasks.push(...results);
      }
    }

    return { userMessage, tasks: [chiefTask, ...delegatedTasks] };
  }

  async synthesizeArenaBatch(batchId: string, chiefAgentId: string): Promise<TaskRecord> {
    const batchTasks = this.store.listTasksByBatch(batchId);
    if (batchTasks.length === 0) throw new Error('Arena grubu bulunamadı.');

    const first = batchTasks[0];
    const project = this.store.getProject(first.projectId);
    if (!project) throw new Error('Proje bulunamadı.');

    const candidateSummary = batchTasks
      .map(
        (t) =>
          `## Aday: ${t.agentName} (${t.model}) — Durum: ${t.status}, Dosyalar: [${t.filesChanged.join(', ')}]\n` +
          `### Açıklama:\n${(t.outputText || '').slice(0, 3500)}\n` +
          (t.diff ? `### Diff:\n\`\`\`diff\n${t.diff.slice(0, 8000)}\n\`\`\`` : '')
      )
      .join('\n\n---\n\n');

    const synthPrompt = [
      'Sen Orkestra Şefisin. Aşağıda birden fazla AI ajanının Paralel Arena içinde aynı görev için ürettiği çözümler ve diff yamaları var.',
      'Tüm adayların en güçlü, en temiz ve en güvenli kısımlarını tek bir tutarlı hibrit çözümde birleştir ve doğrudan çalışma dizinine uygula.',
      '',
      `Orijinal Görev:\n${first.prompt}`,
      '',
      candidateSummary
    ].join('\n');

    this.appendSystemMessage(
      first.conversationId,
      `Orkestra Şefi (${this.getAgent(chiefAgentId)?.name ?? chiefAgentId}) ${batchTasks.length} Arena sonucundan hibrit en iyi çözümü sentezliyor...`
    );

    return this.runSingleTask({
      conversationId: first.conversationId,
      project,
      agentId: chiefAgentId,
      prompt: synthPrompt,
      kind: 'chief',
      isolationMode: 'worktree',
      approvalMode: 'safe'
    });
  }

  private appendSystemMessage(conversationId: string, content: string): MessageRecord {
    const msg: MessageRecord = {
      id: crypto.randomUUID(),
      conversationId,
      senderRole: 'system',
      content,
      createdAt: new Date().toISOString()
    };
    this.store.addMessage(msg);
    this.emitEvent({ type: 'message_added', conversationId, payload: msg });
    return msg;
  }

  async runSingleTask(opts: {
    conversationId: string;
    project: ProjectRecord;
    batchId?: string;
    agentId: string;
    model?: string;
    effort?: AgentRecord['selectedEffort'];
    prompt: string;
    attachedImages?: string[];
    kind: TaskRecord['kind'];
    isolationMode: IsolationMode;
    approvalMode: ApprovalMode;
    existingWorktreePath?: string;
    existingBranchName?: string;
    readOnly?: boolean;
    attachOrchestratorMcp?: boolean;
  }): Promise<TaskRecord> {
    const agent = this.getAgent(opts.agentId);
    if (!agent || !agent.enabled || agent.status !== 'installed') {
      throw new Error(`Ajan kullanılamıyor veya devre dışı: ${opts.agentId}`);
    }

    const settings = this.store.getSettings();
    const taskId = crypto.randomUUID();
    const now = new Date().toISOString();

    let worktreePath = opts.existingWorktreePath ?? opts.project.path;
    let branchName = opts.existingBranchName;

    if (!opts.existingWorktreePath && opts.isolationMode === 'worktree' && !opts.readOnly) {
      const wt = await createTaskWorktree(opts.project.path, taskId);
      worktreePath = wt.worktreePath;
      branchName = wt.branchName;
    }

    const task: TaskRecord = {
      id: taskId,
      conversationId: opts.conversationId,
      projectId: opts.project.id,
      batchId: opts.batchId,
      agentId: agent.id,
      agentName: agent.name,
      model: opts.model ?? agent.selectedModel,
      protocol: agent.preferredProtocol,
      kind: opts.kind,
      prompt: opts.prompt,
      status: 'running',
      worktreePath,
      branchName,
      filesChanged: [],
      riskLevel: 'low',
      riskReasons: [],
      outputText: '',
      startedAt: now,
      createdAt: now
    };

    this.store.saveTask(task);
    this.emitEvent({ type: 'task_updated', conversationId: opts.conversationId, taskId, payload: task });

    const controller = new AbortController();
    this.activeControllers.set(taskId, controller);
    controller.signal.addEventListener('abort', () => this.rejectTaskPermissions(taskId), { once: true });

    const wantsSandbox = settings.enableSandbox;
    const useBwrap = wantsSandbox && (await isBwrapAvailable());
    if (wantsSandbox && !useBwrap) {
      this.emitEvent({
        type: 'status',
        conversationId: opts.conversationId,
        taskId,
        agentId: agent.id,
        text: 'Uyarı: bwrap kullanılamıyor, görev sandbox olmadan çalışıyor.'
      });
    }
    const sensitiveFiles = settings.enableSandbox
      ? [
          ...new Set(
            (await Promise.all([...new Set([worktreePath, opts.project.path])].map(findSensitiveFiles))).flat()
          )
        ]
      : [];
    const wrapSpawnFor = (agentId: string): ProtocolExecutionRequest['wrapSpawn'] =>
      useBwrap
        ? (command, args) =>
            buildBwrapSpawn({
              workdir: worktreePath,
              readOnly: opts.readOnly,
              sensitiveFiles,
              agentId,
              command,
              args
            })
        : undefined;

    let mcpServers: ProtocolExecutionRequest['mcpServers'];
    let mcpConfigPath: string | undefined;
    let mcpHost: McpBridgeHost | undefined;
    let result: Awaited<ReturnType<typeof executeWithProtocolNegotiation>>;

    try {
      if (opts.attachOrchestratorMcp) {
        // Outside /tmp, which the sandbox replaces with an empty tmpfs
        const runDir = path.join(getXCodeDataDir(), 'run');
        mcpHost = await hostMcpBridge(
          this.createMcpBridge(opts.project.id, opts.conversationId, {
            allowMerge: opts.approvalMode === 'turbo',
            approvalMode: opts.approvalMode
          }),
          path.join(runDir, `${taskId.slice(0, 13)}.sock`)
        );
        const mcpCmd = await resolveXCodeMcpCommand(mcpHost.socketPath);
        mcpServers = [
          {
            name: 'x-code-orchestrator',
            ...mcpCmd
          }
        ];
        mcpConfigPath = path.join(runDir, `mcp-${taskId}.json`);
        await fs.writeFile(
          mcpConfigPath,
          JSON.stringify(
            {
              mcpServers: {
                'x-code-orchestrator': mcpCmd
              }
            },
            null,
            2
          ),
          'utf8'
        );
      }

      const approvalMode = opts.readOnly ? 'plan' : opts.approvalMode;
      let allowWholeTask = false;
      const onPermission = async (request: AcpPermissionRequest): Promise<boolean> => {
        const policy = await decidePermission(request, {
          approvalMode,
          workdir: worktreePath,
          isolated: worktreePath !== opts.project.path,
          sandboxed: useBwrap,
          interactive: this.interactivePermissions && !this.unattendedCounts.has(opts.conversationId),
          orchestratorAttached: Boolean(opts.attachOrchestratorMcp),
          deniedPaths: sensitiveFiles
        });
        if (policy !== 'ask') {
          if (policy === 'reject') {
            this.emitEvent({
              type: 'status',
              conversationId: opts.conversationId,
              taskId,
              agentId: task.agentId,
              text: `İzin otomatik reddedildi: ${request.title}`
            });
          }
          return policy === 'allow';
        }
        if (allowWholeTask) return true;
        const decision = await this.askPermission(
          {
            ...request,
            taskId,
            conversationId: opts.conversationId,
            agentId: task.agentId,
            agentName: task.agentName,
            sandboxed: useBwrap
          },
          controller.signal
        );
        if (decision === 'allow_task') {
          allowWholeTask = true;
          for (const { request: other } of this.pendingPermissions.values()) {
            if (other.taskId === taskId) this.respondToPermission(other.id, 'allow_once');
          }
        }
        return decision !== 'reject';
      };

      const execReq: ProtocolExecutionRequest = {
        agent,
        prompt: opts.prompt,
        attachedImages: opts.attachedImages,
        cwd: worktreePath,
        model: task.model,
        effort: opts.effort ?? agent.selectedEffort,
        approvalMode,
        onPermission,
        mcpServers,
        mcpConfigPath,
        idleTimeoutMs: settings.idleTimeoutSec * 1000,
        signal: controller.signal,
        wrapSpawn: wrapSpawnFor(agent.id),
        deniedPaths: sensitiveFiles,
        onChunk: (chunk) => {
          task.outputText += chunk;
          this.emitEvent({
            type: 'chunk',
            conversationId: opts.conversationId,
            taskId,
            agentId: agent.id,
            protocol: task.protocol,
            text: chunk
          });
        },
        onToolCall: (toolName, detail) => {
          this.emitEvent({
            type: 'tool_call',
            conversationId: opts.conversationId,
            taskId,
            agentId: agent.id,
            toolName,
            text: detail
          });
        },
        onStatus: (statusText) => {
          this.emitEvent({
            type: 'status',
            conversationId: opts.conversationId,
            taskId,
            agentId: agent.id,
            text: statusText
          });
        }
      };

      result = await executeWithProtocolNegotiation(execReq);
      this.rejectTaskPermissions(taskId);

      // Rate-limit automatic fallback + persistent event logging
      if (result.rateLimited && !controller.signal.aborted) {
        const cooldownUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        this.store.setAgentCooldown(agent.id, cooldownUntil);

        const cooldowns = this.store.getAgentCooldowns();
        const orderIndex = (id: string) => {
          const idx = settings.fallbackOrder.indexOf(id);
          return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
        };
        const candidates = this.getEnabledWorkers(agent.id)
          .filter((a) => a.role !== 'reviewer')
          .sort((a, b) => orderIndex(a.id) - orderIndex(b.id));
        const fallback = candidates.find((a) => !cooldowns[a.id]) ?? candidates[0];

        const rateEvent: RateLimitEvent = {
          id: crypto.randomUUID(),
          agentId: agent.id,
          agentName: agent.name,
          model: task.model,
          protocol: result.protocol,
          taskId,
          errorText: (result.error ?? result.stderr ?? 'Rate limit / 429').slice(0, 600),
          fallbackAgentId: fallback?.id,
          fallbackAgentName: fallback?.name,
          createdAt: new Date().toISOString()
        };
        this.store.addRateLimitEvent(rateEvent);
        this.emitEvent({
          type: 'rate_limit',
          conversationId: opts.conversationId,
          taskId,
          agentId: agent.id,
          payload: rateEvent,
          text: `${agent.name} (${task.model}) kota/429 sınırına takıldı.`
        });

        if (fallback) {
          this.emitEvent({
            type: 'status',
            conversationId: opts.conversationId,
            taskId,
            agentId: fallback.id,
            text: `${agent.name} kota sınırına ulaştı (429) — yedek ajan ${fallback.name} devreye alınıyor...`
          });
          task.agentId = fallback.id;
          task.agentName = fallback.name;
          task.model = fallback.selectedModel;
          result = await executeWithProtocolNegotiation({
            ...execReq,
            agent: fallback,
            model: fallback.selectedModel,
            effort: fallback.selectedEffort,
            wrapSpawn: wrapSpawnFor(fallback.id)
          });
        }
      }
    } finally {
      this.rejectTaskPermissions(taskId);
      this.activeControllers.delete(taskId);
      mcpHost?.close();
      if (mcpConfigPath) {
        await fs.rm(mcpConfigPath, { force: true }).catch(() => undefined);
      }
    }

    task.protocol = result.protocol;
    task.model = result.model ?? task.model;
    task.outputText = result.text || task.outputText;
    task.finishedAt = new Date().toISOString();

    if (controller.signal.aborted) {
      task.status = 'cancelled';
      task.error = 'Kullanıcı tarafından iptal edildi.';
      if (!opts.existingWorktreePath && worktreePath !== opts.project.path) {
        await cleanupWorktree(opts.project.path, worktreePath, branchName);
        task.worktreePath = undefined;
        task.branchName = undefined;
      }
    } else if (!result.ok) {
      task.status = 'failed';
      task.error = result.error ?? result.stderr;
    } else {
      if (!opts.readOnly && worktreePath !== opts.project.path) {
        const { diff, filesChanged } = await captureWorktreeDiff(worktreePath);
        task.diff = diff;
        task.filesChanged = filesChanged;
        const risk = assessPatchRisk(filesChanged, diff);
        task.riskLevel = risk.riskLevel;
        task.riskReasons = risk.riskReasons;

        if (diff.trim() && settings.verifyCommand.trim()) {
          task.status = 'verifying';
          this.store.saveTask(task);
          this.emitEvent({ type: 'task_updated', conversationId: opts.conversationId, taskId, payload: task });
          const verify = await runVerifyCommand(worktreePath, settings.verifyCommand);
          task.verifyPassed = verify.passed;
          task.verifyOutput = verify.output;
        }

        task.status = diff.trim() ? 'awaiting_approval' : 'completed';
      } else {
        task.status = 'completed';
      }
    }

    this.store.saveTask(task);
    this.emitEvent({ type: 'task_updated', conversationId: opts.conversationId, taskId, payload: task });

    const replyMsg: MessageRecord = {
      id: crypto.randomUUID(),
      conversationId: opts.conversationId,
      senderRole: opts.kind === 'chief' ? 'chief' : 'worker',
      agentId: task.agentId,
      agentName: task.agentName,
      protocol: task.protocol,
      content: task.outputText || task.error || '(Çıktı yok)',
      metaJson: JSON.stringify({
        taskId: task.id,
        kind: task.kind,
        batchId: task.batchId,
        status: task.status,
        filesChanged: task.filesChanged,
        riskLevel: task.riskLevel
      }),
      createdAt: new Date().toISOString()
    };
    this.store.addMessage(replyMsg);
    this.emitEvent({ type: 'message_added', conversationId: opts.conversationId, payload: replyMsg });

    return task;
  }

  async cancelTask(taskId: string): Promise<TaskRecord | undefined> {
    const ctrl = this.activeControllers.get(taskId);
    if (ctrl) ctrl.abort();
    const task = this.store.getTask(taskId);
    if (!task) return undefined;
    // Active tasks clean up their worktree once their process group exits in runSingleTask
    if (!ctrl) {
      const project = this.store.getProject(task.projectId);
      if (project && task.worktreePath && task.worktreePath !== project.path) {
        await cleanupWorktree(project.path, task.worktreePath, task.branchName);
        task.worktreePath = undefined;
        task.branchName = undefined;
      }
    }
    task.status = 'cancelled';
    task.finishedAt = new Date().toISOString();
    this.store.saveTask(task);
    this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
    return task;
  }

  async approveAndMergeTask(taskId: string): Promise<{ ok: boolean; task?: TaskRecord; error?: string }> {
    const run = this.mergeQueue.then(async (): Promise<{ ok: boolean; task?: TaskRecord; error?: string }> => {
      const task = this.store.getTask(taskId);
      if (!task) {
        return { ok: false, error: 'Görev bulunamadı.' };
      }
      const project = this.store.getProject(task.projectId);
      if (!project) {
        return { ok: false, error: 'Proje bulunamadı.' };
      }

      const settings = this.store.getSettings();
      const mergeRes = await mergeDiffWithRollback(project.path, task.diff ?? '', settings.verifyCommand);
      if (!mergeRes.ok) {
        task.error = mergeRes.error;
        task.verifyOutput = mergeRes.verifyOutput ?? task.verifyOutput;
        this.store.saveTask(task);
        this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
        return { ok: false, task, error: mergeRes.error };
      }

      task.status = 'merged';
      task.error = undefined;
      task.verifyPassed = true;
      task.verifyOutput = mergeRes.verifyOutput ?? task.verifyOutput;
      await cleanupWorktree(project.path, task.worktreePath, task.branchName);
      task.worktreePath = undefined;
      task.branchName = undefined;
      this.store.saveTask(task);
      this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
      return { ok: true, task };
    });

    this.mergeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async rejectTask(taskId: string): Promise<TaskRecord | undefined> {
    const task = this.store.getTask(taskId);
    if (!task) return undefined;
    const project = this.store.getProject(task.projectId);
    if (project && task.worktreePath && task.worktreePath !== project.path) {
      await cleanupWorktree(project.path, task.worktreePath, task.branchName);
      task.worktreePath = undefined;
      task.branchName = undefined;
    }
    task.status = 'rejected';
    this.store.saveTask(task);
    this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
    return task;
  }

  async reviewTask(taskId: string, reviewerAgentId: string): Promise<TaskRecord> {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error('Görev bulunamadı.');
    const project = this.store.getProject(task.projectId);
    if (!project) throw new Error('Proje bulunamadı.');

    let reviewWorkdir = project.path;
    if (task.worktreePath) {
      const exists = await fs.access(task.worktreePath).then(
        () => true,
        () => false
      );
      if (exists) reviewWorkdir = task.worktreePath;
    }

    const reviewPrompt = [
      'Aşağıdaki kod değişikliğini (unified diff) güvenlik, hata, performans ve mimari açısından salt-okunur olarak incele.',
      `Değişen dosyalar: ${task.filesChanged.join(', ') || '(yok)'}`,
      '',
      '```diff',
      (task.diff ?? '').slice(0, 24_000),
      '```'
    ].join('\n');

    const reviewTask = await this.runSingleTask({
      conversationId: task.conversationId,
      project,
      agentId: reviewerAgentId,
      prompt: reviewPrompt,
      kind: 'reviewer',
      isolationMode: 'local',
      approvalMode: 'plan',
      existingWorktreePath: reviewWorkdir,
      readOnly: true
    });

    task.peerReview = `[${reviewTask.agentName}]:\n${reviewTask.outputText}`;
    this.store.saveTask(task);
    this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
    return task;
  }

  async reviseTask(taskId: string, instructions: string): Promise<TaskRecord> {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error('Görev bulunamadı.');
    const project = this.store.getProject(task.projectId);
    if (!project) throw new Error('Proje bulunamadı.');
    if (!task.worktreePath) {
      throw new Error('Bu görevin izole worktree dizini artık mevcut değil (birleştirilmiş veya reddedilmiş olabilir).');
    }
    const exists = await fs.access(task.worktreePath).then(
      () => true,
      () => false
    );
    if (!exists) {
      throw new Error(`Worktree dizini bulunamadı: ${task.worktreePath}`);
    }

    return this.runSingleTask({
      conversationId: task.conversationId,
      project,
      batchId: task.batchId,
      agentId: task.agentId,
      model: task.model,
      prompt: `Önceki görevdeki değişiklikleri şu geri bildirime göre revize et:\n\n${instructions}`,
      kind: 'worker',
      isolationMode: 'worktree',
      approvalMode: 'safe',
      existingWorktreePath: task.worktreePath,
      existingBranchName: task.branchName
    });
  }

  detectFileOverlaps(projectId: string): Array<{ file: string; taskIds: string[] }> {
    const active = this.store
      .listTasks({ projectId })
      .filter((t) => t.status === 'running' || t.status === 'awaiting_approval');
    const map = new Map<string, string[]>();
    for (const t of active) {
      for (const f of t.filesChanged) {
        const arr = map.get(f) ?? [];
        arr.push(t.id);
        map.set(f, arr);
      }
    }
    return Array.from(map.entries())
      .filter(([, ids]) => ids.length > 1)
      .map(([file, taskIds]) => ({ file, taskIds }));
  }

  createMcpBridge(
    projectId: string,
    defaultConversationId: string,
    { allowMerge = true, approvalMode = 'safe' }: { allowMerge?: boolean; approvalMode?: ApprovalMode } = {}
  ): McpOrchestratorBridge {
    return {
      listWorkers: async () =>
        this.getEnabledWorkers().map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          protocol: a.preferredProtocol,
          availableProtocols: a.availableProtocols,
          model: a.selectedModel,
          version: a.version
        })),
      toggleWorker: async (agentId, enabled) => {
        await this.toggleAgent(agentId, enabled);
        return { agentId, enabled };
      },
      delegateTask: async ({ agentId, prompt, model, conversationId }) => {
        const project = this.store.getProject(projectId);
        if (!project) throw new Error(`Project not found: ${projectId}`);
        return this.runSingleTask({
          conversationId: conversationId ?? defaultConversationId,
          project,
          agentId,
          model,
          prompt,
          kind: 'worker',
          isolationMode: 'worktree',
          approvalMode
        });
      },
      broadcastTask: async ({ prompt, agentIds, conversationId }) => {
        const project = this.store.getProject(projectId);
        if (!project) throw new Error(`Project not found: ${projectId}`);
        const pool = this.getEnabledWorkers().filter(
          (w) => !agentIds || agentIds.length === 0 || agentIds.includes(w.id)
        );
        const batchId = crypto.randomUUID();
        const maxParallel = this.store.getSettings().maxParallelWorkers;
        return runWithConcurrency(pool, maxParallel, (w) =>
          this.runSingleTask({
            conversationId: conversationId ?? defaultConversationId,
            project,
            batchId,
            agentId: w.id,
            model: w.selectedModel,
            prompt,
            kind: 'broadcast',
            isolationMode: 'worktree',
            approvalMode
          })
        );
      },
      getTaskStatus: async (taskId) => this.store.getTask(taskId) ?? { error: 'Not found' },
      inspectTask: async (taskId) => {
        const t = this.store.getTask(taskId);
        if (!t) return { error: 'Not found' };
        return {
          id: t.id,
          agent: t.agentName,
          protocol: t.protocol,
          status: t.status,
          filesChanged: t.filesChanged,
          riskLevel: t.riskLevel,
          riskReasons: t.riskReasons,
          verifyPassed: t.verifyPassed,
          verifyOutput: t.verifyOutput,
          peerReview: t.peerReview,
          diff: t.diff
        };
      },
      reviewTask: async (taskId, reviewerAgentId) => this.reviewTask(taskId, reviewerAgentId),
      reviseTask: async (taskId, instructions) => this.reviseTask(taskId, instructions),
      mergeTask: async (taskId) =>
        allowMerge
          ? this.approveAndMergeTask(taskId)
          : { ok: false, error: 'Merge requires user approval in the X-code app. Leave the task awaiting approval.' },
      cancelTask: async (taskId) => this.cancelTask(taskId),
      saveNote: async (key, content, authorAgentId = 'chief') => {
        const note: ProjectNote = {
          id: crypto.randomUUID(),
          projectId,
          authorAgentId,
          key,
          content,
          createdAt: new Date().toISOString()
        };
        this.store.saveNote(note);
        return note;
      },
      listNotes: async () => this.store.listNotes(projectId)
    };
  }
}
