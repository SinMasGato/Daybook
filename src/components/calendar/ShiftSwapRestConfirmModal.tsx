'use client';

import { AlertTriangle } from 'lucide-react';
import type { RestViolationAlert } from '@/lib/services/scheduleService';

interface ShiftSwapRestConfirmModalProps {
  open: boolean;
  summary: string;
  alerts: RestViolationAlert[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ShiftSwapRestConfirmModal({
  open,
  summary,
  alerts,
  busy,
  onCancel,
  onConfirm,
}: ShiftSwapRestConfirmModalProps) {
  if (!open) return null;

  const hasCritical = alerts.some((a) => a.severity === 'critical');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="swap-rest-confirm-title"
    >
      <div className="w-full max-w-md rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 rounded-full p-2 ${
              hasCritical ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
            }`}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id="swap-rest-confirm-title" className="text-base font-semibold text-slate-900">
              Aviso de descanso mínimo
            </h3>
            <p className="mt-1.5 text-sm text-slate-700">{summary}</p>
            <p className="mt-2 text-xs text-slate-500">
              Severidad: {hasCritical ? 'Crítica' : 'Advertencia'}. ¿Quieres aceptar el intercambio igualmente?
            </p>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-surface-muted disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium text-white disabled:opacity-50 ${
              hasCritical
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            Aceptar igualmente
          </button>
        </div>
      </div>
    </div>
  );
}
