import { spawn } from 'node:child_process';
import readline from 'node:readline';
import {
  isRateLimitedRun,
  type ProtocolExecutionRequest,
  type ProtocolExecutionResult
} from './types.js';
import { killProcessTree } from './process.js';

function buildCliCommand(req: ProtocolExecutionRequest): { command: string; args: string[]; isStreamJson: boolean } | null {
  const bin = req.agent.binaryPath;
  if (!bin) return null;
  const model = req.model && req.model !== 'default' && req.model !== 'auto' ? req.model : undefined;
  const effort = req.effort && req.effort !== 'default' ? req.effort : undefined;

  switch (req.agent.id) {
    case 'antigravity': {
      const args = ['-p', req.prompt, '--output-format', 'stream-json'];
      if (model) args.push('--model', model);
      if (effort) args.push('--effort', effort);
      if (req.approvalMode === 'turbo') {
        args.push('--mode', 'auto', '--dangerously-skip-permissions');
      } else if (req.approvalMode === 'plan') {
        args.push('--mode', 'plan');
      } else {
        args.push('--mode', 'accept-edits');
      }
      return { command: bin, args, isStreamJson: true };
    }
    case 'claude': {
      const args = ['-p', req.prompt, '--output-format', 'stream-json', '--verbose'];
      if (model) args.push('--model', model);
      if (effort) args.push('--effort', effort);
      if (req.mcpConfigPath) args.push('--mcp-config', req.mcpConfigPath);
      if (req.approvalMode === 'turbo') args.push('--dangerously-skip-permissions');
      if (req.approvalMode === 'plan') args.push('--permission-mode', 'plan');
      if (req.approvalMode === 'safe') args.push('--permission-mode', 'acceptEdits');
      return { command: bin, args, isStreamJson: true };
    }
    case 'devin': {
      const args = ['-p', req.prompt];
      if (model) args.push('--model', model);
      return { command: bin, args, isStreamJson: false };
    }
    case 'opencode': {
      const args = ['run', req.prompt];
      if (model) args.push('--model', effort ? `${model}#${effort}` : model);
      return { command: bin, args, isStreamJson: false };
    }
    case 'kilo': {
      const args = ['run', req.prompt];
      if (model) args.push('--model', model);
      if (effort) args.push('--variant', effort);
      return { command: bin, args, isStreamJson: false };
    }
    case 'freebuff': {
      const args = [req.prompt];
      if (model) args.push('--agent', model);
      return { command: bin, args, isStreamJson: false };
    }
    case 'codex': {
      const args = ['exec', '--json'];
      if (model) args.push('-m', model);
      if (effort) args.push('-c', `model_reasoning_effort="${effort}"`);
      if (req.approvalMode === 'plan') {
        args.push('-s', 'read-only');
      } else if (req.approvalMode === 'turbo') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else {
        args.push('-s', 'workspace-write');
      }
      args.push(req.prompt);
      return { command: bin, args, isStreamJson: true };
    }
    case 'cursor': {
      const args = ['-p', req.prompt, '--output-format', 'stream-json'];
      if (model) args.push('--model', model);
      return { command: bin, args, isStreamJson: true };
    }
    case 'gemini': {
      const args = ['-p', req.prompt];
      if (model) args.push('-m', model);
      return { command: bin, args, isStreamJson: false };
    }
    case 'aider': {
      const args = ['--message', req.prompt, '--yes-always', '--no-auto-commits'];
      if (model) args.push('--model', model);
      return { command: bin, args, isStreamJson: false };
    }
    case 'goose': {
      const args = ['run', '--text', req.prompt];
      return { command: bin, args, isStreamJson: false };
    }
    default:
      return { command: bin, args: ['-p', req.prompt], isStreamJson: false };
  }
}

