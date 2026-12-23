import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { APP_VERSION, getCatalogEntry } from '@x-code/shared';
import {
  isRateLimitedRun,
  type AcpPermissionRequest,
  type ProtocolExecutionRequest,
  type ProtocolExecutionResult
} from './types.js';
import { killProcessTree } from './process.js';

interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface PendingRpc {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
  timer?: NodeJS.Timeout;
}

function isInside(parent: string, target: string): boolean {
  const rel = path.relative(parent, target);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

async function realpathAllowMissing(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    const isDanglingLink = await fs.lstat(target).then(
      () => true,
      () => false
    );
    if (isDanglingLink) throw new Error(`Dangling symlink: ${target}`);
    return path.join(await realpathAllowMissing(path.dirname(target)), path.basename(target));
  }
}

export async function resolveInsideCwd(cwd: string, targetPath: string, deniedPaths: string[] = []): Promise<string> {
  const resolved = await realpathAllowMissing(path.resolve(cwd, targetPath));
  if (!isInside(await fs.realpath(cwd), resolved)) {
    throw new Error(`Path escapes workspace boundary: ${targetPath}`);
  }
  if (deniedPaths.some((denied) => isInside(denied, resolved))) {
    throw new Error(`Access denied to sensitive path: ${targetPath}`);
  }
  return resolved;
}

function parsePermissionRequest(call: Record<string, unknown>): AcpPermissionRequest {
  const input = (call.rawInput ?? {}) as Record<string, unknown>;
  const command = Array.isArray(input.command) ? input.command.join(' ') : input.command;
  const detail =
    typeof command === 'string' ? command : Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : undefined;
  const locations = Array.isArray(call.locations) ? (call.locations as Array<{ path?: unknown }>) : [];
  const diffs = Array.isArray(call.content) ? (call.content as Array<{ type?: string; path?: unknown }>) : [];
  const paths = [...locations, ...diffs.filter((c) => c.type === 'diff')].map((entry) => entry.path);
  return {
    title: String(call.title ?? call.toolCallId ?? 'tool'),
    kind: String(call.kind ?? 'other'),
    detail,
    locations: [...new Set(paths.filter((p): p is string => typeof p === 'string'))]
  };
}

interface AcpSelectOption {
  id: string;
  category?: string;
  currentValue?: string;
  values: string[];
}

function parseConfigOptions(result: Record<string, unknown>): AcpSelectOption[] {
  if (!Array.isArray(result.configOptions)) return [];
  return (result.configOptions as Array<Record<string, unknown>>).map((option) => ({
    id: String(option.id),
    category: typeof option.category === 'string' ? option.category : undefined,
    currentValue: typeof option.currentValue === 'string' ? option.currentValue : undefined,
    // Options are either flat or grouped one level deep
    values: (Array.isArray(option.options) ? (option.options as Array<Record<string, unknown>>) : [])
      .flatMap((entry) => (Array.isArray(entry.options) ? (entry.options as Array<Record<string, unknown>>) : [entry]))
      .map((entry) => String(entry.value))
  }));
}

const EFFORT_TOKEN = /-(none|minimal|low|medium|high|xhigh|max)(?=-|$)/g;

