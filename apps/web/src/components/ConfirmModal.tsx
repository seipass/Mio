import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'キャンセル',
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mio-confirm-title"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="animate-mio-scale w-full max-w-md rounded-[14px] border border-[var(--mio-border)] bg-[var(--mio-surface-elevated)] p-6 shadow-[var(--mio-shadow-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {tone === 'danger' && (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--mio-danger)]" />
            )}
            <div>
              <h2
                id="mio-confirm-title"
                className="text-[18px] font-semibold tracking-[-0.02em] leading-snug text-[var(--mio-text)]"
              >
                {title}
              </h2>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--mio-text-secondary)]">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="mio-press rounded-[8px] p-1 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="mio-press rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 py-2 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={
              tone === 'danger'
                ? 'mio-press rounded-[10px] bg-[var(--mio-danger)] px-4 py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-60'
                : 'mio-press rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-60'
            }
          >
            {busy ? '処理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
