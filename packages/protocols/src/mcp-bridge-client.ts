import net from 'node:net';
import readline from 'node:readline';
import type { McpOrchestratorBridge } from './mcp-server.js';

// Forwards bridge calls to the X-code engine that owns the chief task, so the chief can stay sandboxed
export function connectMcpBridge(socketPath: string): McpOrchestratorBridge {
  const socket = net.createConnection(socketPath);
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>();
  let nextId = 1;
  let failure: Error | undefined;

  const fail = (err: Error) => {
    failure ??= err;
    for (const { reject } of pending.values()) reject(failure);
    pending.clear();
  };
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('X-code bağlantısı kapandı')));

  readline.createInterface({ input: socket }).on('error', fail).on('line', (line) => {
    const { id, result, error } = JSON.parse(line) as { id: number; result?: unknown; error?: string };
    const entry = pending.get(id);
    pending.delete(id);
    if (error !== undefined) entry?.reject(new Error(error));
    else entry?.resolve(result);
  });

  return new Proxy({} as McpOrchestratorBridge, {
    get: (_target, method) => (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.write(`${JSON.stringify({ id, method, args })}\n`);
      })
  });
}