// Devin names models "<base>-<effort>" on the CLI but exposes one entry per base over ACP,
// with the effort as a separate option
export function matchAcpModel(requested: string, available: string[]): { value: string; effort?: string } | null {
  if (available.includes(requested)) return { value: requested };
  const efforts = [...requested.matchAll(EFFORT_TOKEN)].map((m) => m[1]);
  if (efforts.length > 1) return null;
  const base = requested.replace(EFFORT_TOKEN, '');
  const value = available.find(
    (candidate) => [...candidate.matchAll(EFFORT_TOKEN)].length <= 1 && candidate.replace(EFFORT_TOKEN, '') === base
  );
  return value ? { value, effort: efforts[0] } : null;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export async function buildAcpPromptBlocks(
  prompt: string,
  attachedImages?: string[],
  supportsImages = true
): Promise<Array<Record<string, unknown>>> {
  const blocks: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
  if (!supportsImages || !attachedImages || attachedImages.length === 0) return blocks;

  for (const imgPath of attachedImages.slice(0, 6)) {
    const mimeType = IMAGE_MIME_BY_EXT[path.extname(imgPath).toLowerCase()];
    if (!mimeType) continue;
    try {
      const stat = await fs.stat(imgPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMAGE_BYTES) continue;
      const buf = await fs.readFile(imgPath);
      blocks.push({
        type: 'image',
        mimeType,
        data: buf.toString('base64')
      });
    } catch {
      // skip unreadable image; text fallback already includes path
    }
  }
  return blocks;
}

export function resolveAcpCommand(req: ProtocolExecutionRequest): { command: string; args: string[] } | null {
  const catalog = getCatalogEntry(req.agent.id);
  if (req.agent.acpBinaryPath) {
    return { command: req.agent.acpBinaryPath, args: [] };
  }
  if (req.agent.binaryPath && catalog?.acpArgs && catalog.acpArgs.length > 0) {
    return { command: req.agent.binaryPath, args: [...catalog.acpArgs] };
  }
  return null;
}

export async function runAcpSession(req: ProtocolExecutionRequest): Promise<ProtocolExecutionResult> {
  const startedAt = Date.now();
  const resolved = resolveAcpCommand(req);
  if (!resolved) {
    return {
      ok: false,
      protocol: 'acp',
      text: '',
      stderr: `No ACP command configured for ${req.agent.id}`,
      exitCode: null,
      rateLimited: false,
      durationMs: Date.now() - startedAt,
      error: `ACP not available for ${req.agent.name}`
    };
  }

  const spawnSpec = req.wrapSpawn
    ? req.wrapSpawn(resolved.command, resolved.args)
    : { command: resolved.command, args: resolved.args };

  const child: ChildProcessWithoutNullStreams = spawn(spawnSpec.command, spawnSpec.args, {
    cwd: req.cwd,
    env: { ...process.env, ...(spawnSpec.env ?? {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true
  });

  let nextId = 1;
  const pending = new Map<number, PendingRpc>();
  let stderr = '';
  let accumulatedText = '';
  let sessionId: string | undefined;
  let closed = false;
  let workStarted = false;
  let awaitingPermissions = 0;
  let appliedModel: string | undefined;
  // The Claude adapter lists effort only for some models, but forwards these options to its SDK
  const effortAtLaunch = req.agent.id === 'claude' && Boolean(req.effort && req.effort !== 'default');
  let idleTimer: NodeJS.Timeout | undefined;
  const idleMs = req.idleTimeoutMs ?? 180_000;

  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (closed || awaitingPermissions > 0) return;
    idleTimer = setTimeout(() => {
      stderr += `\n[x-code] ACP idle timeout after ${Math.round(idleMs / 1000)}s`;
      cleanupProcess();
    }, idleMs);
  };

  const sendMessage = (msg: JsonRpcMessage) => {
    if (closed || child.stdin.destroyed) return;
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  };

  const sendRequest = (method: string, params: Record<string, unknown>, timeoutMs = 60_000) => {
    const id = nextId++;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            pending.delete(id);
            reject(new Error(`ACP RPC timeout on ${method}`));
          }, timeoutMs)
        : undefined;
      pending.set(id, { resolve, reject, timer });
      sendMessage({ jsonrpc: '2.0', id, method, params });
    });
  };

  const rejectPending = (reason: string) => {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    pending.clear();
  };

  const cleanupProcess = () => {
    if (closed) return;
    closed = true;
    if (idleTimer) clearTimeout(idleTimer);
    rejectPending('ACP process closed');
    try {
      if (sessionId && !child.stdin.destroyed) {
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } })}\n`
        );
      }
    } catch {
      // ignore
    }
    killProcessTree(child);
  };

  const onAbort = () => {
    stderr += '\n[x-code] ACP session cancelled by user';
    cleanupProcess();
  };
  req.signal?.addEventListener('abort', onAbort, { once: true });

  child.stdin.on('error', (err) => {
    stderr += `\n${err.message}`;
  });
  child.stderr.on('data', (chunk: Buffer) => {
    resetIdle();
    stderr += chunk.toString('utf8');
  });

  // Permission requests may carry only the fields that changed since the tool call was announced
  const toolCalls = new Map<string, Record<string, unknown>>();
  const mergeToolCall = (raw: unknown): Record<string, unknown> => {
    const update = Object.fromEntries(
      Object.entries((raw ?? {}) as Record<string, unknown>).filter(([, value]) => value !== undefined && value !== null)
    );
    const id = String(update.toolCallId ?? '');
    const merged = { ...toolCalls.get(id), ...update };
    if (id) toolCalls.set(id, merged);
    return merged;
  };

  const handleServerRequest = async (msg: JsonRpcMessage) => {
    if (msg.id === undefined || !msg.method) return;
    try {
      if (msg.method === 'session/request_permission') {
        const options = Array.isArray(msg.params?.options)
          ? (msg.params.options as Array<{ optionId?: string; kind?: string }>)
          : [];
        awaitingPermissions += 1;
        resetIdle();
        let allowed = false;
        try {
          allowed = req.onPermission
            ? await req.onPermission(parsePermissionRequest(mergeToolCall(msg.params?.toolCall)))
            : req.approvalMode === 'turbo';
        } finally {
          awaitingPermissions -= 1;
          resetIdle();
        }
        // The *_once options keep the agent from persisting the choice in its own config
        const verb = allowed ? 'allow' : 'reject';
        const preferred =
          options.find((o) => o.kind === `${verb}_once`) ?? options.find((o) => o.kind?.startsWith(verb));
        sendMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            outcome: preferred?.optionId
              ? { outcome: 'selected', optionId: preferred.optionId }
              : { outcome: 'cancelled' }
          }
        });
        return;
      }

      if (msg.method === 'fs/read_text_file') {
        const target = String(msg.params?.path ?? '');
        const safePath = await resolveInsideCwd(req.cwd, target, req.deniedPaths);
        const content = await fs.readFile(safePath, 'utf8');
        sendMessage({ jsonrpc: '2.0', id: msg.id, result: { content } });
        return;
      }

      if (msg.method === 'fs/write_text_file') {
        if (req.approvalMode === 'plan') {
          sendMessage({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32001, message: 'Write denied in read-only/plan mode' }
          });
          return;
        }
        const target = String(msg.params?.path ?? '');
        const content = String(msg.params?.content ?? '');
        const safePath = await resolveInsideCwd(req.cwd, target, req.deniedPaths);
        workStarted = true;
        await fs.mkdir(path.dirname(safePath), { recursive: true });
        await fs.writeFile(safePath, content, 'utf8');
        sendMessage({ jsonrpc: '2.0', id: msg.id, result: {} });
        return;
      }

      sendMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Unsupported client method: ${msg.method}` }
      });
    } catch (err) {
      sendMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: -32000,
          message: err instanceof Error ? err.message : String(err)
        }
      });
    }
  };

  const handleNotification = (msg: JsonRpcMessage) => {
    if (msg.method !== 'session/update' || !msg.params) return;
    const update = (msg.params.update ?? msg.params) as Record<string, unknown>;
    const kind = String(update.sessionUpdate ?? update.type ?? '');

    if (kind === 'agent_message_chunk' || kind === 'message_chunk' || kind === 'text') {
      const contentObj = update.content as Record<string, unknown> | string | undefined;
      const chunkText =
        typeof contentObj === 'string'
          ? contentObj
          : typeof contentObj?.text === 'string'
            ? contentObj.text
            : typeof update.text === 'string'
              ? update.text
              : '';
      if (chunkText) {
        workStarted = true;
        accumulatedText += chunkText;
        req.onChunk?.(chunkText);
      }
    } else if (kind === 'tool_call' || kind === 'tool_call_update') {
      workStarted = true;
      const call = mergeToolCall(update);
      const title = String(call.title ?? call.name ?? call.toolCallId ?? 'tool');
      const status = typeof update.status === 'string' ? update.status : undefined;
      req.onToolCall?.(title, status);
    } else if (kind === 'plan') {
      req.onStatus?.('Plan güncellendi');
    }
  };

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    resetIdle();
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcMessage;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      return;
    }

    if (parsed.id !== undefined && !parsed.method) {
      const numId = Number(parsed.id);
      const entry = pending.get(numId);
      if (entry) {
        pending.delete(numId);
        clearTimeout(entry.timer);
        if (parsed.error) {
          const { code, message, data } = parsed.error;
          const detail = data === undefined ? '' : ` — ${typeof data === 'string' ? data : JSON.stringify(data)}`;
          entry.reject(new Error(`ACP error ${code}: ${message}${detail.slice(0, 600)}`));
        } else {
          entry.resolve(parsed.result ?? {});
        }
      }
      return;
    }

    if (parsed.id !== undefined && parsed.method) {
      void handleServerRequest(parsed);
      return;
    }

    if (parsed.method) {
      handleNotification(parsed);
    }
  });

  const exitPromise = new Promise<number | null>((resolve) => {
    // Not 'close': helper processes can hold the pipes open after the agent is gone
    child.once('exit', (code) => {
      closed = true;
      if (idleTimer) clearTimeout(idleTimer);
      rejectPending(`ACP process exited (code ${code ?? 'null'}): ${stderr.trim().slice(-400)}`);
      resolve(code);
    });
    child.once('error', (err) => {
      stderr += `\n${err.message}`;
      closed = true;
      if (idleTimer) clearTimeout(idleTimer);
      rejectPending(err.message);
      resolve(-1);
    });
  });

  const applyModelAndEffort = async (session: Record<string, unknown>) => {
    let options = parseConfigOptions(session);
    const findOption = (category: string) => options.find((o) => o.category === category || o.id === category);
    const setOption = async (configId: string, value: string) => {
      const res = await sendRequest('session/set_config_option', { sessionId, configId, value }, 25_000);
      if (Array.isArray(res.configOptions)) options = parseConfigOptions(res);
    };

    let effort: string | undefined = req.effort && req.effort !== 'default' ? req.effort : undefined;
    const requested = req.model && req.model !== 'default' && req.model !== 'auto' ? req.model : undefined;
    const modelOption = findOption('model');
    if (requested && modelOption) {
      const match = matchAcpModel(requested, modelOption.values);
      // Unlisted ids are still offered to the agent: some accept aliases. A rejection fails the
      // session before any work starts, so the router retries over CLI with the exact model.
      await setOption(modelOption.id, match?.value ?? requested);
      effort = match?.effort ?? effort;
      const applied = findOption('model')?.currentValue;
      if (applied && applied !== (match?.value ?? requested)) {
        req.onStatus?.(`${req.agent.name}: "${requested}" isteği "${applied}" modeliyle karşılandı.`);
      }
    } else if (requested) {
      req.onStatus?.(`${req.agent.name} ACP üzerinden model seçimini desteklemiyor, kendi varsayılanı kullanılıyor.`);
    }

    if (effort) {
      const effortOption = findOption('thought_level');
      if (effortOption?.values.includes(effort)) {
        if (effortOption.currentValue !== effort) await setOption(effortOption.id, effort);
      } else if (!effortAtLaunch) {
        req.onStatus?.(`${req.agent.name}: bu model için "${effort}" düşünme düzeyi ACP üzerinden sunulmuyor, varsayılan kullanılıyor.`);
      }
    }
    appliedModel = findOption('model')?.currentValue;
  };

  resetIdle();
  try {
    req.onStatus?.(`ACP başlatılıyor (${req.agent.name})...`);
    const initRes = await sendRequest(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: req.approvalMode !== 'plan' },
          terminal: false
        },
        clientInfo: { name: 'x-code', version: APP_VERSION }
      },
      25_000
    );
    const agentCaps = (initRes.agentCapabilities ?? {}) as Record<string, unknown>;
    const promptCaps = (agentCaps.promptCapabilities ?? {}) as Record<string, unknown>;
    const supportsImages = Boolean(promptCaps.image);

    const mcpServers = (req.mcpServers ?? []).map((srv) => ({
      name: srv.name,
      command: srv.command,
      args: srv.args,
      env: Object.entries(srv.env ?? {}).map(([name, value]) => ({ name, value }))
    }));

    const sessionRes = await sendRequest(
      'session/new',
      {
        cwd: req.cwd,
        mcpServers,
        ...(effortAtLaunch ? { _meta: { claudeCode: { options: { effort: req.effort } } } } : {})
      },
      25_000
    );
    sessionId = String(sessionRes.sessionId ?? '');
    if (!sessionId) {
      throw new Error('ACP session/new returned empty sessionId');
    }
    await applyModelAndEffort(sessionRes);

    req.onStatus?.(`ACP oturumu aktif (${sessionId.slice(0, 8)})`);
    const promptBlocks = await buildAcpPromptBlocks(req.prompt, req.attachedImages, supportsImages);
    const promptRes = await sendRequest(
      'session/prompt',
      {
        sessionId,
        prompt: promptBlocks
      },
      0
    );

    if (!accumulatedText && typeof promptRes.text === 'string') {
      accumulatedText = promptRes.text;
      req.onChunk?.(accumulatedText);
    }

    cleanupProcess();
    const exitCode = await exitPromise;
    req.signal?.removeEventListener('abort', onAbort);

    return {
      ok: true,
      protocol: 'acp',
      text: accumulatedText.trim(),
      stderr: stderr.trim(),
      exitCode,
      rateLimited: isRateLimitedRun({ ok: true, text: accumulatedText, stderr }),
      sessionId,
      workStarted,
      model: appliedModel,
      durationMs: Date.now() - startedAt
    };
  } catch (err) {
    cleanupProcess();
    const exitCode = await exitPromise;
    req.signal?.removeEventListener('abort', onAbort);
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      protocol: 'acp',
      text: accumulatedText.trim(),
      stderr: stderr.trim(),
      exitCode,
      rateLimited: isRateLimitedRun({ ok: false, text: accumulatedText, stderr, error: errMsg }),
      sessionId,
      workStarted,
      model: appliedModel,
      durationMs: Date.now() - startedAt,
      error: errMsg
    };
  }
}
