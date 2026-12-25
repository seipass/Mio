import React, { useMemo, useState } from 'react';
import {
  Clock,
  CalendarClock,
  Plus,
  Play,
  Pencil,
  Trash2,
  Loader2,
  X,
  CheckCircle2,
  AlertCircle,
  VolumeX,
} from 'lucide-react';
import {
  DEFAULT_SCHEDULE_TIMEZONE,
  type CreateScheduleRequest,
  type ScheduleKind,
  type ScheduleRecord,
  type ScheduleSource,
  type UpdateScheduleRequest,
} from '@mio/shared';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { ConfirmModal } from '../ConfirmModal';

type RecurringPreset = 'daily' | 'weekly' | 'hourly' | 'custom';

const WEEKDAYS = [
  { value: '0', label: '日' },
  { value: '1', label: '月' },
  { value: '2', label: '火' },
  { value: '3', label: '水' },
  { value: '4', label: '木' },
  { value: '5', label: '金' },
  { value: '6', label: '土' },
];

function formatCronHuman(expr?: string): string {
  if (!expr) return '定期実行';
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const [min, hour, dom, mon, dow] = parts;
  if (!min || !hour || !dom || !mon || !dow) return expr;

  const pad = (s: string) => s.padStart(2, '0');
  if (hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    if (min.startsWith('*/')) return `${min.slice(2)}分ごと`;
    if (/^\d+$/.test(min)) return `毎時 ${pad(min)}分`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*') {
    if (dow === '*') return `毎日 ${pad(hour)}:${pad(min)}`;
    if (/^[0-6]$/.test(dow)) {
      const wd = WEEKDAYS.find((w) => w.value === dow)?.label ?? dow;
      return `毎週${wd}曜 ${pad(hour)}:${pad(min)}`;
    }
    if (dow === '1-5') return `平日 ${pad(hour)}:${pad(min)}`;
  }
  return expr;
}

function formatScheduleWhen(schedule: ScheduleRecord): string {
  if (schedule.kind === 'once') {
    return schedule.runAt ? `単発 ${formatDateTime(schedule.runAt)}` : '単発';
  }
  return formatCronHuman(schedule.cronExpr);
}

