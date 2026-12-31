'use client';

import { Loader2 } from 'lucide-react';

interface OvertimeVoidModalProps {
  /** Identificador del registro que se va a anular. */
  entryId: string;
  /** Motivo de anulación introducido por el usuario. */
  voidReason: string;
  /** Indica si la anulación está en curso. */
  busy: boolean;
  /** Actualiza el motivo de anulación. */
  onReasonChange: (value: string) => void;
  /** Confirma la anulación auditable. */
  onConfirm: () => void;
  /** Cancela y cierra el panel de anulación. */
  onCancel: () => void;
}

/**
 * Panel de anulación auditable con motivo obligatorio para registros de horas extras.
 */
export function OvertimeVoidModal({
  entryId,
  voidReason,
  busy,
  onReasonChange,
  onConfirm,
  onCancel,
}: OvertimeVoidModalProps) {
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-rose-200 bg-rose-50/70 p-3">
      <label
        htmlFor={`void-reason-${entryId}`}
        className="block text-xs font-semibold text-rose-900"
      >
        Anular con motivo (mínimo 3 caracteres)
      </label>
      <input
        id={`void-reason-${entryId}`}
        type="text"
        maxLength={300}
        value={voidReason}
        onChange={(e) => onReasonChange(e.target.value)}
        placeholder="Ej: Registro duplicado tras ajuste de cuadrante"
        className="min-h-11 w-full rounded-lg border border-rose-200 bg-surface-card px-3 text-base text-ink outline-none focus:border-rose-500 sm:text-sm"
      />
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-rose-700 px-3 text-xs font-semibold text-white transition hover:bg-rose-800 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Confirmar anulación
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="inline-flex min-h-10 items-center rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink-muted hover:bg-surface-muted"
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}
