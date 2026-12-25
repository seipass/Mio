import {
  DEFAULT_SCHEDULE_TIMEZONE,
  type CreateScheduleRequest,
  type ScheduleRecord,
  type UpdateScheduleRequest,
} from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';
import type { EventBus } from '../harness/eventBus.js';
import { AppError } from '../errors.js';
import { nowIso } from '../utils/ids.js';
import { getNextCronRun, parseCronExpression } from './cron.js';

export type ScheduleExecutor = (schedule: ScheduleRecord) => Promise<{
  summary: string;
  silent?: boolean;
  ok: boolean;
}>;

export class SchedulerService {
  private readonly db: MainDatabase;
  private readonly events: EventBus;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private executor: ScheduleExecutor | null = null;

  constructor(db: MainDatabase, events: EventBus) {
    this.db = db;
    this.events = events;
  }

  setExecutor(executor: ScheduleExecutor): void {
    this.executor = executor;
  }

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    // Allow Node process and test runners to exit cleanly
    const timerHandle = this.timer as unknown as { unref?: () => void };
    if (typeof timerHandle.unref === 'function') {
      timerHandle.unref();
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private computeNextRun(input: {
    kind: 'once' | 'recurring';
    runAt?: string | null;
    cronExpr?: string | null;
    timezone: string;
    enabled: boolean;
    fromDate?: Date;
  }): string | null {
    if (!input.enabled) return null;
    if (input.kind === 'once') {
      if (!input.runAt) return null;
      const d = new Date(input.runAt);
      if (Number.isNaN(d.getTime())) {
        throw new AppError('VALIDATION_ERROR', `Invalid runAt timestamp: "${input.runAt}".`);
      }
      return d.toISOString();
    }
    if (!input.cronExpr) {
      throw new AppError('VALIDATION_ERROR', 'cronExpr is required for recurring schedules.');
    }
    parseCronExpression(input.cronExpr);
    return getNextCronRun(input.cronExpr, input.timezone, input.fromDate ?? new Date()).toISOString();
  }

  list(): ScheduleRecord[] {
    return this.db.listSchedules();
  }

  get(id: string): ScheduleRecord {
    const rec = this.db.getSchedule(id);
    if (!rec) {
      throw new AppError('NOT_FOUND', `Schedule '${id}' not found.`);
    }
    return rec;
  }

  create(req: CreateScheduleRequest, customId?: string): ScheduleRecord {
    const timezone = req.timezone?.trim() || DEFAULT_SCHEDULE_TIMEZONE;
    const enabled = req.enabled !== false;
    const nextRunAt = this.computeNextRun({
      kind: req.kind,
      runAt: req.runAt,
      cronExpr: req.cronExpr,
      timezone,
      enabled,
    });

    const record = this.db.createSchedule({
      ...(customId ? { id: customId } : {}),
      title: req.title.trim(),
      instruction: req.instruction.trim(),
      kind: req.kind,
      runAt: req.kind === 'once' ? (nextRunAt ?? req.runAt ?? null) : null,
      cronExpr: req.kind === 'recurring' ? req.cronExpr?.trim() ?? null : null,
      timezone,
      enabled,
      silentIfNoChange: req.silentIfNoChange !== false,
      source: req.source ?? 'chat',
      spaceId: req.spaceId ?? null,
      nextRunAt,
    });
    this.events.emit({ type: 'schedule.updated', schedule: record });
    return record;
  }

  update(id: string, req: UpdateScheduleRequest): ScheduleRecord {
    const existing = this.get(id);
    const kind = req.kind ?? existing.kind;
    const timezone = req.timezone?.trim() || existing.timezone;
    const enabled = req.enabled ?? existing.enabled;
    const runAt = req.runAt === undefined ? existing.runAt ?? null : req.runAt;
    const cronExpr = req.cronExpr === undefined ? existing.cronExpr ?? null : req.cronExpr;

    const nextRunAt = this.computeNextRun({
      kind,
      runAt: kind === 'once' ? runAt : null,
      cronExpr: kind === 'recurring' ? cronExpr : null,
      timezone,
      enabled,
    });

    const updated = this.db.updateSchedule(id, {
      ...(req.title !== undefined ? { title: req.title.trim() } : {}),
      ...(req.instruction !== undefined ? { instruction: req.instruction.trim() } : {}),
      kind,
      runAt: kind === 'once' ? runAt : null,
      cronExpr: kind === 'recurring' ? cronExpr : null,
      timezone,
      enabled,
      ...(req.silentIfNoChange !== undefined ? { silentIfNoChange: req.silentIfNoChange } : {}),
      nextRunAt,
    })!;
    this.events.emit({ type: 'schedule.updated', schedule: updated });
    return updated;
  }

  delete(id: string): void {
    const ok = this.db.deleteSchedule(id);
    if (!ok) {
      throw new AppError('NOT_FOUND', `Schedule '${id}' not found.`);
    }
    this.events.emit({ type: 'schedule.deleted', scheduleId: id });
  }

  async tick(): Promise<void> {
    if (this.ticking || !this.executor) return;
    this.ticking = true;
    try {
      const due = this.db.listDueSchedules(nowIso());
      for (const sch of due) {
        await this.executeSchedule(sch);
      }
    } finally {
      this.ticking = false;
    }
  }

  async runNow(id: string): Promise<ScheduleRecord> {
    const sch = this.get(id);
    return this.executeSchedule(sch, true);
  }

  private async executeSchedule(sch: ScheduleRecord, isManualRun = false): Promise<ScheduleRecord> {
    const startedAt = nowIso();
    const running = this.db.updateSchedule(sch.id, {
      lastRunAt: startedAt,
      lastStatus: 'running',
    });
    if (running) {
      this.events.emit({ type: 'schedule.updated', schedule: running });
    }

    let ok = true;
    let summary = '';
    try {
      if (this.executor) {
        const res = await this.executor(sch);
        ok = res.ok;
        summary = res.summary;
      } else {
        summary = sch.instruction;
      }
    } catch (err) {
      ok = false;
      summary = err instanceof Error ? err.message : String(err);
    }

    // Advance nextRunAt for recurring, or auto-disable for one-shot schedules
    let nextEnabled = sch.enabled;
    let nextRunAt: string | null = sch.nextRunAt ?? null;
    if (sch.kind === 'once' && !isManualRun) {
      nextEnabled = false;
      nextRunAt = null;
    } else if (sch.kind === 'recurring' && sch.cronExpr && sch.enabled) {
      try {
        nextRunAt = getNextCronRun(sch.cronExpr, sch.timezone, new Date()).toISOString();
      } catch {
        nextRunAt = null;
      }
    }

    const finished = this.db.updateSchedule(sch.id, {
      enabled: nextEnabled,
      nextRunAt,
      lastStatus: ok ? 'ok' : 'error',
      lastSummary: summary.slice(0, 240),
    })!;
    this.events.emit({ type: 'schedule.updated', schedule: finished });
    return finished;
  }

  /**
   * Keeps a Space SDK schedule-kind trigger synchronized with the persistent scheduler DB.
   */
  syncFromSpaceTrigger(input: {
    spaceId: string;
    triggerId: string;
    name: string;
    instruction: string;
    schedule: string;
    enabled: boolean;
  }): void {
    const linkedId = `sp_trg_${input.triggerId}`;
    const existing = this.db.getSchedule(linkedId);
    const trimmed = input.schedule.trim();
    const isCron = trimmed.split(/\s+/).length === 5;
    const kind = isCron ? 'recurring' : 'once';

    if (existing) {
      this.update(linkedId, {
        title: input.name,
        instruction: input.instruction,
        kind,
        cronExpr: isCron ? trimmed : null,
        runAt: isCron ? null : trimmed,
        enabled: input.enabled,
      });
    } else {
      this.create(
        {
          title: input.name,
          instruction: input.instruction,
          kind,
          ...(isCron ? { cronExpr: trimmed } : { runAt: trimmed }),
          enabled: input.enabled,
          source: 'space',
          spaceId: input.spaceId,
          silentIfNoChange: true,
        },
        linkedId,
      );
    }
  }

  removeForSpaceTrigger(triggerId: string): void {
    const linkedId = `sp_trg_${triggerId}`;
    if (this.db.getSchedule(linkedId)) {
      this.delete(linkedId);
    }
  }
}
