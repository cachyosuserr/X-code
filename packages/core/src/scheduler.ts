import type { AutomationRecord, TaskRecord } from '@x-code/shared';

function parseCronField(field: string, min: number, max: number): Set<number> | null {
  const result = new Set<number>();
  const parts = field.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  for (const part of parts) {
    const [rangePart, stepStr] = part.split('/');
    const step = stepStr ? Number.parseInt(stepStr, 10) : 1;
    if (!Number.isFinite(step) || step <= 0) return null;

    if (rangePart === '*') {
      for (let v = min; v <= max; v += step) result.add(v);
      continue;
    }

    if (rangePart.includes('-')) {
      const [startStr, endStr] = rangePart.split('-');
      const start = Number.parseInt(startStr, 10);
      const end = Number.parseInt(endStr, 10);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
      for (let v = Math.max(min, start); v <= Math.min(max, end); v += step) {
        result.add(v);
      }
      continue;
    }

    const num = Number.parseInt(rangePart, 10);
    if (!Number.isFinite(num) || num < min || num > max) return null;
    result.add(num);
  }

  return result;
}

export function matchesCron(expr: string, date: Date): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;

  const minutes = parseCronField(fields[0], 0, 59);
  const hours = parseCronField(fields[1], 0, 23);
  const dom = parseCronField(fields[2], 1, 31);
  const months = parseCronField(fields[3], 1, 12);
  const dow = parseCronField(fields[4], 0, 7);

  if (!minutes || !hours || !dom || !months || !dow) return false;

  // Cron allows both 0 and 7 for Sunday
  const dayOfWeek = date.getDay();
  const dowMatch = dow.has(dayOfWeek) || (dayOfWeek === 0 && dow.has(7));

  return (
    minutes.has(date.getMinutes()) &&
    hours.has(date.getHours()) &&
    dom.has(date.getDate()) &&
    months.has(date.getMonth() + 1) &&
    dowMatch
  );
}

export function summarizeAutomationRun(tasks: TaskRecord[]): string {
  const failed = tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled');
  if (failed.length === 0) return tasks.length > 0 ? 'completed' : 'error: hiçbir görev çalışmadı';
  return `error: ${failed.length}/${tasks.length} görev başarısız (${failed.map((t) => t.agentName).join(', ')})`;
}

export class AutomationScheduler {
  private timer: NodeJS.Timeout | null = null;
  private lastMinuteKey = '';
  private runningIds = new Set<string>();

  constructor(
    private getAutomations: () => AutomationRecord[],
    private onTrigger: (auto: AutomationRecord) => Promise<void>
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick(new Date());
    }, 20_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date): Promise<void> {
    const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
    if (minuteKey === this.lastMinuteKey) return;
    this.lastMinuteKey = minuteKey;

    const enabled = this.getAutomations().filter((a) => a.enabled);
    for (const auto of enabled) {
      if (this.runningIds.has(auto.id)) continue;
      if (!matchesCron(auto.cronExpression, now)) continue;
      this.runningIds.add(auto.id);
      void this.onTrigger(auto)
        .catch(() => undefined)
        .finally(() => {
          this.runningIds.delete(auto.id);
        });
    }
  }
}
