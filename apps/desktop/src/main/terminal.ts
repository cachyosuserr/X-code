import { spawn, type ChildProcess } from 'node:child_process';
import { killProcessTree } from '@x-code/protocols';

export class TerminalRunner {
  private active: ChildProcess | null = null;

  constructor(private onOutput: (chunk: string, done?: boolean) => void) {}

  run(command: string, cwd: string): { ok: boolean; error?: string } {
    const trimmed = command.trim();
    if (!trimmed) return { ok: false, error: 'Boş komut.' };
    if (this.active) {
      this.stop();
    }

    this.onOutput(`$ ${trimmed}\n`);
    const child = spawn('bash', ['-lc', trimmed], {
      cwd,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true
    });
    this.active = child;

    const clean = (buf: Buffer) =>
      buf.toString('utf8').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');

    child.stdin?.on('error', () => undefined);
    child.stdout.on('data', (buf: Buffer) => this.onOutput(clean(buf)));
    child.stderr.on('data', (buf: Buffer) => this.onOutput(clean(buf)));
    child.once('error', (err) => {
      if (this.active === child) this.active = null;
      this.onOutput(`\n[Hata] ${err.message}\n`, true);
    });
    child.once('close', (code) => {
      if (this.active === child) this.active = null;
      this.onOutput(`\n[Tamamlandı · çıkış kodu: ${code ?? 0}]\n`, true);
    });

    return { ok: true };
  }

  write(input: string): { ok: boolean; error?: string } {
    if (!this.active || !this.active.stdin || this.active.stdin.destroyed) {
      return { ok: false, error: 'Çalışan komut yok.' };
    }
    this.active.stdin.write(`${input}\n`);
    this.onOutput(`> ${input}\n`);
    return { ok: true };
  }

  stop(): void {
    if (!this.active) return;
    const child = this.active;
    this.active = null;
    try {
      child.stdin?.end();
    } catch {
      // ignore
    }
    killProcessTree(child);
    this.onOutput('\n[Durduruldu]\n', true);
  }
}
