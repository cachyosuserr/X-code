import type { ChildProcess } from 'node:child_process';

// Agents are spawned detached, so wrappers and their helper processes share one group
export function killProcessTree(child: ChildProcess): void {
  const signal = (name: NodeJS.Signals) => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, name);
    } catch {
      // group already gone
    }
  };
  signal('SIGTERM');
  setTimeout(() => signal('SIGKILL'), 2000).unref();
}
