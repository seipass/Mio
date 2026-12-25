import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

interface ToastContainerProps {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ items, onDismiss }) => {
  if (items.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-20 z-50 flex flex-col gap-2 lg:bottom-5"
      aria-live="polite"
    >
      {items.map((item) => {
        const icon =
          item.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--mio-success)]" />
          ) : item.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-[var(--mio-danger)]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[var(--mio-accent)]" />
          );

        return (
          <div
            key={item.id}
            className="animate-mio-fade pointer-events-auto flex max-w-xs items-center gap-2.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface-elevated)] px-3.5 py-2.5 text-[13px] text-[var(--mio-text)] shadow-[var(--mio-shadow-md)]"
          >
            {icon}
            <span className="flex-1 leading-snug">{item.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              className="mio-press rounded-[6px] p-0.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
              aria-label="閉じる"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
