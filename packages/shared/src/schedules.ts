/**
 * Schedules & recurring background tasks (SPEC 7).
 *
 * Triggered subagents run ephemerally, report back to Main Chat (or finish
 * silently when `silentIfNoChange` is true and nothing changed), and are discarded.
 */

import type { ISOTimestamp, SpaceId, TaskId } from './common.js';

export type ScheduleId = string;

export type ScheduleKind = 'once' | 'recurring';

export const SCHEDULE_KINDS: readonly ScheduleKind[] = [
  'once',
  'recurring',
] as const;

export type ScheduleSource = 'chat' | 'space' | 'integration';

export const SCHEDULE_SOURCES: readonly ScheduleSource[] = [
  'chat',
  'space',
  'integration',
] as const;

export type ScheduleLastStatus = 'idle' | 'running' | 'ok' | 'error';

export const DEFAULT_SCHEDULE_TIMEZONE = 'Asia/Tokyo';

export interface ScheduleRecord {
  id: ScheduleId;
  title: string;
  instruction: string;
  kind: ScheduleKind;
  /** ISO-8601 timestamp when `kind === 'once'`. */
  runAt?: ISOTimestamp;
  /** Standard 5-field cron expression when `kind === 'recurring'`. */
  cronExpr?: string;
  timezone: string;
  enabled: boolean;
  /** When true, monitoring tasks stay quiet in Main Chat if nothing notable changed. */
  silentIfNoChange: boolean;
  source: ScheduleSource;
  spaceId?: SpaceId;
  lastRunAt?: ISOTimestamp;
  nextRunAt?: ISOTimestamp;
  lastStatus?: ScheduleLastStatus;
  lastSummary?: string;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface CreateScheduleRequest {
  title: string;
  instruction: string;
  kind: ScheduleKind;
  runAt?: ISOTimestamp;
  cronExpr?: string;
  timezone?: string;
  enabled?: boolean;
  silentIfNoChange?: boolean;
  source?: ScheduleSource;
  spaceId?: SpaceId;
}

export interface UpdateScheduleRequest {
  title?: string;
  instruction?: string;
  kind?: ScheduleKind;
  runAt?: ISOTimestamp | null;
  cronExpr?: string | null;
  timezone?: string;
  enabled?: boolean;
  silentIfNoChange?: boolean;
}

export interface ScheduleRunResponse {
  ok: true;
  schedule: ScheduleRecord;
  taskId?: TaskId;
  message: string;
}
