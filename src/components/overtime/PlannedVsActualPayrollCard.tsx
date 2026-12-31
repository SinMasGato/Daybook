import {
  formatMinutesAsWorkdaysLabel,
  type PeriodPlannedVsActualPayroll,
} from '@/lib/services/overtimeService';
import { formatMinutesToHoursMinutes, formatShortDateEs } from '@/lib/time';

interface PlannedVsActualPayrollCardProps {
  summary: PeriodPlannedVsActualPayroll | null | undefined;
  weeklyContractHours?: number | null;
}

function formatEurFromCents(cents: number): string {
  return (cents / 100).toLocaleString('es-ES', {
    style: 'currency',
    currency: 'EUR',
  });
}

function formatSignedMinutes(minutes: number): string {
  if (minutes === 0) return '0m';
  const prefix = minutes > 0 ? '+' : '-';
  return `${prefix}${formatMinutesToHoursMinutes(Math.abs(minutes))}`;
}

/**
 * Tarjeta comparativa del ciclo de nómina activo: contrato prorrateado,
 * horas planificadas netas, fichadas reales netas y bolsa/extra del periodo.
 */
export function PlannedVsActualPayrollCard({
  summary,
  weeklyContractHours = null,
}: PlannedVsActualPayrollCardProps) {
  if (!summary) return null;

  return (
    <section
      aria-label="Resumen unificado del ciclo de nómina"
      className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
            Ciclo de nómina activo
          </p>
          <h2 className="text-base font-bold text-ink capitalize">{summary.periodLabel}</h2>
        </div>
        <p className="text-xs font-medium tabular-nums text-ink-muted">
          {formatShortDateEs(summary.periodStartDate)} – {formatShortDateEs(summary.periodEndDate)}{' '}
          ({summary.periodDays} días)
        </p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
          <p className="text-[11px] font-semibold text-ink-subtle">Contrato prorrateado</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-ink">
            {summary.contractMinutes !== null
              ? formatMinutesToHoursMinutes(summary.contractMinutes)
              : 'Sin jornada asignada'}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">Según días del periodo</p>
        </div>

        <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
          <p className="text-[11px] font-semibold text-ink-subtle">Planificado neto</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-ink">
            {formatMinutesToHoursMinutes(summary.plannedMinutes)}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted">Descuenta pausas</p>
        </div>

        <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
          <p className="text-[11px] font-semibold text-ink-subtle">Fichado real neto</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-ink">
            {formatMinutesToHoursMinutes(summary.actualClockedMinutes)}
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-ink-muted">
            Diferencial: {formatSignedMinutes(summary.deltaActualVsPlannedMinutes)}
          </p>
        </div>

        <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
          <p className="text-[11px] font-semibold text-ink-subtle">Bolsa y extra del periodo</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-ink">
            {formatSignedMinutes(summary.netOvertimeMinutes)}
          </p>
          {formatMinutesAsWorkdaysLabel(summary.netOvertimeMinutes, weeklyContractHours) ? (
            <p className="mt-0.5 text-[11px] tabular-nums text-ink-subtle">
              {formatMinutesAsWorkdaysLabel(summary.netOvertimeMinutes, weeklyContractHours)}
            </p>
          ) : null}
          <p className="mt-0.5 text-[11px] tabular-nums text-ink-muted">
            Aprobadas: {formatMinutesToHoursMinutes(summary.earnedApprovedMinutes)} · Pend.:{' '}
            {formatMinutesToHoursMinutes(summary.earnedPendingMinutes)} · Disfr.:{' '}
            {formatMinutesToHoursMinutes(summary.usedMinutes)}
          </p>
          {summary.estimatedOvertimeGrossPayCents !== null ? (
            <p className="mt-1 text-[11px] font-semibold tabular-nums text-brand-primary">
              Extra abonable est.: {formatEurFromCents(summary.estimatedOvertimeGrossPayCents)}
            </p>
          ) : null}
        </div>
      </div>

      {summary.sickLeaveDays > 0 || summary.justifiedAbsenceDays > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-border-subtle bg-surface-muted px-3.5 py-2 text-xs text-ink-muted">
          {summary.effectiveContractMinutes !== null ? (
            <span>
              <strong className="font-semibold text-ink">Contrato efectivo:</strong>{' '}
              {formatMinutesToHoursMinutes(summary.effectiveContractMinutes)}
            </span>
          ) : null}
          {summary.sickLeaveDays > 0 ? (
            <span>
              <strong className="font-semibold text-ink">Bajas:</strong> {summary.sickLeaveDays} d ·{' '}
              {formatMinutesToHoursMinutes(summary.sickLeaveMinutes)}
            </span>
          ) : null}
          {summary.justifiedAbsenceDays > 0 ? (
            <span>
              <strong className="font-semibold text-ink">Ausencias justificadas:</strong>{' '}
              {summary.justifiedAbsenceDays} d ·{' '}
              {formatMinutesToHoursMinutes(summary.justifiedAbsenceMinutes)}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