function sourceLabel(source: ScheduleSource): string {
  switch (source) {
    case 'space':
      return 'スペース';
    case 'integration':
      return '外部連携';
    default:
      return 'チャット';
  }
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function detectPreset(cronExpr?: string): {
  preset: RecurringPreset;
  time: string;
  weekday: string;
  minute: string;
} {
  const parts = (cronExpr ?? '0 8 * * *').trim().split(/\s+/);
  const [min = '0', hour = '8', dom = '*', mon = '*', dow = '*'] = parts;
  const pad = (v: string) => v.padStart(2, '0');
  if (dom === '*' && mon === '*' && hour === '*' && /^\d+$/.test(min)) {
    return { preset: 'hourly', time: '08:00', weekday: '1', minute: pad(min) };
  }
  if (dom === '*' && mon === '*' && /^\d+$/.test(hour) && /^\d+$/.test(min)) {
    if (dow === '*') {
      return {
        preset: 'daily',
        time: `${pad(hour)}:${pad(min)}`,
        weekday: '1',
        minute: pad(min),
      };
    }
    if (/^[0-6]$/.test(dow)) {
      return {
        preset: 'weekly',
        time: `${pad(hour)}:${pad(min)}`,
        weekday: dow,
        minute: pad(min),
      };
    }
  }
  return { preset: 'custom', time: '08:00', weekday: '1', minute: '00' };
}

interface SchedulesSectionProps {
  schedules: ScheduleRecord[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onUpsert: (schedule: ScheduleRecord) => void;
  onRemove: (scheduleId: string) => void;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

export const SchedulesSection: React.FC<SchedulesSectionProps> = ({
  schedules,
  loading,
  onRefresh,
  onUpsert,
  onRemove,
  onNotify,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduleRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScheduleRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const sortedSchedules = useMemo(() => {
    return [...schedules].sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      const aNext = a.nextRunAt ?? a.runAt ?? a.updatedAt;
      const bNext = b.nextRunAt ?? b.runAt ?? b.updatedAt;
      return aNext.localeCompare(bNext);
    });
  }, [schedules]);

  const handleToggle = async (s: ScheduleRecord) => {
    setTogglingId(s.id);
    try {
      const res = await api.updateSchedule(s.id, { enabled: !s.enabled });
      onUpsert(res.schedule);
      onNotify('info', res.schedule.enabled ? '予定を有効にしました' : '予定を一時停止しました');
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '更新に失敗しました');
    } finally {
      setTogglingId(null);
    }
  };

  const handleRunNow = async (s: ScheduleRecord) => {
    setRunningId(s.id);
    try {
      const res = await api.runSchedule(s.id);
      onUpsert(res.schedule);
      onNotify('success', `「${s.title}」の実行を開始しました`);
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '実行に失敗しました');
    } finally {
      setRunningId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api.deleteSchedule(deleteTarget.id);
      onRemove(deleteTarget.id);
      onNotify('info', `「${deleteTarget.title}」を削除しました`);
      setDeleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '削除に失敗しました');
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
            予定・定期実行
          </h3>
          <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
            指定した時刻にMioが裏側で作業を行い、Main Chatに自然な言葉で報告します。
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className="mio-press inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]"
        >
          <Plus className="h-4 w-4" />
          新しい予定を追加
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center border-t border-[var(--mio-border)] py-14 text-[13px] text-[var(--mio-text-muted)]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--mio-accent)]" />
          読み込み中…
        </div>
      ) : sortedSchedules.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[var(--mio-border-strong)] px-6 py-14 text-center">
          <CalendarClock className="h-6 w-6 text-[var(--mio-text-muted)]" />
          <h4 className="mt-3 text-[15px] font-semibold text-[var(--mio-text)]">
            登録された予定はまだありません
          </h4>
          <p className="mt-1 max-w-sm text-[13px] text-[var(--mio-text-secondary)]">
            チャットで「毎週月曜朝8時にニュースをまとめて」と話しかけるか、上のボタンから登録できます。
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
          {sortedSchedules.map((schedule) => (
            <div
              key={schedule.id}
              className={`py-5 transition-opacity duration-150 ease-[var(--mio-ease-out)] ${
                schedule.enabled ? '' : 'opacity-65'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
                      {schedule.title}
                    </h4>
                    <span className="mio-num inline-flex items-center gap-1 text-[13px] font-medium text-[var(--mio-accent)]">
                      <Clock className="h-3.5 w-3.5" />
                      {formatScheduleWhen(schedule)}
                    </span>
                    <span className="text-[12px] text-[var(--mio-text-muted)]">
                      {sourceLabel(schedule.source)}
                    </span>
                    {schedule.silentIfNoChange && (
                      <span
                        className="inline-flex items-center gap-1 text-[12px] text-[var(--mio-text-muted)]"
                        title="変化がないときは静かに完了します"
                      >
                        <VolumeX className="h-3 w-3" />
                        静音
                      </span>
                    )}
                    {schedule.lastStatus === 'running' && (
                      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--mio-accent)]">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        実行中
                      </span>
                    )}
                    {schedule.lastStatus === 'ok' && (
                      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--mio-success)]">
                        <CheckCircle2 className="h-3 w-3" />
                        成功
                      </span>
                    )}
                    {schedule.lastStatus === 'error' && (
                      <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--mio-danger)]">
                        <AlertCircle className="h-3 w-3" />
                        エラー
                      </span>
                    )}
                  </div>

                  <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-[var(--mio-text-secondary)]">
                    {schedule.instruction}
                  </p>

                  <div className="mio-num mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--mio-text-muted)]">
                    {schedule.nextRunAt && schedule.enabled && (
                      <span>次回: {formatDateTime(schedule.nextRunAt)}</span>
                    )}
                    {schedule.lastRunAt && (
                      <span>前回: {formatDateTime(schedule.lastRunAt)}</span>
                    )}
                    {schedule.kind === 'recurring' && schedule.cronExpr && (
                      <code className="font-mono text-[12px] text-[var(--mio-text-secondary)]">
                        {schedule.cronExpr}
                      </code>
                    )}
                  </div>

                  {schedule.lastSummary && (
                    <p className="mt-2.5 border-l-2 border-[var(--mio-border-strong)] pl-3 text-[13px] text-[var(--mio-text-secondary)]">
                      {schedule.lastSummary}
                    </p>
                  )}
                </div>

                {/* Enable toggle */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={schedule.enabled}
                  disabled={togglingId === schedule.id}
                  onClick={() => void handleToggle(schedule)}
                  className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                    schedule.enabled ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
                  } disabled:opacity-60`}
                  aria-label={schedule.enabled ? '一時停止する' : '有効にする'}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                      schedule.enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={runningId === schedule.id || schedule.lastStatus === 'running'}
                  onClick={() => void handleRunNow(schedule)}
                  className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)] disabled:opacity-50"
                >
                  {runningId === schedule.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  今すぐ実行
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(schedule);
                    setModalOpen(true);
                  }}
                  className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  編集
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(schedule)}
                  className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-muted)] hover:border-[var(--mio-danger)]/40 hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  削除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <ScheduleModal
          initial={editing}
          onClose={() => {
            setModalOpen(false);
            setEditing(null);
          }}
          onSaved={async (saved, isNew) => {
            onUpsert(saved);
            setModalOpen(false);
            setEditing(null);
            onNotify('success', isNew ? '予定を登録しました' : '予定を更新しました');
            await onRefresh();
          }}
          onError={(msg) => onNotify('error', msg)}
        />
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        busy={deleteBusy}
        tone="danger"
        title={`「${deleteTarget?.title ?? ''}」を削除しますか？`}
        description="この予定・定期実行の登録を削除します。すでに届いたチャットメッセージは残ります。"
        confirmLabel="削除する"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
      />
    </div>
  );
};

