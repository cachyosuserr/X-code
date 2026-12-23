import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AgentUpdatePatch,
  AppSettings,
  AutomationRecord,
  ConversationRecord,
  MessageRecord,
  ProjectNote,
  ProjectRecord,
  RateLimitEvent,
  TaskRecord
} from '@x-code/shared';
import type { StoredAgentPrefs } from '@x-code/agents';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'obsidian',
  verifyCommand: '',
  autoCheckUpdates: true,
  enableSandbox: true,
  defaultIsolation: 'worktree',
  defaultApproval: 'safe',
  maxParallelWorkers: 4,
  idleTimeoutSec: 180,
  fallbackOrder: ['antigravity', 'devin', 'opencode', 'claude', 'freebuff', 'codex', 'gemini', 'aider']
};

export class XCodeStore {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        is_git_repo INTEGER NOT NULL DEFAULT 0,
        git_branch TEXT NOT NULL DEFAULT 'main',
        created_at TEXT NOT NULL,
        last_opened_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'conductor',
        chief_agent_id TEXT NOT NULL DEFAULT 'antigravity',
        chief_model TEXT NOT NULL DEFAULT 'auto',
        isolation_mode TEXT NOT NULL DEFAULT 'worktree',
        approval_mode TEXT NOT NULL DEFAULT 'safe',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        agent_id TEXT,
        agent_name TEXT,
        protocol TEXT,
        content TEXT NOT NULL,
        meta_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        batch_id TEXT,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        model TEXT NOT NULL,
        protocol TEXT NOT NULL,
        kind TEXT NOT NULL,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL,
        worktree_path TEXT,
        branch_name TEXT,
        diff TEXT,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        risk_level TEXT NOT NULL DEFAULT 'low',
        risk_reasons_json TEXT NOT NULL DEFAULT '[]',
        verify_passed INTEGER,
        verify_output TEXT,
        peer_review TEXT,
        output_text TEXT NOT NULL DEFAULT '',
        error TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_prefs (
        agent_id TEXT PRIMARY KEY,
        enabled INTEGER,
        role TEXT,
        preferred_protocol TEXT,
        selected_model TEXT,
        selected_effort TEXT,
        specialties_json TEXT,
        fallback_priority INTEGER
      );

