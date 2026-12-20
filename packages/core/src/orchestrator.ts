import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import {
  checkAgentVersions,
  discoverAllAgents,
  getXCodeDataDir,
  installAgentToolchain,
  updateAgentToolchain,
  type InstallTarget
} from '@x-code/agents';
import {
  executeWithProtocolNegotiation,
  type McpOrchestratorBridge,
  type ProtocolExecutionRequest
} from '@x-code/protocols';
import type {
  AgentRecord,
  AgentStreamEvent,
  AgentUpdatePatch,
  AppSettings,
  ApprovalMode,
  AutomationRecord,
  ConversationRecord,
  IsolationMode,
  MessageRecord,
  OrchestrationMode,
  ProjectNote,
  ProjectRecord,
  SendPromptRequest,
  TaskRecord
} from '@x-code/shared';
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

export class XCodeEngine extends EventEmitter {
  readonly store: XCodeStore;
  private agents: AgentRecord[] = [];
  private activeControllers = new Map<string, AbortController>();
  private mergeQueue: Promise<void> = Promise.resolve();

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

  // --- Prompt Execution (Conductor / Broadcast / Arena / Direct) ---
  async sendPrompt(req: SendPromptRequest): Promise<{ userMessage: MessageRecord; tasks: TaskRecord[] }> {
    const conv = this.store.getConversation(req.conversationId);
    if (!conv) throw new Error(`Konuşma bulunamadı: ${req.conversationId}`);
    const project = this.store.getProject(conv.projectId);
    if (!project) throw new Error(`Proje bulunamadı: ${conv.projectId}`);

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

    const userMessage: MessageRecord = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      senderRole: 'user',
      content: req.prompt,
      createdAt: new Date().toISOString()
    };
    this.store.addMessage(userMessage);
    this.emitEvent({ type: 'message_added', conversationId: conv.id, payload: userMessage });

    if (req.mode === 'direct') {
      const task = await this.runSingleTask({
        conversationId: conv.id,
        project,
        agentId: req.chiefAgentId,
        model: req.chiefModel,
        effort: req.chiefEffort,
        prompt: req.prompt,
        kind: 'chief',
        isolationMode: req.isolationMode,
        approvalMode: req.approvalMode
      });
      return { userMessage, tasks: [task] };
    }

    if (req.mode === 'arena' || req.mode === 'broadcast') {
      const activePool = this.agents.filter(
        (a) =>
          a.enabled &&
          a.status === 'installed' &&
          a.role !== 'disabled' &&
          (!req.selectedWorkerIds || req.selectedWorkerIds.length === 0 || req.selectedWorkerIds.includes(a.id))
      );

      if (activePool.length === 0) {
        const sysMsg = this.appendSystemMessage(
          conv.id,
          'Toplu görev için aktif ve kurulu en az bir AI ajanı etkinleştirilmelidir.'
        );
        void sysMsg;
        return { userMessage, tasks: [] };
      }

      const batchId = crypto.randomUUID();
      if (req.mode === 'broadcast' && req.batchTasks && req.batchTasks.length > 0) {
        // Fan-out task list across active workers
        const promises = req.batchTasks.map((subPrompt, i) => {
          const worker = activePool[i % activePool.length];
          return this.runSingleTask({
            conversationId: conv.id,
            project,
            batchId,
            agentId: worker.id,
            model: worker.selectedModel,
            prompt: subPrompt,
            kind: 'broadcast',
            isolationMode: 'worktree',
            approvalMode: req.approvalMode
          });
        });
        const tasks = await Promise.all(promises);
        return { userMessage, tasks };
      }

      // Arena / Broadcast same prompt to all selected active agents in parallel isolated worktrees
      const promises = activePool.map((worker) =>
        this.runSingleTask({
          conversationId: conv.id,
          project,
          batchId,
          agentId: worker.id,
          model: worker.selectedModel,
          prompt: req.prompt,
          kind: req.mode === 'arena' ? 'arena' : 'broadcast',
          isolationMode: 'worktree',
          approvalMode: req.approvalMode
        })
      );
      const tasks = await Promise.all(promises);
      return { userMessage, tasks };
    }

    // Conductor (Şef / Orkestra) Mode
    const workers = this.getEnabledWorkers(req.chiefAgentId).filter(
      (w) =>
        w.role !== 'reviewer' &&
        (!req.selectedWorkerIds || req.selectedWorkerIds.length === 0 || req.selectedWorkerIds.includes(w.id))
    );

    const workerSummary =
      workers.length > 0
        ? workers
            .map(
              (w) =>
                `- agentId: "${w.id}" (${w.name}, protokol: ${w.preferredProtocol.toUpperCase()}, model: ${w.selectedModel}, rol: ${w.role})`
            )
            .join('\n')
        : '(Şu an başka aktif yardımcı ajan yok — görevi doğrudan kendin tamamla.)';

    const notes = this.store.listNotes(project.id);
    const notesBlock =
      notes.length > 0
        ? `\nProje Notları:\n${notes.map((n) => `- [${n.key}]: ${n.content}`).join('\n')}\n`
        : '';

    const chiefPrompt = [
      'Sen X-code Orkestra Şefi (Conductor) olarak görev yapıyorsun.',
      `Çalışma Dizini: ${project.path}`,
      'Aktif Yardımcı AI Ajanları:',
      workerSummary,
      notesBlock,
      'Eğer işi yardımcı ajanlara bölmek istiyorsan, cevabında aşağıdaki JSON blok formatını kullanabilirsin (X-code bunları izole git worktree + bwrap sandbox içinde paralel çalıştırır):',
      '```xcode-delegate',
      '[{"agentId": "devin", "prompt": "Alt görev açıklaması"}]',
      '```',
      'Eğer görev tek seferde doğrudan yanıtlanabilecek veya çözülebilecek bir şeyse doğrudan yanıtla.',
      '',
      `Kullanıcı İsteği:\n${req.prompt}`
    ].join('\n');

