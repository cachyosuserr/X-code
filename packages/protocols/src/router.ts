import type { ProtocolType } from '@x-code/shared';
import { resolveAcpCommand, runAcpSession } from './acp-client.js';
import { runCliSession } from './cli-runner.js';
import type { ProtocolExecutionRequest, ProtocolExecutionResult } from './types.js';

export function resolveProtocolOrder(req: ProtocolExecutionRequest): ProtocolType[] {
  const available = req.agent.availableProtocols;
  const preferred = req.agent.preferredProtocol;
  const order: ProtocolType[] = [];

  // Always prefer user's preferred protocol first if available, then ACP -> CLI -> MCP
  const priority: ProtocolType[] = [preferred, 'acp', 'cli', 'mcp'];
  for (const proto of priority) {
    if (available.includes(proto) && !order.includes(proto)) {
      order.push(proto);
    }
  }
  return order;
}

export async function executeWithProtocolNegotiation(
  req: ProtocolExecutionRequest
): Promise<ProtocolExecutionResult> {
  const order = resolveProtocolOrder(req);
  if (order.length === 0) {
    return {
      ok: false,
      protocol: 'cli',
      text: '',
      stderr: `${req.agent.name} için kullanılabilir bir protokol (ACP/CLI/MCP) bulunamadı.`,
      exitCode: null,
      rateLimited: false,
      durationMs: 0,
      error: `${req.agent.name} kurulu değil veya etkinleştirilemiyor.`
    };
  }

  let lastResult: ProtocolExecutionResult | null = null;
  let cliTried = false;

  for (const proto of order) {
    if (req.signal?.aborted) break;

    if (proto === 'acp' && resolveAcpCommand(req)) {
      const res = await runAcpSession(req);
      // Once the agent has produced work, replaying the prompt would apply its side effects twice
      if (res.ok || res.rateLimited || res.workStarted) return res;
      lastResult = res;
      req.onStatus?.(`ACP başarısız oldu (${res.error ?? 'hata'}), CLI akışına düşülüyor...`);
      continue;
    }

    if (proto === 'cli' && req.agent.binaryPath) {
      cliTried = true;
      const res = await runCliSession(req);
      if (res.ok || res.rateLimited) return res;
      lastResult = res;
      continue;
    }

    if (proto === 'mcp') {
      // MCP fallback uses CLI with MCP bridge config if binary exists
      if (req.agent.binaryPath && !cliTried) {
        cliTried = true;
        req.onStatus?.(`Son seçenek MCP köprüsü üzerinden çalıştırılıyor (${req.agent.name})...`);
        const res = await runCliSession(req);
        return { ...res, protocol: 'mcp' };
      }
    }
  }

  return (
    lastResult ?? {
      ok: false,
      protocol: order[0],
      text: '',
      stderr: 'Hiçbir protokol çalıştırılamadı.',
      exitCode: null,
      rateLimited: false,
      durationMs: 0,
      error: 'Protokol yürütme başarısız oldu.'
    }
  );
}
