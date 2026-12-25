import React, { useState } from 'react';
import {
  Loader2,
  Square,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Laptop,
  Globe,
  Clock,
  PauseCircle,
} from 'lucide-react';
import type { ActiveTaskKind, ActiveTaskStatus, TaskId } from '@mio/shared';

interface TaskStatusPillProps {
  tasks: ActiveTaskStatus[];
  onCancel: (taskId: TaskId) => void;
}

function getKindIcon(kind?: ActiveTaskKind) {
  switch (kind) {
    case 'space':
      return LayoutGrid;
    case 'pc':
      return Laptop;
    case 'browser':
      return Globe;
    case 'trigger':
      return Clock;
    default:
      return null;
  }
}

/**
 * Subtle, calm natural-language working indicator shown in the corner/header.
 * NEVER displays tool calls, JSON, command logs, or subagent IDs.
 */
export const TaskStatusPill: React.FC<TaskStatusPillProps> = ({ tasks, onCancel }) => {
  const [expanded, setExpanded] = useState(false);

  const visibleTasks = tasks.filter(
    (t) => t.status === 'running' || t.status === 'waiting_user' || t.status === 'cancelling'
  );

  if (visibleTasks.length === 0) return null;

  const primary = visibleTasks[0];
  if (!primary) return null;

  const hasMultiple = visibleTasks.length > 1;
  const PrimaryKindIcon = getKindIcon(primary.kind);

  return (
    <div className="relative z-20">
      <div className="animate-mio-fade flex items-center gap-2 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] py-1 pr-1.5 pl-2.5 text-[13px] text-[var(--mio-text-secondary)]">
        {primary.status === 'waiting_user' ? (
          <PauseCircle className="h-3.5 w-3.5 shrink-0 text-[var(--mio-warning)]" />
        ) : (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--mio-accent)]" />
        )}
        {PrimaryKindIcon && (
          <PrimaryKindIcon className="h-3.5 w-3.5 shrink-0 text-[var(--mio-text-muted)]" />
        )}
        <span className="max-w-[170px] truncate font-medium text-[var(--mio-text)] sm:max-w-[230px]">
          {primary.status === 'cancelling' ? '中止しています…' : primary.label}
        </span>

        {hasMultiple ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="mio-press mio-num inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--mio-surface-muted)] px-2 py-0.5 text-[12px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-hover)] hover:text-[var(--mio-text)]"
          >
            他{visibleTasks.length - 1}件
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        ) : (
          primary.cancellable &&
          primary.status !== 'cancelling' && (
            <button
              type="button"
              onClick={() => onCancel(primary.id)}
              className="mio-press inline-flex items-center gap-1 rounded-[6px] bg-[var(--mio-surface-muted)] px-2 py-0.5 text-[12px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
              title="この作業を中止"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              中止
            </button>
          )
        )}
      </div>

      {hasMultiple && expanded && (
        <div className="animate-mio-popover origin-top-right absolute right-0 mt-2 w-72 overflow-hidden rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-surface-elevated)] shadow-[var(--mio-shadow-md)]">
          <div className="mio-num border-b border-[var(--mio-border)] px-3.5 py-2 text-[12px] font-medium text-[var(--mio-text-muted)]">
            進行中の作業（{visibleTasks.length}）
          </div>
          <div className="divide-y divide-[var(--mio-border)]">
            {visibleTasks.map((task) => {
              const KindIcon = getKindIcon(task.kind);
              return (
                <div
                  key={task.id}
                  className="flex items-center gap-2 px-3.5 py-2.5 text-[13px] transition-colors duration-150 ease-[var(--mio-ease-out)] hover:bg-[var(--mio-bg)]"
                >
                  {task.status === 'waiting_user' ? (
                    <PauseCircle className="h-3.5 w-3.5 shrink-0 text-[var(--mio-warning)]" />
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--mio-accent)]" />
                  )}
                  {KindIcon && (
                    <KindIcon className="h-3.5 w-3.5 shrink-0 text-[var(--mio-text-muted)]" />
                  )}
                  <span className="flex-1 truncate text-[var(--mio-text)]">
                    {task.status === 'cancelling' ? '中止しています…' : task.label}
                  </span>
                  {task.cancellable && task.status !== 'cancelling' && (
                    <button
                      type="button"
                      onClick={() => onCancel(task.id)}
                      className="mio-press shrink-0 rounded-[6px] px-2 py-0.5 text-[12px] font-medium text-[var(--mio-text-muted)] hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
                    >
                      中止
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
