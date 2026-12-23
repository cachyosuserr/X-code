import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import type { McpOrchestratorBridge } from '@x-code/protocols';

export interface McpBridgeHost {
  socketPath: string;
  close: () => void;
}

export async function hostMcpBridge(bridge: McpOrchestratorBridge, socketPath: string): Promise<McpBridgeHost> {
  await fs.mkdir(path.dirname(socketPath), { recursive: true, mode: 0o700 });
  await fs.rm(socketPath, { force: true }).catch(() => undefined);
  const methods = new Map(Object.entries(bridge) as Array<[string, (...args: unknown[]) => Promise<unknown>]>);
  const sockets = new Set<net.Socket>();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
    const handle = async (line: string) => {
      let id: unknown;
      let reply: Record<string, unknown>;
      try {
        const msg = JSON.parse(line) as { id: number; method: string; args: unknown[] };
        id = msg.id;
        const method = methods.get(msg.method);
        if (!method) throw new Error(`Unknown bridge method: ${msg.method}`);
        reply = { result: await method(...msg.args) };
      } catch (err) {
        reply = { error: err instanceof Error ? err.message : String(err) };
      }
      if (!socket.destroyed) socket.write(`${JSON.stringify({ id, ...reply })}\n`);
    };
    readline
      .createInterface({ input: socket })
      .on('error', () => undefined)
      .on('line', (line) => void handle(line));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  return {
    socketPath,
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
      void fs.rm(socketPath, { force: true }).catch(() => undefined);
    }
  };
}
