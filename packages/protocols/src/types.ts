import type { AgentRecord, ApprovalMode, ProtocolType, ReasoningEffort } from '@x-code/shared';

export interface SpawnSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface ProtocolExecutionRequest {
  agent: AgentRecord;
  prompt: string;
  cwd: string;
  model?: string;
  effort?: ReasoningEffort;
  approvalMode: ApprovalMode;
  mcpServers?: Array<{
    name: string;
    command: string;
    args: string[];
    env?: Record<string, string>;
  }>;
  mcpConfigPath?: string;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  wrapSpawn?: (command: string, args: string[]) => SpawnSpec;
  onChunk?: (text: string) => void;
  onToolCall?: (toolName: string, detail?: string) => void;
  onStatus?: (message: string) => void;
}

export interface ProtocolExecutionResult {
  ok: boolean;
  protocol: ProtocolType;
  text: string;
  stderr: string;
  exitCode: number | null;
  rateLimited: boolean;
  sessionId?: string;
  durationMs: number;
  error?: string;
}

const RATE_LIMIT_PATTERNS = [
  /\b429\b/i,
  /rate[\s_-]*limit/i,
  /quota[\s_-]*(exceeded|exhausted|limit)/i,
  /too many requests/i,
  /resource_exhausted/i,
  /usage limit/i
];

export function detectRateLimit(text: string): boolean {
  return RATE_LIMIT_PATTERNS.some((re) => re.test(text));
}
