export const APP_VERSION = '2.3.0';

export type ProtocolType = 'acp' | 'cli' | 'mcp';

export type ReasoningEffort = 'default' | 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AgentModelOption {
  id: string;
  label: string;
  group?: string;
  badge?: string;
  efforts?: ReasoningEffort[];
  description?: string;
}

export type AgentRole = 'chief_worker' | 'worker' | 'reviewer' | 'disabled';

export type OrchestrationMode =
  | 'conductor'
  | 'council'
  | 'pipeline'
  | 'broadcast'
  | 'arena'
  | 'direct';

export const SPECIALTY_PRESETS = [
  'Mimari',
  'Frontend / UI',
  'Backend / API',
  'Test & QA',
  'Güvenlik',
  'Refactor',
  'Hata Ayıklama',
  'DevOps / CI'
] as const;

export type IsolationMode = 'worktree' | 'local';

export type ApprovalMode = 'safe' | 'turbo' | 'plan';

export type AgentInstallStatus =
  | 'installed'
  | 'gui_only'
  | 'not_installed'
  | 'installing'
  | 'updating'
  | 'error';

export type AuthStatus = 'authenticated' | 'unauthenticated' | 'unknown';

export type RiskLevel = 'low' | 'medium' | 'high';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'verifying'
  | 'awaiting_approval'
  | 'completed'
  | 'merged'
  | 'rejected'
  | 'failed'
  | 'cancelled';

export interface AgentInstallSpec {
  kind: 'npm_local' | 'command' | 'info_only';
  packageName?: string;
  binName?: string;
  acpPackageName?: string;
  acpBinName?: string;
  installCommand?: string;
  updateCommand?: string;
  docsUrl: string;
  notes?: string;
}

export interface AgentCatalogEntry {
  id: string;
  name: string;
  vendor: string;
  description: string;
  binaryNames: string[];
  extraBinaryPaths?: string[];
  guiMarkers?: string[];
  supportedProtocols: ProtocolType[];
  defaultProtocol: ProtocolType;
  acpArgs?: string[];
  acpAdapterBin?: string;
  headless?: boolean;
  defaultModels: string[];
  defaultSpecialties?: string[];
  supportsMcpConfig?: boolean;
  installSpec: AgentInstallSpec;
  accentColor: string;
}

export interface AgentRecord {
  id: string;
  name: string;
  vendor: string;
  description: string;
  accentColor: string;
  enabled: boolean;
  role: AgentRole;
  preferredProtocol: ProtocolType;
  availableProtocols: ProtocolType[];
  status: AgentInstallStatus;
  authStatus: AuthStatus;
  binaryPath?: string;
  acpBinaryPath?: string;
  version?: string;
  latestVersion?: string;
  updateAvailable: boolean;
  models: string[];
  modelOptions: AgentModelOption[];
  selectedModel: string;
  selectedEffort: ReasoningEffort;
  supportsEffort: boolean;
  specialties: string[];
  fallbackPriority: number;
  installSpec: AgentInstallSpec;
  guiDetectedOnly?: boolean;
  statusNote?: string;
  lastCheckedAt?: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  isGitRepo: boolean;
  gitBranch: string;
  createdAt: string;
  lastOpenedAt: string;
}

export interface ConversationRecord {
  id: string;
  projectId: string;
  title: string;
  mode: OrchestrationMode;
  chiefAgentId: string;
  chiefModel: string;
  isolationMode: IsolationMode;
  approvalMode: ApprovalMode;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  senderRole: 'user' | 'chief' | 'worker' | 'system';
  agentId?: string;
  agentName?: string;
  protocol?: ProtocolType;
  content: string;
  metaJson?: string;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  conversationId: string;
  projectId: string;
  batchId?: string;
  agentId: string;
  agentName: string;
  model: string;
  protocol: ProtocolType;
  kind: 'worker' | 'reviewer' | 'arena' | 'broadcast' | 'chief';
  prompt: string;
  status: TaskStatus;
  worktreePath?: string;
  branchName?: string;
  diff?: string;
  filesChanged: string[];
  riskLevel: RiskLevel;
  riskReasons: string[];
  verifyPassed?: boolean;
  verifyOutput?: string;
  peerReview?: string;
  outputText: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
}

