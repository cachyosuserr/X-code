import type {
  AgentRecord,
  AgentStreamEvent,
  AgentUpdatePatch,
  AgentUsageSnapshot,
  AppSettings,
  AppUpdateStatus,
  AutomationRecord,
  ConversationRecord,
  IsolationMode,
  ApprovalMode,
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

export interface SystemInfo {
  username: string;
  hostname: string;
  platform: string;
  version: string;
  bwrapAvailable: boolean;
  isPackaged: boolean;
}

export interface XCodeBridgeApi {
  windowMinimize: () => Promise<void>;
  windowMaximize: () => Promise<void>;
  windowClose: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  getSystemInfo: () => Promise<SystemInfo>;

  listAgents: () => Promise<AgentRecord[]>;
  refreshAgents: () => Promise<AgentRecord[]>;
  toggleAgent: (agentId: string, enabled: boolean) => Promise<AgentRecord[]>;
  updateAgentConfig: (agentId: string, patch: AgentUpdatePatch) => Promise<AgentRecord[]>;
  installAgent: (agentId: string, target?: 'cli' | 'acp') => Promise<{ ok: boolean; error?: string }>;
  updateAgent: (agentId: string) => Promise<{ ok: boolean; error?: string }>;
  checkAgentUpdates: () => Promise<AgentRecord[]>;

  listProjects: () => Promise<ProjectRecord[]>;
  pickAndAddProject: () => Promise<ProjectRecord | null>;
  addProject: (dirPath: string) => Promise<ProjectRecord>;
  deleteProject: (id: string) => Promise<void>;
  listProjectFiles: (projectId: string) => Promise<string[]>;
  pickImages: () => Promise<string[]>;

  listConversations: (projectId?: string) => Promise<ConversationRecord[]>;
  createConversation: (opts: {
    projectId: string;
    title?: string;
    mode?: OrchestrationMode;
    chiefAgentId?: string;
    chiefModel?: string;
    isolationMode?: IsolationMode;
    approvalMode?: ApprovalMode;
  }) => Promise<ConversationRecord>;
  deleteConversation: (id: string) => Promise<void>;
  listMessages: (conversationId: string) => Promise<MessageRecord[]>;
  sendPrompt: (req: SendPromptRequest) => Promise<{ userMessage: MessageRecord; tasks: TaskRecord[] }>;

  listPermissionRequests: () => Promise<PermissionRequest[]>;
  respondToPermission: (id: string, decision: PermissionDecision) => Promise<boolean>;

  listTasks: (filter?: { conversationId?: string; projectId?: string }) => Promise<TaskRecord[]>;
  cancelTask: (taskId: string) => Promise<TaskRecord | undefined>;
  approveTask: (taskId: string) => Promise<{ ok: boolean; task?: TaskRecord; error?: string }>;
  rejectTask: (taskId: string) => Promise<TaskRecord | undefined>;
  reviewTask: (taskId: string, reviewerAgentId: string) => Promise<TaskRecord>;
  reviseTask: (taskId: string, instructions: string) => Promise<TaskRecord>;
  detectOverlaps: (projectId: string) => Promise<Array<{ file: string; taskIds: string[] }>>;
  synthesizeArena: (batchId: string, chiefAgentId: string) => Promise<TaskRecord>;

  runTerminalCommand: (command: string, projectId?: string) => Promise<{ ok: boolean; error?: string }>;
  sendTerminalInput: (data: string) => Promise<{ ok: boolean; error?: string }>;
  stopTerminalCommand: () => Promise<void>;

  listNotes: (projectId: string) => Promise<ProjectNote[]>;
  saveNote: (projectId: string, key: string, content: string) => Promise<ProjectNote>;
  deleteNote: (id: string) => Promise<void>;

  getUsageSnapshots: () => Promise<AgentUsageSnapshot[]>;
  listRateLimitEvents: (limit?: number, agentId?: string) => Promise<RateLimitEvent[]>;
  clearRateLimitEvents: (agentId?: string) => Promise<void>;
  clearAgentCooldown: (agentId: string) => Promise<void>;

  listAutomations: (projectId?: string) => Promise<AutomationRecord[]>;
  saveAutomation: (
    auto: Omit<AutomationRecord, 'id' | 'createdAt'> & { id?: string }
  ) => Promise<AutomationRecord>;
  deleteAutomation: (id: string) => Promise<void>;
  runAutomationNow: (id: string) => Promise<{ conversation: ConversationRecord; tasks: TaskRecord[] }>;

  getSettings: () => Promise<AppSettings>;
  saveSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  getUpdateStatus: () => Promise<AppUpdateStatus>;
  checkAppUpdates: () => Promise<AppUpdateStatus>;
  downloadAppUpdate: () => Promise<AppUpdateStatus>;
  installAppUpdate: () => Promise<void>;

  onEvent: (callback: (event: AgentStreamEvent) => void) => () => void;
}

declare global {
  interface Window {
    xcodeApi: XCodeBridgeApi;
  }
}