// ---------------------------------------------------------------------------
// Create / Edit Schedule Modal
// ---------------------------------------------------------------------------

const ScheduleModal: React.FC<{
  initial: ScheduleRecord | null;
  onClose: () => void;
  onSaved: (schedule: ScheduleRecord, isNew: boolean) => Promise<void>;
  onError: (msg: string) => void;
}> = ({ initial, onClose, onSaved, onError }) => {
  const detected = detectPreset(initial?.cronExpr);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [instruction, setInstruction] = useState(initial?.instruction ?? '');
  const [kind, setKind] = useState<ScheduleKind>(initial?.kind ?? 'recurring');
  const [runAtLocal, setRunAtLocal] = useState(toDatetimeLocalValue(initial?.runAt));
  const [preset, setPreset] = useState<RecurringPreset>(detected.preset);
  const [timeVal, setTimeVal] = useState(detected.time);
  const [weekday, setWeekday] = useState(detected.weekday);
  const [hourlyMin, setHourlyMin] = useState(detected.minute);
  const [customCron, setCustomCron] = useState(initial?.cronExpr ?? '0 8 * * *');
  const [timezone, setTimezone] = useState(initial?.timezone ?? DEFAULT_SCHEDULE_TIMEZONE);
  const [silentIfNoChange, setSilentIfNoChange] = useState(initial?.silentIfNoChange ?? true);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [saving, setSaving] = useState(false);

  const computedCron = useMemo(() => {
    const [hh = '8', mm = '0'] = timeVal.split(':');
    const h = String(Number(hh));
    const m = String(Number(mm));
    switch (preset) {
      case 'daily':
        return `${m} ${h} * * *`;
      case 'weekly':
        return `${m} ${h} * * ${weekday}`;
      case 'hourly':
        return `${String(Number(hourlyMin || '0'))} * * * *`;
      case 'custom':
        return customCron.trim();
    }
  }, [preset, timeVal, weekday, hourlyMin, customCron]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !instruction.trim()) {
      onError('タイトルと実行内容を入力してください');
      return;
    }

    if (kind === 'once' && !runAtLocal) {
      onError('実行日時を指定してください');
      return;
    }
    if (kind === 'recurring' && computedCron.split(/\s+/).length !== 5) {
      onError('cron式は5つのフィールド（分 時 日 月 曜日）で入力してください');
      return;
    }

    setSaving(true);
    try {
      const isoRunAt = kind === 'once' ? new Date(runAtLocal).toISOString() : undefined;
      if (initial) {
        const patch: UpdateScheduleRequest = {
          title: title.trim(),
          instruction: instruction.trim(),
          kind,
          runAt: kind === 'once' ? isoRunAt ?? null : null,
          cronExpr: kind === 'recurring' ? computedCron : null,
          timezone: timezone.trim() || DEFAULT_SCHEDULE_TIMEZONE,
          silentIfNoChange,
          enabled,
        };
        const res = await api.updateSchedule(initial.id, patch);
        await onSaved(res.schedule, false);
      } else {
        const body: CreateScheduleRequest = {
          title: title.trim(),
          instruction: instruction.trim(),
          kind,
          ...(kind === 'once' ? { runAt: isoRunAt } : { cronExpr: computedCron }),
          timezone: timezone.trim() || DEFAULT_SCHEDULE_TIMEZONE,
          silentIfNoChange,
          enabled,
          source: 'chat',
        };
        const res = await api.createSchedule(body);
        await onSaved(res.schedule, true);
      }
    } catch (err) {
      onError(err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="animate-mio-slide-up pb-safe mio-scroll flex max-h-[92dvh] w-full max-w-lg flex-col overflow-y-auto rounded-t-[18px] border border-[var(--mio-border)] bg-[var(--mio-surface-elevated)] p-5 shadow-[var(--mio-shadow-lg)] sm:animate-mio-scale sm:rounded-[14px] sm:p-6"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
            {initial ? '予定・定期実行を編集' : '新しい予定・定期実行'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="mio-press rounded-[8px] p-1.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
            aria-label="閉じる"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              タイトル
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例: 朝のニュースまとめ"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>

          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              Mioにお願いする内容
            </label>
            <textarea
              rows={3}
              required
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="例: 気になる技術ニュースを3件だけ短くまとめて報告して"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>

          {/* Kind switch — connected segmented control */}
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              実行パターン
            </label>
            <div className="mio-segmented w-full" role="radiogroup" aria-label="実行パターン">
              {(
                [
                  { id: 'recurring', label: '定期実行' },
                  { id: 'once', label: '単発（1回のみ）' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={kind === opt.id}
                  data-active={kind === opt.id}
                  onClick={() => setKind(opt.id)}
                  className="mio-segmented-item flex-1"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {kind === 'once' ? (
            <div>
              <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
                実行日時
              </label>
              <input
                type="datetime-local"
                required
                value={runAtLocal}
                onChange={(e) => setRunAtLocal(e.target.value)}
                className="mio-num w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
              />
            </div>
          ) : (
            <div className="space-y-3 border-t border-b border-[var(--mio-border)] py-3.5">
              <div className="mio-segmented flex-wrap" role="radiogroup" aria-label="繰り返し">
                {(
                  [
                    { id: 'daily', label: '毎日' },
                    { id: 'weekly', label: '毎週' },
                    { id: 'hourly', label: '毎時' },
                    { id: 'custom', label: 'カスタム' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={preset === p.id}
                    data-active={preset === p.id}
                    onClick={() => setPreset(p.id)}
                    className="mio-segmented-item"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {(preset === 'daily' || preset === 'weekly') && (
                <div className="flex flex-wrap items-center gap-2.5">
                  {preset === 'weekly' && (
                    <select
                      value={weekday}
                      onChange={(e) => setWeekday(e.target.value)}
                      className="rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none focus:border-[var(--mio-accent)]"
                    >
                      {WEEKDAYS.map((w) => (
                        <option key={w.value} value={w.value}>
                          毎週{w.label}曜
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="time"
                    value={timeVal}
                    onChange={(e) => setTimeVal(e.target.value)}
                    className="mio-num rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none focus:border-[var(--mio-accent)]"
                  />
                </div>
              )}

              {preset === 'hourly' && (
                <div className="flex items-center gap-2 text-[13px] text-[var(--mio-text-secondary)]">
                  <span>毎時</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={hourlyMin}
                    onChange={(e) => setHourlyMin(e.target.value)}
                    className="mio-num w-20 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-1.5 text-[13px] text-[var(--mio-text)] outline-none focus:border-[var(--mio-accent)]"
                  />
                  <span>分に実行</span>
                </div>
              )}

              {preset === 'custom' && (
                <div>
                  <input
                    type="text"
                    value={customCron}
                    onChange={(e) => setCustomCron(e.target.value)}
                    placeholder="0 8 * * 1-5"
                    className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 font-mono text-[13px] text-[var(--mio-text)] outline-none focus:border-[var(--mio-accent)]"
                  />
                  <p className="mt-1 text-[12px] text-[var(--mio-text-muted)]">
                    形式: 分 時 日 月 曜日（例: 平日朝8時は <code>0 8 * * 1-5</code>）
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between text-[12px] text-[var(--mio-text-muted)]">
                <span>
                  設定: <code className="font-mono text-[var(--mio-text-secondary)]">{computedCron}</code>
                </span>
                <input
                  type="text"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-32 rounded-[6px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-2 py-0.5 text-right font-mono text-[12px] text-[var(--mio-text-secondary)]"
                  title="タイムゾーン"
                />
              </div>
            </div>
          )}

          {/* Toggles */}
          <div className="space-y-3 pt-1">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-[var(--mio-text)]">
                  変化がなければ静かに完了
                </div>
                <div className="text-[12px] text-[var(--mio-text-muted)]">
                  報告すべき変化がない場合、チャットを汚さず静かに終了します。
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={silentIfNoChange}
                onClick={() => setSilentIfNoChange((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                  silentIfNoChange ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                    silentIfNoChange ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div className="text-[13px] font-medium text-[var(--mio-text)]">
                登録後すぐに有効化する
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                onClick={() => setEnabled((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                  enabled ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                    enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </label>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="mio-press rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 py-2 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)]"
          >
            キャンセル
          </button>
          <button
            type="submit"
            disabled={saving}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-5 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {initial ? '更新する' : '登録する'}
          </button>
        </div>
      </form>
    </div>
  );
};
