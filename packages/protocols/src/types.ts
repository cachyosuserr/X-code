import type { AgentRecord, ApprovalMode, ProtocolType, ReasoningEffort } from '@x-code/shared';

export interface SpawnSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AcpPermissionRequest {
  title: string;
  kind: string;
  detail?: string;
  locations: string[];
}

export interface ProtocolExecutionRequest {
  agent: AgentRecord;
  prompt: string;
  attachedImages?: string[];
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
  deniedPaths?: string[];
  onPermission?: (request: AcpPermissionRequest) => Promise<boolean>;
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
  workStarted?: boolean;
  model?: string;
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

// A successful run may legitimately mention "429" or "rate limit" in its answer,
// so only an empty answer is treated as a limit failure there.
export function isRateLimitedRun(run: { ok: boolean; text: string; stderr: string; error?: string }): boolean {
  if (run.ok) return !run.text.trim() && detectRateLimit(run.stderr);
  return detectRateLimit(`${run.error ?? ''}\n${run.stderr}\n${run.text}`);
}
