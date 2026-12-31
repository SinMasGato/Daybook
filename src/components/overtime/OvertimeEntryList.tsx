'use client';

import { Ban, CheckCircle2, Clock, Loader2, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { OvertimeVoidModal } from '@/components/overtime/OvertimeVoidModal';
import { formatPayrollPeriodLabel, type WorkEventOption } from '@/lib/services/overtimeService';
import { formatMinutesToHoursMinutes, formatShortDateEs, formatTimeInZone } from '@/lib/time';
import type { Database } from '@/types/database';

type OvertimeRow = Database['public']['Tables']['overtime_entries']['Row'];
type OvertimeStatusFilter = 'all' | 'pending' | 'approved' | 'rejected' | 'voided';

interface OvertimeEntryListProps {
  /** Registros filtrados visibles en el historial. */
  displayedEntries: OvertimeRow[];
  /** Copia de seguridad temporal para deshacer el último borrado. */
  deletedBackup: OvertimeRow[];
  /** Indica si se está restaurando el borrado. */
  restoring: boolean;
  /** Identificadores seleccionados para borrado en bloque. */
  selectedIds: string[];
  /** Indica si todos los registros visibles están seleccionados. */
  allSelected: boolean;
  /** Indica si el borrado en bloque está en curso. */
  deletingBulk: boolean;
  /** Identificadores de registros expandidos para ver notas completas. */
  expandedIds: string[];
  /** Filtro de estado activo. */
  statusFilter: OvertimeStatusFilter;
  /** Filtro de periodo/mes activo. */
  monthFilter: string;
  /** Periodos disponibles en el selector de mes. */
  availableMonths: string[];
  /** Día de corte de nómina configurado. */
  payrollCutoffDay: number;
  /** Mapa rápido de turnos laborales por ID. */
  workEventMap: Map<string, WorkEventOption>;
  /** Zona horaria del usuario. */
  timeZone: string;
  /** ID del registro cuya verificación de nómina está en curso. */
  verifyingId: string | null;
  /** ID del registro con el panel de anulación abierto. */
  voidingEntryId: string | null;
  /** Motivo de anulación actual. */
  voidReason: string;
  /** Indica si la anulación está en curso. */
  voidBusy: boolean;
  /** Registros restantes por paginar. */
  remainingCount: number;
  /** Tamaño de página para el botón de cargar más. */
  pageSize: number;
  /** Indica si se están cargando más registros. */
  loadingMore: boolean;
  onUndoDelete: () => void;
  onToggleSelectAll: () => void;
  onToggleSelectOne: (id: string) => void;
  onToggleExpandOne: (id: string) => void;
  onStatusFilterChange: (value: OvertimeStatusFilter) => void;
  onMonthFilterChange: (value: string) => void;
  onBulkDelete: () => void;
  onTogglePayrollVerified: (entry: OvertimeRow) => void;
  onEditEntry: (entry: OvertimeRow) => void;
  onDeleteEntry: (entry: OvertimeRow) => void;
  onToggleVoiding: (entryId: string | null) => void;
  onVoidReasonChange: (value: string) => void;
  onVoidConfirm: (entry: OvertimeRow) => void;
  onLoadMore: () => void;
}

/**
 * Listado de historial de horas extras con filtros, selección múltiple,
 * barra de deshacer borrado, anulación auditable y paginación.
 */
export function OvertimeEntryList({
  displayedEntries,
  deletedBackup,
  restoring,
  selectedIds,
  allSelected,
  deletingBulk,
  expandedIds,
  statusFilter,
  monthFilter,
  availableMonths,
  payrollCutoffDay,
  workEventMap,
  timeZone,
  verifyingId,
  voidingEntryId,
  voidReason,
  voidBusy,
  remainingCount,
  pageSize,
  loadingMore,
  onUndoDelete,
  onToggleSelectAll,
  onToggleSelectOne,
  onToggleExpandOne,
  onStatusFilterChange,
  onMonthFilterChange,
  onBulkDelete,
  onTogglePayrollVerified,
  onEditEntry,
  onDeleteEntry,
  onToggleVoiding,
  onVoidReasonChange,
  onVoidConfirm,
  onLoadMore,
}: OvertimeEntryListProps) {
  return (
    <>
      {deletedBackup.length > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-xs"
        >
          <span className="tabular-nums">
            {deletedBackup.length === 1
              ? `Registro eliminado (${formatMinutesToHoursMinutes(deletedBackup[0].minutes)}).`
              : `${deletedBackup.length} registros eliminados.`}
          </span>
          <button
            type="button"
            onClick={onUndoDelete}
            disabled={restoring}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-900 px-3 text-xs font-semibold text-white transition active:scale-[0.98] hover:bg-amber-800 disabled:opacity-50"
          >
            {restoring ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            Deshacer
          </button>
        </div>
      ) : null}

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <h2 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
              Historial
            </h2>
            {displayedEntries.length > 0 && statusFilter !== 'voided' ? (
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-[#6B7280]">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={onToggleSelectAll}
                  className="h-4 w-4 rounded border-stone-300 text-[#2D6A4F]"
                />
                Seleccionar todo
              </label>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <select
              aria-label="Filtrar por estado"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value as OvertimeStatusFilter)}
              className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-base font-medium text-ink outline-none focus:border-[#1E3A8A] sm:text-xs"
            >
              <option value="all">Todos</option>
              <option value="pending">Pendientes</option>
              <option value="approved">Aprobadas</option>
              <option value="rejected">Rechazadas</option>
              <option value="voided">Anuladas</option>
            </select>

            <select
              aria-label="Filtrar por mes"
              value={monthFilter}
              onChange={(e) => onMonthFilterChange(e.target.value)}
              className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-base font-medium text-ink outline-none focus:border-[#1E3A8A] sm:text-xs"
            >
              <option value="">Todos los meses</option>
              {availableMonths.map((month) => (
                <option key={month} value={month}>
                  {formatPayrollPeriodLabel(month, payrollCutoffDay)}
                </option>
              ))}
            </select>
          </div>

          {selectedIds.length > 0 ? (
            <button
              type="button"
              onClick={onBulkDelete}
              disabled={deletingBulk}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white shadow-xs transition active:scale-[0.98] hover:bg-rose-700 disabled:opacity-50"
            >
              {deletingBulk ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Eliminar seleccionados ({selectedIds.length})
            </button>
          ) : null}
        </div>

        {displayedEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-surface-card px-4 py-10 text-center">
            <Clock className="mb-2 h-8 w-8 text-stone-300" />
            <p className="text-sm font-medium text-[#1C1917]">Sin movimientos todavía</p>
            <p className="mt-1 text-xs text-[#6B7280]">
              Usa &ldquo;Añadir extras&rdquo; para apuntar tus primeras horas.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-2">
              {displayedEntries.map((entry) => {
                const isEarned = entry.entry_type === 'earned';
                const isVoided = Boolean(entry.voided_at);
                const requiresVoidReason =
                  !isVoided &&
                  (entry.organization_id != null ||
                    (entry.status != null && entry.status !== 'pending'));
                const effectiveStatus = entry.status ?? 'approved';
                const linkedEvent = entry.event_id ? workEventMap.get(entry.event_id) : null;
                const isSelected = selectedIds.includes(entry.id);
                const isExpanded = expandedIds.includes(entry.id);
                const isVoidingThis = voidingEntryId === entry.id;
                const formattedDate = formatShortDateEs(entry.entry_date);

                return (
                  <li
                    key={entry.id}
                    className={`rounded-xl border px-3 py-3 shadow-xs transition ${
                      isVoided
                        ? 'border-border-subtle bg-surface-muted opacity-80'
                        : isSelected
                          ? 'border-[#1E3A8A]/40 bg-surface-muted'
                          : 'border-border-subtle bg-surface-card'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        {!isVoided ? (
                          <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => onToggleSelectOne(entry.id)}
                              aria-label={`Seleccionar registro ${formattedDate}`}
                              className="h-4 w-4 rounded border-slate-300 text-ink"
                            />
                          </label>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onToggleExpandOne(entry.id)}
                          aria-expanded={isExpanded}
                          className="min-w-0 flex-1 py-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                                isVoided
                                  ? 'bg-slate-200 text-slate-600 line-through'
                                  : isEarned
                                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                                    : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/80'
                              }`}
                            >
                              {isEarned ? '+' : '-'}
                              {formatMinutesToHoursMinutes(entry.minutes)}
                            </span>
                            <span className="text-xs font-medium tabular-nums text-ink-muted">
                              {formattedDate}
                            </span>
                            {isVoided ? (
                              <span className="inline-flex items-center rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                Anulada
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                  effectiveStatus === 'pending'
                                    ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                                    : effectiveStatus === 'rejected'
                                      ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                                      : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                }`}
                              >
                                {effectiveStatus === 'pending'
                                  ? 'Pendiente'
                                  : effectiveStatus === 'rejected'
                                    ? 'Rechazada'
                                    : 'Aprobada'}
                              </span>
                            )}
                            {isEarned && entry.compensation_mode === 'paid' ? (
                              <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-brand-primary ring-1 ring-blue-200">
                                Abonada
                              </span>
                            ) : null}
                            {!isVoided &&
                            effectiveStatus !== 'rejected' &&
                            isEarned &&
                            entry.compensation_mode === 'paid' ? (
                              <button
                                type="button"
                                disabled={verifyingId === entry.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTogglePayrollVerified(entry);
                                }}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                                  entry.payroll_verified === true
                                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100'
                                    : 'bg-slate-100 text-slate-700 ring-1 ring-slate-200 hover:bg-slate-200'
                                }`}
                              >
                                {verifyingId === entry.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3" />
                                )}
                                {entry.payroll_verified === true
                                  ? 'Verificado en nómina'
                                  : 'Marcar verificada'}
                              </button>
                            ) : null}
                          </div>
                          {linkedEvent ? (
                            <p className="mt-0.5 text-xs tabular-nums text-ink-subtle">
                              {linkedEvent.title} ·{' '}
                              {formatTimeInZone(linkedEvent.start_time, timeZone)} -{' '}
                              {formatTimeInZone(linkedEvent.end_time, timeZone)}
                            </p>
                          ) : null}
                          {entry.void_reason ? (
                            <p className="mt-1 text-xs text-slate-600">
                              Motivo de anulación: {entry.void_reason}
                            </p>
                          ) : null}
                          {entry.notes ? (
                            <p
                              className={`mt-1 text-xs text-ink-muted ${
                                isExpanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-1'
                              }`}
                            >
                              {entry.notes}
                            </p>
                          ) : null}
                        </button>
                      </div>

                      {!isVoided ? (
                        <div className="flex items-center gap-0.5">
                          {!requiresVoidReason ? (
                            <button
                              type="button"
                              onClick={() => onEditEntry(entry)}
                              aria-label="Editar registro"
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-[#1C1917]"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          ) : null}
                          {requiresVoidReason ? (
                            <button
                              type="button"
                              onClick={() => onToggleVoiding(isVoidingThis ? null : entry.id)}
                              aria-label="Anular con motivo"
                              title="Anular con motivo"
                              className="inline-flex h-11 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Anular</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onDeleteEntry(entry)}
                              aria-label="Borrar registro"
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 transition hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>

                    {isVoidingThis ? (
                      <OvertimeVoidModal
                        entryId={entry.id}
                        voidReason={voidReason}
                        busy={voidBusy}
                        onReasonChange={onVoidReasonChange}
                        onConfirm={() => onVoidConfirm(entry)}
                        onCancel={() => onToggleVoiding(null)}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {remainingCount > 0 ? (
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border-subtle bg-surface-card px-4 text-xs font-semibold text-ink shadow-xs transition hover:bg-surface-muted disabled:opacity-60"
              >
                {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Cargar {Math.min(pageSize, remainingCount)} más (quedan {remainingCount})
              </button>
            ) : null}
          </div>
        )}
      </div>
    </>
  );
}
