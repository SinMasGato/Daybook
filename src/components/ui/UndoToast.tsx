'use client';

import { RotateCcw, X } from 'lucide-react';

interface UndoToastProps {
  message: string;
  onUndo: () => void | Promise<void>;
  onDismiss: () => void;
  undoLabel?: string;
  busy?: boolean;
}

/**
 * Toast flotante accesible para deshacer borrados recientes durante 5 segundos.
 */
export function UndoToast({
  message,
  onUndo,
  onDismiss,
  undoLabel = 'Deshacer',
  busy = false,
}: UndoToastProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-sm items-center justify-between gap-3 rounded-xl border border-border-subtle bg-[#0F172A] px-4 py-3 text-xs font-medium text-white shadow-lg lg:bottom-6 dark:bg-surface-card dark:text-ink"
    >
      <span className="truncate">{message}</span>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onUndo}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1.5 font-semibold text-white transition hover:bg-white/25 disabled:opacity-50 dark:bg-brand-primary dark:text-slate-950 dark:hover:opacity-90"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {undoLabel}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          disabled={busy}
          aria-label="Cerrar aviso"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/75 transition hover:bg-white/10 hover:text-white disabled:opacity-50 dark:text-ink-subtle dark:hover:bg-surface-muted dark:hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