      CREATE TABLE IF NOT EXISTS project_notes (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        author_agent_id TEXT NOT NULL,
        note_key TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS automations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_id TEXT NOT NULL,
        cron_expression TEXT NOT NULL,
        mode TEXT NOT NULL,
        chief_agent_id TEXT NOT NULL,
        worker_agent_ids_json TEXT NOT NULL DEFAULT '[]',
        prompt TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        last_status TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kv_settings (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rate_limit_events (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        model TEXT NOT NULL,
        protocol TEXT NOT NULL,
        task_id TEXT,
        error_text TEXT NOT NULL,
        fallback_agent_id TEXT,
        fallback_agent_name TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_cooldowns (
        agent_id TEXT PRIMARY KEY,
        cooldown_until TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_project ON conversations(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_tasks_conversation ON tasks(conversation_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tasks_batch ON tasks(batch_id);
      CREATE INDEX IF NOT EXISTS idx_notes_project ON project_notes(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_rate_limit_agent ON rate_limit_events(agent_id, created_at DESC);
    `);

    // Safe forward migrations for existing v2 SQLite databases
    try {
      this.db.exec('ALTER TABLE agent_prefs ADD COLUMN selected_effort TEXT;');
    } catch {
      // column already exists
    }
    try {
      this.db.exec('ALTER TABLE agent_prefs ADD COLUMN specialties_json TEXT;');
    } catch {
      // column already exists
    }
  }

  close(): void {
    this.db.close();
  }

  // --- Settings ---
  getSettings(): AppSettings {
    const row = this.db.prepare('SELECT v FROM kv_settings WHERE k = ?').get('app_settings') as
      | { v: string }
      | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    try {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(row.v) as Partial<AppSettings>) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(patch: Partial<AppSettings>): AppSettings {
    const merged = { ...this.getSettings(), ...patch };
    this.db
      .prepare('INSERT INTO kv_settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
      .run('app_settings', JSON.stringify(merged));
    return merged;
  }

  // --- Agent Prefs ---
  private mapAgentPrefsRow(r: Record<string, unknown>): StoredAgentPrefs {
    let specialties: string[] | undefined;
    if (typeof r.specialties_json === 'string' && r.specialties_json) {
      try {
        const parsed = JSON.parse(r.specialties_json);
        if (Array.isArray(parsed)) specialties = parsed.map(String);
      } catch {
        // ignore corrupted specialties json
      }
    }
    return {
      enabled: r.enabled === null || r.enabled === undefined ? undefined : Boolean(r.enabled),
      role: (r.role as StoredAgentPrefs['role']) ?? undefined,
      preferredProtocol: (r.preferred_protocol as StoredAgentPrefs['preferredProtocol']) ?? undefined,
      selectedModel: (r.selected_model as string | null) ?? undefined,
      selectedEffort: (r.selected_effort as StoredAgentPrefs['selectedEffort']) ?? undefined,
      specialties,
      fallbackPriority: typeof r.fallback_priority === 'number' ? r.fallback_priority : undefined
    };
  }

  getAllAgentPrefs(): Record<string, StoredAgentPrefs> {
    const rows = this.db.prepare('SELECT * FROM agent_prefs').all() as Array<Record<string, unknown>>;
    const out: Record<string, StoredAgentPrefs> = {};
    for (const r of rows) {
      out[String(r.agent_id)] = this.mapAgentPrefsRow(r);
    }
    return out;
  }

  getAgentPrefs(agentId: string): StoredAgentPrefs {
    const row = this.db.prepare('SELECT * FROM agent_prefs WHERE agent_id = ?').get(agentId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapAgentPrefsRow(row) : {};
  }

  saveAgentPrefs(agentId: string, patch: AgentUpdatePatch): void {
    const existing = this.getAgentPrefs(agentId);
    const next: StoredAgentPrefs = {
      enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
      role: patch.role !== undefined ? patch.role : existing.role,
      preferredProtocol:
        patch.preferredProtocol !== undefined ? patch.preferredProtocol : existing.preferredProtocol,
      selectedModel: patch.selectedModel !== undefined ? patch.selectedModel : existing.selectedModel,
      selectedEffort: patch.selectedEffort !== undefined ? patch.selectedEffort : existing.selectedEffort,
      specialties: patch.specialties !== undefined ? patch.specialties : existing.specialties,
      fallbackPriority:
        patch.fallbackPriority !== undefined ? patch.fallbackPriority : existing.fallbackPriority
    };
    this.db
      .prepare(
        `INSERT INTO agent_prefs (agent_id, enabled, role, preferred_protocol, selected_model, selected_effort, specialties_json, fallback_priority)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET
           enabled = excluded.enabled,
           role = excluded.role,
           preferred_protocol = excluded.preferred_protocol,
           selected_model = excluded.selected_model,
           selected_effort = excluded.selected_effort,
           specialties_json = excluded.specialties_json,
           fallback_priority = excluded.fallback_priority`
      )
      .run(
        agentId,
        next.enabled === undefined ? null : next.enabled ? 1 : 0,
        next.role ?? null,
        next.preferredProtocol ?? null,
        next.selectedModel ?? null,
        next.selectedEffort ?? null,
        next.specialties ? JSON.stringify(next.specialties) : null,
        next.fallbackPriority ?? null
      );
  }

  // --- Projects ---
  private mapProjectRow(r: Record<string, unknown>): ProjectRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      path: String(r.path),
      isGitRepo: Boolean(r.is_git_repo),
      gitBranch: String(r.git_branch),
      createdAt: String(r.created_at),
      lastOpenedAt: String(r.last_opened_at)
    };
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY last_opened_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProjectRow(r));
  }

  getProject(id: string): ProjectRecord | undefined {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapProjectRow(row) : undefined;
  }

  upsertProject(project: ProjectRecord): ProjectRecord {
    this.db
      .prepare(
        `INSERT INTO projects (id, name, path, is_git_repo, git_branch, created_at, last_opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           name = excluded.name,
           is_git_repo = excluded.is_git_repo,
           git_branch = excluded.git_branch,
           last_opened_at = excluded.last_opened_at`
      )
      .run(
        project.id,
        project.name,
        project.path,
        project.isGitRepo ? 1 : 0,
        project.gitBranch,
        project.createdAt,
        project.lastOpenedAt
      );
    const row = this.db.prepare('SELECT * FROM projects WHERE path = ?').get(project.path) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapProjectRow(row) : project;
  }

  deleteProject(id: string): void {
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE project_id = ?)')
        .run(id);
      this.db.prepare('DELETE FROM tasks WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM conversations WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM project_notes WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM automations WHERE project_id = ?').run(id);
      this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // --- Conversations ---
  private mapConversationRow(r: Record<string, unknown>): ConversationRecord {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      title: String(r.title),
      mode: String(r.mode) as ConversationRecord['mode'],
      chiefAgentId: String(r.chief_agent_id),
      chiefModel: String(r.chief_model),
      isolationMode: String(r.isolation_mode) as ConversationRecord['isolationMode'],
      approvalMode: String(r.approval_mode) as ConversationRecord['approvalMode'],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }

  listConversations(projectId?: string): ConversationRecord[] {
    const rows = (
      projectId
        ? this.db
            .prepare('SELECT * FROM conversations WHERE project_id = ? ORDER BY updated_at DESC')
            .all(projectId)
        : this.db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC').all()
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapConversationRow(r));
  }

  getConversation(id: string): ConversationRecord | undefined {
    const row = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapConversationRow(row) : undefined;
  }

  saveConversation(conv: ConversationRecord): void {
    this.db
      .prepare(
        `INSERT INTO conversations (id, project_id, title, mode, chief_agent_id, chief_model, isolation_mode, approval_mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           mode = excluded.mode,
           chief_agent_id = excluded.chief_agent_id,
           chief_model = excluded.chief_model,
           isolation_mode = excluded.isolation_mode,
           approval_mode = excluded.approval_mode,
           updated_at = excluded.updated_at`
      )
      .run(
        conv.id,
        conv.projectId,
        conv.title,
        conv.mode,
        conv.chiefAgentId,
        conv.chiefModel,
        conv.isolationMode,
        conv.approvalMode,
        conv.createdAt,
        conv.updatedAt
      );
  }

  deleteConversation(id: string): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM tasks WHERE conversation_id = ?').run(id);
      this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // --- Messages ---
  listMessages(conversationId: string): MessageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
      .all(conversationId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      conversationId: String(r.conversation_id),
      senderRole: String(r.sender_role) as MessageRecord['senderRole'],
      agentId: r.agent_id ? String(r.agent_id) : undefined,
      agentName: r.agent_name ? String(r.agent_name) : undefined,
      protocol: r.protocol ? (String(r.protocol) as MessageRecord['protocol']) : undefined,
      content: String(r.content),
      metaJson: r.meta_json ? String(r.meta_json) : undefined,
      createdAt: String(r.created_at)
    }));
  }

  addMessage(msg: MessageRecord): void {
    this.db
      .prepare(
        `INSERT INTO messages (id, conversation_id, sender_role, agent_id, agent_name, protocol, content, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        msg.id,
        msg.conversationId,
        msg.senderRole,
        msg.agentId ?? null,
        msg.agentName ?? null,
        msg.protocol ?? null,
        msg.content,
        msg.metaJson ?? null,
        msg.createdAt
      );
  }

  // --- Tasks ---
  private mapTaskRow(r: Record<string, unknown>): TaskRecord {
    return {
      id: String(r.id),
      conversationId: String(r.conversation_id),
      projectId: String(r.project_id),
      batchId: r.batch_id ? String(r.batch_id) : undefined,
      agentId: String(r.agent_id),
      agentName: String(r.agent_name),
      model: String(r.model),
      protocol: String(r.protocol) as TaskRecord['protocol'],
      kind: String(r.kind) as TaskRecord['kind'],
      prompt: String(r.prompt),
      status: String(r.status) as TaskRecord['status'],
      worktreePath: r.worktree_path ? String(r.worktree_path) : undefined,
      branchName: r.branch_name ? String(r.branch_name) : undefined,
      diff: r.diff ? String(r.diff) : undefined,
      filesChanged: JSON.parse(String(r.files_changed_json || '[]')) as string[],
      riskLevel: String(r.risk_level || 'low') as TaskRecord['riskLevel'],
      riskReasons: JSON.parse(String(r.risk_reasons_json || '[]')) as string[],
      verifyPassed: r.verify_passed === null || r.verify_passed === undefined ? undefined : Boolean(r.verify_passed),
      verifyOutput: r.verify_output ? String(r.verify_output) : undefined,
      peerReview: r.peer_review ? String(r.peer_review) : undefined,
      outputText: String(r.output_text || ''),
      error: r.error ? String(r.error) : undefined,
      startedAt: r.started_at ? String(r.started_at) : undefined,
      finishedAt: r.finished_at ? String(r.finished_at) : undefined,
      createdAt: String(r.created_at)
    };
  }

  listTasks(filter?: { conversationId?: string; projectId?: string }): TaskRecord[] {
    let rows: Array<Record<string, unknown>>;
    if (filter?.conversationId) {
      rows = this.db
        .prepare('SELECT * FROM tasks WHERE conversation_id = ? ORDER BY created_at DESC')
        .all(filter.conversationId) as Array<Record<string, unknown>>;
    } else if (filter?.projectId) {
      rows = this.db
        .prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY created_at DESC')
        .all(filter.projectId) as Array<Record<string, unknown>>;
    } else {
      rows = this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT 200').all() as Array<
        Record<string, unknown>
      >;
    }
    return rows.map((r) => this.mapTaskRow(r));
  }

  listTasksByBatch(batchId: string): TaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE batch_id = ? ORDER BY created_at ASC')
      .all(batchId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  countTasksByAgent(): Record<string, number> {
    const rows = this.db
      .prepare('SELECT agent_id, COUNT(*) AS cnt FROM tasks GROUP BY agent_id')
      .all() as Array<{ agent_id: string; cnt: number }>;
    const counts: Record<string, number> = {};
    for (const r of rows) counts[String(r.agent_id)] = Number(r.cnt);
    return counts;
  }

  getTask(id: string): TaskRecord | undefined {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapTaskRow(row) : undefined;
  }

  saveTask(task: TaskRecord): void {
    this.db
      .prepare(
        `INSERT INTO tasks (
          id, conversation_id, project_id, batch_id, agent_id, agent_name, model, protocol, kind, prompt,
          status, worktree_path, branch_name, diff, files_changed_json, risk_level, risk_reasons_json,
          verify_passed, verify_output, peer_review, output_text, error, started_at, finished_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          agent_id = excluded.agent_id,
          agent_name = excluded.agent_name,
          model = excluded.model,
          protocol = excluded.protocol,
          status = excluded.status,
          worktree_path = excluded.worktree_path,
          branch_name = excluded.branch_name,
          diff = excluded.diff,
          files_changed_json = excluded.files_changed_json,
          risk_level = excluded.risk_level,
          risk_reasons_json = excluded.risk_reasons_json,
          verify_passed = excluded.verify_passed,
          verify_output = excluded.verify_output,
          peer_review = excluded.peer_review,
          output_text = excluded.output_text,
          error = excluded.error,
          started_at = excluded.started_at,
          finished_at = excluded.finished_at`
      )
      .run(
        task.id,
        task.conversationId,
        task.projectId,
        task.batchId ?? null,
        task.agentId,
        task.agentName,
        task.model,
        task.protocol,
        task.kind,
        task.prompt,
        task.status,
        task.worktreePath ?? null,
        task.branchName ?? null,
        task.diff ?? null,
        JSON.stringify(task.filesChanged),
        task.riskLevel,
        JSON.stringify(task.riskReasons),
        task.verifyPassed === undefined ? null : task.verifyPassed ? 1 : 0,
        task.verifyOutput ?? null,
        task.peerReview ?? null,
        task.outputText,
        task.error ?? null,
        task.startedAt ?? null,
        task.finishedAt ?? null,
        task.createdAt
      );
  }

  // --- Notes ---
  listNotes(projectId: string): ProjectNote[] {
    const rows = this.db
      .prepare('SELECT * FROM project_notes WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      authorAgentId: String(r.author_agent_id),
      key: String(r.note_key),
      content: String(r.content),
      createdAt: String(r.created_at)
    }));
  }

  saveNote(note: ProjectNote): void {
    this.db
      .prepare(
        `INSERT INTO project_notes (id, project_id, author_agent_id, note_key, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(note.id, note.projectId, note.authorAgentId, note.key, note.content, note.createdAt);
  }

  deleteNote(id: string): void {
    this.db.prepare('DELETE FROM project_notes WHERE id = ?').run(id);
  }

  // --- Automations ---
  listAutomations(projectId?: string): AutomationRecord[] {
    const rows = (
      projectId
        ? this.db
            .prepare('SELECT * FROM automations WHERE project_id = ? ORDER BY created_at DESC')
            .all(projectId)
        : this.db.prepare('SELECT * FROM automations ORDER BY created_at DESC').all()
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      projectId: String(r.project_id),
      cronExpression: String(r.cron_expression),
      mode: String(r.mode) as AutomationRecord['mode'],
      chiefAgentId: String(r.chief_agent_id),
      workerAgentIds: JSON.parse(String(r.worker_agent_ids_json || '[]')) as string[],
      prompt: String(r.prompt),
      enabled: Boolean(r.enabled),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : undefined,
      lastStatus: r.last_status ? String(r.last_status) : undefined,
      createdAt: String(r.created_at)
    }));
  }

  saveAutomation(auto: AutomationRecord): void {
    this.db
      .prepare(
        `INSERT INTO automations (id, name, project_id, cron_expression, mode, chief_agent_id, worker_agent_ids_json, prompt, enabled, last_run_at, last_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           cron_expression = excluded.cron_expression,
           mode = excluded.mode,
           chief_agent_id = excluded.chief_agent_id,
           worker_agent_ids_json = excluded.worker_agent_ids_json,
           prompt = excluded.prompt,
           enabled = excluded.enabled,
           last_run_at = excluded.last_run_at,
           last_status = excluded.last_status`
      )
      .run(
        auto.id,
        auto.name,
        auto.projectId,
        auto.cronExpression,
        auto.mode,
        auto.chiefAgentId,
        JSON.stringify(auto.workerAgentIds),
        auto.prompt,
        auto.enabled ? 1 : 0,
        auto.lastRunAt ?? null,
        auto.lastStatus ?? null,
        auto.createdAt
      );
  }

  deleteAutomation(id: string): void {
    this.db.prepare('DELETE FROM automations WHERE id = ?').run(id);
  }

  // --- Rate-Limit Events & Cooldowns ---
  addRateLimitEvent(ev: RateLimitEvent): void {
    this.db
      .prepare(
        `INSERT INTO rate_limit_events (id, agent_id, agent_name, model, protocol, task_id, error_text, fallback_agent_id, fallback_agent_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ev.id,
        ev.agentId,
        ev.agentName,
        ev.model,
        ev.protocol,
        ev.taskId ?? null,
        ev.errorText.slice(0, 1000),
        ev.fallbackAgentId ?? null,
        ev.fallbackAgentName ?? null,
        ev.createdAt
      );
  }

  listRateLimitEvents(limit = 100, agentId?: string): RateLimitEvent[] {
    const rows = (
      agentId
        ? this.db
            .prepare('SELECT * FROM rate_limit_events WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?')
            .all(agentId, limit)
        : this.db
            .prepare('SELECT * FROM rate_limit_events ORDER BY created_at DESC LIMIT ?')
            .all(limit)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      agentId: String(r.agent_id),
      agentName: String(r.agent_name),
      model: String(r.model),
      protocol: String(r.protocol) as RateLimitEvent['protocol'],
      taskId: r.task_id ? String(r.task_id) : undefined,
      errorText: String(r.error_text),
      fallbackAgentId: r.fallback_agent_id ? String(r.fallback_agent_id) : undefined,
      fallbackAgentName: r.fallback_agent_name ? String(r.fallback_agent_name) : undefined,
      createdAt: String(r.created_at)
    }));
  }

  clearRateLimitEvents(agentId?: string): void {
    if (agentId) {
      this.db.prepare('DELETE FROM rate_limit_events WHERE agent_id = ?').run(agentId);
    } else {
      this.db.prepare('DELETE FROM rate_limit_events').run();
    }
  }

  setAgentCooldown(agentId: string, cooldownUntil: string | null): void {
    if (!cooldownUntil) {
      this.db.prepare('DELETE FROM agent_cooldowns WHERE agent_id = ?').run(agentId);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO agent_cooldowns (agent_id, cooldown_until) VALUES (?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET cooldown_until = excluded.cooldown_until`
      )
      .run(agentId, cooldownUntil);
  }

  getAgentCooldowns(): Record<string, string> {
    const rows = this.db.prepare('SELECT agent_id, cooldown_until FROM agent_cooldowns').all() as Array<{
      agent_id: string;
      cooldown_until: string;
    }>;
    const now = Date.now();
    const out: Record<string, string> = {};
    for (const r of rows) {
      if (new Date(r.cooldown_until).getTime() > now) {
        out[r.agent_id] = r.cooldown_until;
      }
    }
    return out;
  }
}