export function extractStreamJsonChunk(obj: Record<string, unknown>): {
  text?: string;
  toolName?: string;
  final?: boolean;
} {
  // Handle Anthropic / Claude / Antigravity / Codex NDJSON shapes
  const type = String(obj.type ?? '');

  if (obj.event === 'step_update') {
    const step = (obj.step_update ?? {}) as Record<string, unknown>;
    return {
      text: typeof step.text_delta === 'string' ? step.text_delta : undefined,
      toolName: step.state === 'ACTIVE' && typeof step.tool_name === 'string' ? step.tool_name : undefined
    };
  }
  if (obj.event === 'result') {
    const result = (obj.result ?? {}) as Record<string, unknown>;
    const denied = Array.isArray(result.denied_actions)
      ? (result.denied_actions as Array<Record<string, unknown>>).map((d) => String(d.display_name ?? d.action))
      : [];
    const notice = denied.length > 0 ? `Ajanın şu izinleri reddedildi: ${[...new Set(denied)].join(', ')}.` : undefined;
    return { text: typeof result.response === 'string' && result.response ? result.response : notice, final: true };
  }

  if (type === 'content_block_delta') {
    const delta = obj.delta as Record<string, unknown> | undefined;
    if (typeof delta?.text === 'string') return { text: delta.text };
  }

  if (type === 'assistant' && obj.message && typeof obj.message === 'object') {
    const msg = obj.message as Record<string, unknown>;
    if (Array.isArray(msg.content)) {
      const texts: string[] = [];
      let toolName: string | undefined;
      for (const block of msg.content as Array<Record<string, unknown>>) {
        if (block.type === 'text' && typeof block.text === 'string') {
          texts.push(block.text);
        } else if (block.type === 'tool_use' && typeof block.name === 'string') {
          toolName = block.name;
        }
      }
      return { text: texts.join(''), toolName };
    }
  }

  if (type === 'item.completed' && obj.item && typeof obj.item === 'object') {
    const item = obj.item as Record<string, unknown>;
    if (typeof item.text === 'string') return { text: item.text };
    if (item.type === 'command_execution' && typeof item.command === 'string') {
      return { toolName: item.command };
    }
  }

  if (type === 'tool_use' || type === 'tool_call') {
    return { toolName: String(obj.name ?? obj.tool ?? 'tool') };
  }

  if (type === 'result' && typeof obj.result === 'string') {
    return { text: obj.result, final: true };
  }

  if (typeof obj.text === 'string') return { text: obj.text };
  if (typeof obj.delta === 'string') return { text: obj.delta };
  if (typeof obj.content === 'string') return { text: obj.content };

  return {};
}

export async function runCliSession(req: ProtocolExecutionRequest): Promise<ProtocolExecutionResult> {
  const startedAt = Date.now();
  const built = buildCliCommand(req);
  if (!built) {
    return {
      ok: false,
      protocol: 'cli',
      text: '',
      stderr: `No executable CLI binary for ${req.agent.name}`,
      exitCode: null,
      rateLimited: false,
      durationMs: Date.now() - startedAt,
      error: `${req.agent.name} için kurulu CLI bulunamadı.`
    };
  }

  const spawnSpec = req.wrapSpawn
    ? req.wrapSpawn(built.command, built.args)
    : { command: built.command, args: built.args };

  req.onStatus?.(`CLI çalıştırılıyor (${req.agent.name})...`);

  return new Promise<ProtocolExecutionResult>((resolve) => {
    const child = spawn(spawnSpec.command, spawnSpec.args, {
      cwd: req.cwd,
      env: { ...process.env, ...(spawnSpec.env ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true
    });

    let accumulatedText = '';
    let finalResultFallback = '';
    let stderr = '';
    let settled = false;
    const idleMs = req.idleTimeoutMs ?? 180_000;
    let idleTimer: NodeJS.Timeout | undefined;

    const killChild = () => killProcessTree(child);

    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        stderr += `\n[x-code] CLI idle timeout (${Math.round(idleMs / 1000)}s)`;
        killChild();
      }, idleMs);
    };

    const onAbort = () => {
      stderr += '\n[x-code] CLI execution cancelled by user';
      killChild();
    };
    req.signal?.addEventListener('abort', onAbort, { once: true });
    resetIdle();

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      resetIdle();
      if (built.isStreamJson) {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          const extracted = extractStreamJsonChunk(parsed);
          if (extracted.toolName) {
            req.onToolCall?.(extracted.toolName);
          }
          if (extracted.text) {
            if (extracted.final) {
              finalResultFallback = extracted.text;
            } else {
              accumulatedText += extracted.text;
              req.onChunk?.(extracted.text);
            }
          }
          return;
        } catch {
          // Non-JSON line fallback
        }
      }
      const chunk = `${line}\n`;
      accumulatedText += chunk;
      req.onChunk?.(chunk);
    });

    child.stderr.on('data', (buf: Buffer) => {
      resetIdle();
      stderr += buf.toString('utf8');
    });

    const finish = (exitCode: number | null, errMsg?: string) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      req.signal?.removeEventListener('abort', onAbort);
      const output = (accumulatedText || finalResultFallback).trim();
      const ok = exitCode === 0 && !errMsg;
      resolve({
        ok,
        protocol: 'cli',
        text: output,
        stderr: stderr.trim(),
        exitCode,
        rateLimited: isRateLimitedRun({ ok, text: output, stderr, error: errMsg }),
        durationMs: Date.now() - startedAt,
        error: errMsg ?? (exitCode !== 0 ? stderr.trim() || `Exit code ${exitCode}` : undefined)
      });
    };

    child.once('error', (err) => finish(-1, err.message));
    child.once('close', (code) => finish(code));
  });
}
