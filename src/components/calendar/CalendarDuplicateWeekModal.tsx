'use client';

import { Loader2, X } from 'lucide-react';
import type { DuplicateWeekPreviewPlan } from '@/lib/services/scheduleService';
import { formatTimeInZone, getLocalDateParts } from '@/lib/time';

interface CalendarDuplicateWeekModalProps {
  open: boolean;
  duplicatePreviewPlan: DuplicateWeekPreviewPlan | null;
  timeZone: string;
  duplicateError: string | null;
  duplicatingWeek: boolean;
  onClose: () => void;
  onGoToPreviousMonth: () => void;
  onConfirm: () => void;
}

export function CalendarDuplicateWeekModal({
  open,
  duplicatePreviewPlan,
  timeZone,
  duplicateError,
  duplicatingWeek,
  onClose,
  onGoToPreviousMonth,
  onConfirm,
}: CalendarDuplicateWeekModalProps) {
  if (!open || !duplicatePreviewPlan) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-week-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-surface-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:pb-5">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 id="duplicate-week-modal-title" className="text-base font-bold text-ink">
            Duplicar semana anterior
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-ink-subtle hover:bg-slate-100 hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-3 text-xs text-ink-subtle">
          Origen: <span className="font-semibold text-ink">{duplicatePreviewPlan.sourceWeekStartDate}</span> a{' '}
          <span className="font-semibold text-ink">{duplicatePreviewPlan.sourceWeekEndDate}</span>
          {' → '}Destino:{' '}
          <span className="font-semibold text-ink">{duplicatePreviewPlan.targetWeekStartDate}</span>
        </p>

        {duplicatePreviewPlan.sourceOutsideLoadedRange ? (
          <div className="mb-4 space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <p>
              La semana anterior está fuera del mes cargado. Navega al mes anterior para verla y duplicarla completa.
            </p>
            <button
              type="button"
              onClick={onGoToPreviousMonth}
              className="inline-flex min-h-9 items-center rounded-lg border border-amber-300 bg-surface-card px-3 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
            >
              Ir al mes anterior
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-border-subtle bg-surface-muted p-2.5">
                <p className="text-ink-subtle">A copiar</p>
                <p className="text-lg font-bold tabular-nums text-ink">
                  {duplicatePreviewPlan.toInsert.length}
                </p>
              </div>
              <div className="rounded-lg border border-border-subtle bg-surface-muted p-2.5">
                <p className="text-ink-subtle">Duplicados omitidos</p>
                <p className="text-lg font-bold tabular-nums text-ink">
                  {duplicatePreviewPlan.skippedDuplicatesCount}
                </p>
              </div>
            </div>

            {duplicatePreviewPlan.truncatedByLimitCount > 0 ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Se alcanzó el límite de 100 eventos; {duplicatePreviewPlan.truncatedByLimitCount} quedaron fuera de este lote.
              </p>
            ) : null}

            {duplicatePreviewPlan.toInsert.length > 0 ? (
              <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-border-subtle p-2.5 text-xs">
                {duplicatePreviewPlan.toInsert.slice(0, 8).map((item, idx) => {
                  const d = getLocalDateParts(new Date(item.start_time), timeZone).dateStr;
                  const startLbl = formatTimeInZone(item.start_time, timeZone);
                  const endLbl = formatTimeInZone(item.end_time, timeZone);
                  return (
                    <li
                      key={`${item.calendar_id}-${item.start_time}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-md bg-surface-muted px-2 py-1.5"
                    >
                      <span className="truncate font-medium text-ink">{item.title}</span>
                      <span className="shrink-0 tabular-nums text-ink-subtle">
                        {d} · {startLbl}–{endLbl}
                      </span>
                    </li>
                  );
                })}
                {duplicatePreviewPlan.toInsert.length > 8 ? (
                  <li className="pt-1 text-center text-[11px] text-ink-subtle">
                    y {duplicatePreviewPlan.toInsert.length - 8} eventos más…
                  </li>
                ) : null}
              </ul>
            ) : (
              <p className="rounded-lg border border-border-subtle bg-surface-muted px-3 py-2.5 text-xs text-ink-subtle">
                No hay eventos nuevos para copiar en esta semana.
              </p>
            )}
          </div>
        )}

        {duplicateError ? (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {duplicateError}
          </div>
        ) : null}

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={duplicatingWeek}
            className="inline-flex min-h-10 items-center rounded-lg border border-border-subtle bg-surface-card px-3.5 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={
              duplicatingWeek ||
              duplicatePreviewPlan.sourceOutsideLoadedRange ||
              duplicatePreviewPlan.toInsert.length === 0
            }
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
          >
            {duplicatingWeek ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Confirmar duplicación
          </button>
        </div>
      </div>
    </div>
  );
}
