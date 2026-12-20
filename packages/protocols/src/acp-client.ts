import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { getCatalogEntry } from '@x-code/shared';
import {
  detectRateLimit,
  type ProtocolExecutionRequest,
  type ProtocolExecutionResult
} from './types.js';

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
  timer: NodeJS.Timeout;
}

function resolveInsideCwd(cwd: string, targetPath: string): string {
  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(cwd, targetPath);
  const rel = path.relative(cwd, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes workspace boundary: ${targetPath}`);
  }
  return resolved;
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
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let nextId = 1;
  const pending = new Map<number, PendingRpc>();
  let stderr = '';
  let accumulatedText = '';
  let sessionId: string | undefined;
  let closed = false;
  let idleTimer: NodeJS.Timeout | undefined;
  const idleMs = req.idleTimeoutMs ?? 180_000;

  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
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
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`ACP RPC timeout on ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      sendMessage({ jsonrpc: '2.0', id, method, params });
    });
  };

  const cleanupProcess = () => {
    if (closed) return;
    closed = true;
    if (idleTimer) clearTimeout(idleTimer);
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error('ACP process closed'));
    }
    pending.clear();
    try {
      if (sessionId && !child.stdin.destroyed) {
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } })}\n`
        );
      }
    } catch {
      // ignore
    }
    child.kill('SIGTERM');
    setTimeout(() => {
      if (!child.killed) child.kill('SIGKILL');
    }, 2000).unref();
  };

  const onAbort = () => {
    stderr += '\n[x-code] ACP session cancelled by user';
    cleanupProcess();
  };
  req.signal?.addEventListener('abort', onAbort, { once: true });

  child.stderr.on('data', (chunk: Buffer) => {
    resetIdle();
    stderr += chunk.toString('utf8');
  });

  const handleServerRequest = async (msg: JsonRpcMessage) => {
    if (msg.id === undefined || !msg.method) return;
    try {
      if (msg.method === 'session/request_permission') {
        const options = Array.isArray(msg.params?.options)
          ? (msg.params.options as Array<{ optionId?: string; kind?: string }>)
          : [];
        const preferred =
          req.approvalMode === 'plan'
            ? options.find((o) => o.kind?.includes('reject')) ?? options[0]
            : options.find((o) => o.kind?.includes('allow')) ?? options[0];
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
        const safePath = resolveInsideCwd(req.cwd, target);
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
        const safePath = resolveInsideCwd(req.cwd, target);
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
        accumulatedText += chunkText;
        req.onChunk?.(chunkText);
      }
    } else if (kind === 'tool_call' || kind === 'tool_call_update') {
      const title = String(update.title ?? update.name ?? update.toolCallId ?? 'tool');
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
          entry.reject(new Error(`ACP error ${parsed.error.code}: ${parsed.error.message}`));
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
    child.once('close', (code) => {
      closed = true;
      if (idleTimer) clearTimeout(idleTimer);
      resolve(code);
    });
    child.once('error', (err) => {
      stderr += `\n${err.message}`;
      closed = true;
      resolve(-1);
    });
  });

  resetIdle();
  try {
    req.onStatus?.(`ACP başlatılıyor (${req.agent.name})...`);
    await sendRequest(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: req.approvalMode !== 'plan' },
          terminal: false
        },
        clientInfo: { name: 'x-code', version: '2.0.0' }
      },
      25_000
    );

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
        mcpServers
      },
      25_000
    );
    sessionId = String(sessionRes.sessionId ?? '');
    if (!sessionId) {
      throw new Error('ACP session/new returned empty sessionId');
    }

    req.onStatus?.(`ACP oturumu aktif (${sessionId.slice(0, 8)})`);
    const promptRes = await sendRequest(
      'session/prompt',
      {
        sessionId,
        prompt: [{ type: 'text', text: req.prompt }]
      },
      Math.max(idleMs, 300_000)
    );

    if (!accumulatedText && typeof promptRes.text === 'string') {
      accumulatedText = promptRes.text;
      req.onChunk?.(accumulatedText);
    }

    cleanupProcess();
    const exitCode = await exitPromise;
    req.signal?.removeEventListener('abort', onAbort);

    const combined = `${accumulatedText}\n${stderr}`;
    return {
      ok: true,
      protocol: 'acp',
      text: accumulatedText.trim(),
      stderr: stderr.trim(),
      exitCode,
      rateLimited: detectRateLimit(combined),
      sessionId,
      durationMs: Date.now() - startedAt
    };
  } catch (err) {
    cleanupProcess();
    const exitCode = await exitPromise;
    req.signal?.removeEventListener('abort', onAbort);
    const errMsg = err instanceof Error ? err.message : String(err);
    const combined = `${errMsg}\n${stderr}\n${accumulatedText}`;
    return {
      ok: false,
      protocol: 'acp',
      text: accumulatedText.trim(),
      stderr: stderr.trim(),
      exitCode,
      rateLimited: detectRateLimit(combined),
      sessionId,
      durationMs: Date.now() - startedAt,
      error: errMsg
    };
  }
}
