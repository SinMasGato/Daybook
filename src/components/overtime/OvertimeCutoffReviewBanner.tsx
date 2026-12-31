'use client';

import { FileText, Loader2 } from 'lucide-react';

interface OvertimeCutoffReviewBannerProps {
  /** Periodo de corte activo o filtrado (YYYY-MM). */
  periodLabel: string;
  /** Número de registros pendientes de verificar en el periodo. */
  pendingCount: number;
  /** Indica si la verificación en lote está en curso. */
  verifying: boolean;
  /** Indica si se puede exportar PDF del periodo. */
  canExportPdf: boolean;
  /** Acción para marcar el periodo como verificado. */
  onVerifyPeriod: () => void;
  /** Acción para exportar el PDF del periodo. */
  onExportPdf: () => void;
}

/**
 * Banner de revisión mensual de cierre de nómina con verificación en lote.
 */
export function OvertimeCutoffReviewBanner({
  periodLabel,
  pendingCount,
  verifying,
  canExportPdf,
  onVerifyPeriod,
  onExportPdf,
}: OvertimeCutoffReviewBannerProps) {
  return (
    <div
      data-testid="payroll-cutoff-review-banner"
      className="rounded-xl border border-amber-200 bg-amber-50/90 p-4 shadow-xs"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-amber-950">
            Revisión de cierre mensual ({periodLabel})
          </h2>
          <p className="mt-0.5 text-xs text-amber-900">
            {pendingCount === 0
              ? 'Todos los registros activos de este periodo están verificados en nómina.'
              : pendingCount === 1
                ? 'Tienes 1 registro pendiente de verificar en este periodo.'
                : `Tienes ${pendingCount} registros pendientes de verificar en este periodo.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pendingCount > 0 ? (
            <button
              type="button"
              disabled={verifying}
              onClick={onVerifyPeriod}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-800 disabled:opacity-50"
            >
              {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Marcar periodo como verificado
            </button>
          ) : null}
          {canExportPdf ? (
            <button
              type="button"
              onClick={onExportPdf}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-surface-card px-3 py-1.5 text-xs font-semibold text-amber-950 transition hover:bg-amber-100"
            >
              <FileText className="h-3.5 w-3.5" />
              Exportar PDF del periodo
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