    const chiefTask = await this.runSingleTask({
      conversationId: conv.id,
      project,
      agentId: req.chiefAgentId,
      model: req.chiefModel,
      effort: req.chiefEffort,
      prompt: chiefPrompt,
      kind: 'chief',
      isolationMode: req.isolationMode,
      approvalMode: req.approvalMode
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
          `Orkestra Şefi ${validDelegations.length} alt görevi paralel işçi ajanlara dağıttı.`
        );
        const results = await Promise.all(
          validDelegations.map((d) =>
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
          )
        );
        delegatedTasks.push(...results);
      }
    }

    return { userMessage, tasks: [chiefTask, ...delegatedTasks] };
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
    kind: TaskRecord['kind'];
    isolationMode: IsolationMode;
    approvalMode: ApprovalMode;
    existingWorktreePath?: string;
    existingBranchName?: string;
    readOnly?: boolean;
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

    const useBwrap = settings.enableSandbox && (await isBwrapAvailable());
    const sensitiveFiles = useBwrap ? await findSensitiveFiles(worktreePath) : [];

    const execReq: ProtocolExecutionRequest = {
      agent,
      prompt: opts.prompt,
      cwd: worktreePath,
      model: task.model,
      effort: opts.effort ?? agent.selectedEffort,
      approvalMode: opts.readOnly ? 'plan' : opts.approvalMode,
      idleTimeoutMs: settings.idleTimeoutSec * 1000,
      signal: controller.signal,
      wrapSpawn: useBwrap
        ? (command, args) =>
            buildBwrapSpawn({
              workdir: worktreePath,
              readOnly: opts.readOnly,
              sensitiveFiles,
              command,
              args
            })
        : undefined,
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

    let result = await executeWithProtocolNegotiation(execReq);
    this.activeControllers.delete(taskId);

    // Rate-limit automatic fallback
    if (result.rateLimited && !controller.signal.aborted) {
      const fallback = this.getEnabledWorkers(agent.id).find((a) => a.role !== 'reviewer');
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
          model: fallback.selectedModel
        });
      }
    }

    task.protocol = result.protocol;
    task.outputText = result.text || task.outputText;
    task.finishedAt = new Date().toISOString();

    if (controller.signal.aborted) {
      task.status = 'cancelled';
      task.error = 'Kullanıcı tarafından iptal edildi.';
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
    const project = this.store.getProject(task.projectId);
    if (project && task.worktreePath) {
      await cleanupWorktree(project.path, task.worktreePath, task.branchName);
    }
    task.status = 'cancelled';
    task.finishedAt = new Date().toISOString();
    this.store.saveTask(task);
    this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
    return task;
  }

  async approveAndMergeTask(taskId: string): Promise<{ ok: boolean; task?: TaskRecord; error?: string }> {
    let result: { ok: boolean; task?: TaskRecord; error?: string } = { ok: false };
    this.mergeQueue = this.mergeQueue.then(async () => {
      const task = this.store.getTask(taskId);
      if (!task) {
        result = { ok: false, error: 'Görev bulunamadı.' };
        return;
      }
      const project = this.store.getProject(task.projectId);
      if (!project) {
        result = { ok: false, error: 'Proje bulunamadı.' };
        return;
      }

      const settings = this.store.getSettings();
      const mergeRes = await mergeDiffWithRollback(project.path, task.diff ?? '', settings.verifyCommand);
      if (!mergeRes.ok) {
        task.error = mergeRes.error;
        task.verifyOutput = mergeRes.verifyOutput ?? task.verifyOutput;
        this.store.saveTask(task);
        this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
        result = { ok: false, task, error: mergeRes.error };
        return;
      }

      task.status = 'merged';
      task.verifyPassed = true;
      task.verifyOutput = mergeRes.verifyOutput ?? task.verifyOutput;
      await cleanupWorktree(project.path, task.worktreePath, task.branchName);
      this.store.saveTask(task);
      this.emitEvent({ type: 'task_updated', conversationId: task.conversationId, taskId, payload: task });
      result = { ok: true, task };
    });

    await this.mergeQueue;
    return result;
  }

  async rejectTask(taskId: string): Promise<TaskRecord | undefined> {
    const task = this.store.getTask(taskId);
    if (!task) return undefined;
    const project = this.store.getProject(task.projectId);
    if (project && task.worktreePath) {
      await cleanupWorktree(project.path, task.worktreePath, task.branchName);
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
      existingWorktreePath: task.worktreePath ?? project.path,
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

  createMcpBridge(projectId: string, defaultConversationId: string): McpOrchestratorBridge {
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
          approvalMode: 'safe'
        });
      },
      broadcastTask: async ({ prompt, agentIds, conversationId }) => {
        const project = this.store.getProject(projectId);
        if (!project) throw new Error(`Project not found: ${projectId}`);
        const pool = this.getEnabledWorkers().filter(
          (w) => !agentIds || agentIds.length === 0 || agentIds.includes(w.id)
        );
        const batchId = crypto.randomUUID();
        return Promise.all(
          pool.map((w) =>
            this.runSingleTask({
              conversationId: conversationId ?? defaultConversationId,
              project,
              batchId,
              agentId: w.id,
              model: w.selectedModel,
              prompt,
              kind: 'broadcast',
              isolationMode: 'worktree',
              approvalMode: 'safe'
            })
          )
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
      mergeTask: async (taskId) => this.approveAndMergeTask(taskId),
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
