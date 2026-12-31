'use client';

import { Loader2 } from 'lucide-react';

interface OvertimePayrollSettingsModalProps {
  /** Día de corte de nómina (1-28) en edición. */
  cutoffInput: string;
  /** Tarifa bruta orientativa (€/h) en edición. */
  rateInput: string;
  /** Indica si se están guardando los ajustes. */
  saving: boolean;
  /** Mensaje de estado o confirmación tras guardar. */
  notice: string | null;
  /** Actualiza el día de corte. */
  onCutoffChange: (value: string) => void;
  /** Actualiza la tarifa por hora. */
  onRateChange: (value: string) => void;
  /** Guarda los ajustes de nómina. */
  onSave: () => void;
}

/**
 * Panel de configuración de día de corte de nómina y tarifa bruta orientativa.
 */
export function OvertimePayrollSettingsModal({
  cutoffInput,
  rateInput,
  saving,
  notice,
  onCutoffChange,
  onRateChange,
  onSave,
}: OvertimePayrollSettingsModalProps) {
  return (
    <div className="mt-3 rounded-lg border border-border-subtle bg-[#FAF8F5] p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
        <div>
          <label
            htmlFor="ot-payroll-cutoff-day"
            className="mb-1 block text-xs font-semibold text-ink-muted"
          >
            Día de corte de nómina (1-28)
          </label>
          <input
            id="ot-payroll-cutoff-day"
            type="number"
            min={1}
            max={28}
            value={cutoffInput}
            onChange={(e) => onCutoffChange(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-sm tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
          />
        </div>
        <div>
          <label
            htmlFor="ot-hourly-rate"
            className="mb-1 block text-xs font-semibold text-ink-muted"
          >
            Tarifa bruta orientativa (€/h)
          </label>
          <input
            id="ot-hourly-rate"
            type="number"
            min={0}
            max={10000}
            step="0.01"
            value={rateInput}
            onChange={(e) => onRateChange(e.target.value)}
            placeholder="Opcional"
            className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-sm tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
          />
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={onSave}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Guardar ajustes
        </button>
      </div>
      {notice ? <p className="mt-2 text-xs font-medium text-brand-primary">{notice}</p> : null}
    </div>
  );
}
