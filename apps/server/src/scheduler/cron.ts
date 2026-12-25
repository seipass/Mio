import { AppError } from '../errors.js';

export interface ParsedCron {
  expression: string;
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

function parseField(raw: string, min: number, max: number, name: string, mapDow7 = false): Set<number> {
  const out = new Set<number>();
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} field: empty.`);
  }

  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) {
      throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} field: "${raw}".`);
    }

    const [rangePart, stepPart] = token.split('/');
    if (rangePart === undefined || token.split('/').length > 2) {
      throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} token: "${token}".`);
    }

    let step = 1;
    if (stepPart !== undefined) {
      step = Number.parseInt(stepPart, 10);
      if (!Number.isFinite(step) || step <= 0 || String(step) !== stepPart.trim()) {
        throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} step: "${stepPart}".`);
      }
    }

    let start = min;
    let end = max;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const bounds = rangePart.split('-');
      if (bounds.length !== 2) {
        throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} range: "${rangePart}".`);
      }
      start = Number.parseInt(bounds[0] ?? '', 10);
      end = Number.parseInt(bounds[1] ?? '', 10);
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} range: "${rangePart}".`);
      }
      if (mapDow7 && start === 7) start = 0;
      if (mapDow7 && end === 7) end = 0;
      if (start < min || end > max || start > end) {
        throw new AppError('VALIDATION_ERROR', `Cron ${name} range out of bounds (${min}-${max}): "${rangePart}".`);
      }
    } else {
      const val = Number.parseInt(rangePart, 10);
      if (!Number.isFinite(val) || String(val) !== rangePart.trim()) {
        throw new AppError('VALIDATION_ERROR', `Invalid cron ${name} value: "${rangePart}".`);
      }
      const mapped = mapDow7 && val === 7 ? 0 : val;
      if (mapped < min || mapped > max) {
        throw new AppError('VALIDATION_ERROR', `Cron ${name} value out of bounds (${min}-${max}): "${val}".`);
      }
      start = mapped;
      end = stepPart !== undefined ? max : mapped;
    }

    for (let v = start; v <= end; v += step) {
      out.add(v);
    }
  }

  if (out.size === 0) {
    throw new AppError('VALIDATION_ERROR', `Cron ${name} field matched no values: "${raw}".`);
  }
  return out;
}

export function parseCronExpression(expr: string): ParsedCron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new AppError('VALIDATION_ERROR', 'Cron expression must have exactly 5 fields (min hour dom month dow).');
  }
  const [minRaw, hourRaw, domRaw, monthRaw, dowRaw] = parts as [string, string, string, string, string];
  return {
    expression: expr.trim(),
    minutes: parseField(minRaw, 0, 59, 'minute'),
    hours: parseField(hourRaw, 0, 23, 'hour'),
    daysOfMonth: parseField(domRaw, 1, 31, 'day-of-month'),
    months: parseField(monthRaw, 1, 12, 'month'),
    daysOfWeek: parseField(dowRaw, 0, 6, 'day-of-week', true),
    domWildcard: domRaw.trim() === '*',
    dowWildcard: dowRaw.trim() === '*',
  };
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dow: number; // 0 = Sun ... 6 = Sat
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timezone);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
      });
    } catch {
      throw new AppError('VALIDATION_ERROR', `Invalid timezone: "${timezone}".`);
    }
    formatterCache.set(timezone, fmt);
  }
  return fmt;
}

function getZonedParts(date: Date, timezone: string): ZonedParts {
  const parts = getFormatter(timezone).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hourRaw = Number.parseInt(map.hour ?? '0', 10);
  return {
    year: Number.parseInt(map.year ?? '0', 10),
    month: Number.parseInt(map.month ?? '1', 10),
    day: Number.parseInt(map.day ?? '1', 10),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number.parseInt(map.minute ?? '0', 10),
    dow: WEEKDAY_MAP[map.weekday ?? 'Sun'] ?? 0,
  };
}

function matchesCron(parsed: ParsedCron, p: ZonedParts): boolean {
  if (!parsed.months.has(p.month)) return false;
  if (!parsed.hours.has(p.hour)) return false;
  if (!parsed.minutes.has(p.minute)) return false;

  const domMatch = parsed.daysOfMonth.has(p.day);
  const dowMatch = parsed.daysOfWeek.has(p.dow);
  if (parsed.domWildcard && parsed.dowWildcard) return true;
  if (parsed.domWildcard) return dowMatch;
  if (parsed.dowWildcard) return domMatch;
  // Standard cron OR semantics when both dom and dow are restricted
  return domMatch || dowMatch;
}

/**
 * Computes the next matching execution Date strictly after `fromDate` in the given IANA timezone.
 */
export function getNextCronRun(
  expr: string,
  timezone = 'Asia/Tokyo',
  fromDate: Date = new Date(),
): Date {
  const parsed = parseCronExpression(expr);
  // Start at the next whole minute strictly after fromDate
  const candidate = new Date(fromDate.getTime());
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);

  // Search up to 2 years forward safely using coarse jumps when month/day/hour don't match
  const maxIterations = 60 * 24 * 366 * 2;
  let steps = 0;

  while (steps < maxIterations) {
    const p = getZonedParts(candidate, timezone);

    if (!parsed.months.has(p.month)) {
      // Jump ahead by 1 day (minus current minute overflow)
      candidate.setUTCMinutes(candidate.getUTCMinutes() + Math.max(1, (23 - p.hour) * 60 + (60 - p.minute)));
      steps += 60;
      continue;
    }

    const domOk = parsed.daysOfMonth.has(p.day);
    const dowOk = parsed.daysOfWeek.has(p.dow);
    const dayOk =
      parsed.domWildcard && parsed.dowWildcard
        ? true
        : parsed.domWildcard
          ? dowOk
          : parsed.dowWildcard
            ? domOk
            : domOk || dowOk;

    if (!dayOk) {
      candidate.setUTCMinutes(candidate.getUTCMinutes() + Math.max(1, (23 - p.hour) * 60 + (60 - p.minute)));
      steps += 60;
      continue;
    }

    if (!parsed.hours.has(p.hour)) {
      candidate.setUTCMinutes(candidate.getUTCMinutes() + Math.max(1, 60 - p.minute));
      steps += 15;
      continue;
    }

    if (matchesCron(parsed, p)) {
      return candidate;
    }

    candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
    steps += 1;
  }

  throw new AppError('VALIDATION_ERROR', `Could not compute next run time for cron "${expr}".`);
}