export interface ProjectNote {
  id: string;
  projectId: string;
  authorAgentId: string;
  key: string;
  content: string;
  createdAt: string;
}

export interface AutomationRecord {
  id: string;
  name: string;
  projectId: string;
  cronExpression: string;
  mode: OrchestrationMode;
  chiefAgentId: string;
  workerAgentIds: string[];
  prompt: string;
  enabled: boolean;
  lastRunAt?: string;
  lastStatus?: string;
  createdAt: string;
}

export interface AppSettings {
  theme: 'obsidian';
  verifyCommand: string;
  autoCheckUpdates: boolean;
  enableSandbox: boolean;
  defaultIsolation: IsolationMode;
  defaultApproval: ApprovalMode;
  maxParallelWorkers: number;
  idleTimeoutSec: number;
  fallbackOrder: string[];
}

export interface AppUpdateStatus {
  currentVersion: string;
  latestVersion?: string;
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'downloaded'
    | 'up_to_date'
    | 'error';
  progress?: number;
  releaseNotes?: string;
  releaseUrl?: string;
  error?: string;
}

export interface QuotaBar {
  group: string;
  label: string;
  remainingPercent: number;
  resetAt?: string;
}

export interface AgentStatItem {
  label: string;
  value: string;
}

export interface AgentUsageSnapshot {
  agentId: string;
  agentName: string;
  accentColor: string;
  status: 'ok' | 'low' | 'exhausted' | 'unknown';
  source: string;
  quotas: QuotaBar[];
  stats: AgentStatItem[];
  rateLimitCount: number;
  rateLimitLast24h: number;
  lastRateLimitAt?: string;
  lastRateLimitError?: string;
  cooldownUntil?: string;
  checkedAt: string;
  note?: string;
}

export interface RateLimitEvent {
  id: string;
  agentId: string;
  agentName: string;
  model: string;
  protocol: ProtocolType;
  taskId?: string;
  errorText: string;
  fallbackAgentId?: string;
  fallbackAgentName?: string;
  createdAt: string;
}

export type PermissionDecision = 'allow_once' | 'allow_task' | 'reject';

export interface PermissionRequest {
  id: string;
  taskId: string;
  conversationId: string;
  agentId: string;
  agentName: string;
  title: string;
  kind: string;
  detail?: string;
  locations: string[];
  sandboxed: boolean;
  createdAt: string;
}

export interface AgentStreamEvent {
  type:
    | 'chunk'
    | 'tool_call'
    | 'status'
    | 'task_updated'
    | 'message_added'
    | 'agents_updated'
    | 'install_log'
    | 'app_update'
    | 'terminal_output'
    | 'automation_triggered'
    | 'rate_limit'
    | 'permission_request'
    | 'permission_resolved';
  conversationId?: string;
  taskId?: string;
  agentId?: string;
  protocol?: ProtocolType;
  text?: string;
  toolName?: string;
  payload?: unknown;
  timestamp: string;
}

export interface SendPromptRequest {
  conversationId: string;
  prompt: string;
  mode: OrchestrationMode;
  chiefAgentId: string;
  chiefModel?: string;
  chiefEffort?: ReasoningEffort;
  selectedWorkerIds?: string[];
  isolationMode: IsolationMode;
  approvalMode: ApprovalMode;
  batchTasks?: string[];
  attachedFiles?: string[];
  attachedImages?: string[];
}

export interface AgentUpdatePatch {
  enabled?: boolean;
  role?: AgentRole;
  preferredProtocol?: ProtocolType;
  selectedModel?: string;
  selectedEffort?: ReasoningEffort;
  specialties?: string[];
  fallbackPriority?: number;
}
