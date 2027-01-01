'use client';

import type { Dispatch, SetStateAction } from 'react';
import { Trash2 } from 'lucide-react';
import { formatMinutesToHoursMinutes } from '@/lib/time';
import type { ParseMode } from '@/lib/ai/schemas';
import type { Database } from '@/types/database';
import {
  CONFIDENCE_LABELS,
  type EditableDocumentCalendarRow,
  type EditableDocumentNoteRow,
  type EditableMedicationRow,
  type EditableOvertimeRow,
  type EditableScheduleRow,
  type ParsedTargetBucket,
  type ScheduleImportDiffResult,
  type ScheduleSaveStrategy,
} from '@/components/importer/importerUtils';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

export interface ImporterPreviewListsProps {
  mode: ParseMode;
  scheduleRows: EditableScheduleRow[];
  setScheduleRows: Dispatch<SetStateAction<EditableScheduleRow[]>>;
  parsedTarget: ParsedTargetBucket;
  targetDestinationLabel: string;
  compatibleCalendars: CalendarRow[];
  existingScheduleCount: number;
  scheduleSaveStrategy: ScheduleSaveStrategy;
  setScheduleSaveStrategy: Dispatch<SetStateAction<ScheduleSaveStrategy>>;
  scheduleDiff: ScheduleImportDiffResult;
  deleteRemovedCandidates: boolean;
  setDeleteRemovedCandidates: Dispatch<SetStateAction<boolean>>;
  detectedPersons: string[];
  overtimeRows: EditableOvertimeRow[];
  setOvertimeRows: Dispatch<SetStateAction<EditableOvertimeRow[]>>;
  selectedOvertimeNetMinutes: number;
  selectedOvertimeCount: number;
  duplicateCount: number;
  medRows: EditableMedicationRow[];
  setMedRows: Dispatch<SetStateAction<EditableMedicationRow[]>>;
  documentCalendarRows?: EditableDocumentCalendarRow[];
  setDocumentCalendarRows?: Dispatch<SetStateAction<EditableDocumentCalendarRow[]>>;
  documentNoteRows?: EditableDocumentNoteRow[];
  setDocumentNoteRows?: Dispatch<SetStateAction<EditableDocumentNoteRow[]>>;
}

export function ImporterPreviewLists({
  mode,
  scheduleRows,
  setScheduleRows,
  parsedTarget,
  targetDestinationLabel,
  compatibleCalendars,
  existingScheduleCount,
  scheduleSaveStrategy,
  setScheduleSaveStrategy,
  scheduleDiff,
  deleteRemovedCandidates,
  setDeleteRemovedCandidates,
  detectedPersons,
  overtimeRows,
  setOvertimeRows,
  selectedOvertimeNetMinutes,
  selectedOvertimeCount,
  duplicateCount,
  medRows,
  setMedRows,
  documentCalendarRows = [],
  setDocumentCalendarRows,
  documentNoteRows = [],
  setDocumentNoteRows,
}: ImporterPreviewListsProps) {
  return (
    <>
            {mode === 'schedule' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-muted px-3 py-2 text-xs">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
                      parsedTarget.kind === 'own_personal'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
                        : 'bg-blue-50 text-brand-primary dark:bg-blue-500/10'
                    }`}
                  >
                    Destino: {targetDestinationLabel}
                  </span>
                  <span className="text-ink-subtle">
                    {compatibleCalendars.length === 0
                      ? 'Se creará el calendario automáticamente al guardar.'
                      : `${compatibleCalendars.length} ${compatibleCalendars.length === 1 ? 'calendario compatible' : 'calendarios compatibles'}`}
                  </span>
                </div>
                {scheduleRows.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                      +{scheduleDiff.counts.added} nuevos
                    </span>
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                      ~{scheduleDiff.counts.changed} cambios
                    </span>
                    <span className="rounded-full border border-border-subtle bg-slate-100 px-2.5 py-0.5 text-slate-700">
                      ={scheduleDiff.counts.unchanged} iguales
                    </span>
                    <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                      -{scheduleDiff.counts.removed} posibles bajas
                    </span>
                  </div>
                ) : null}

                {existingScheduleCount > 0 ? (
                  <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    <p className="font-semibold">
                      Ya hay {existingScheduleCount}{' '}
                      {existingScheduleCount === 1 ? 'turno' : 'turnos'} en estas fechas: elige
                      cómo guardar
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setScheduleSaveStrategy('apply_diff')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          scheduleSaveStrategy === 'apply_diff'
                            ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                            : 'border-amber-300 bg-surface-card text-amber-900'
                        }`}
                      >
                        Aplicar cambios (diff)
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleSaveStrategy('skip_duplicates')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          scheduleSaveStrategy === 'skip_duplicates'
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-amber-300 bg-surface-card text-amber-900'
                        }`}
                      >
                        Añadir solo los nuevos (omitir duplicados)
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleSaveStrategy('replace')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          scheduleSaveStrategy === 'replace'
                            ? 'border-rose-600 bg-rose-600 text-white'
                            : 'border-amber-300 bg-surface-card text-amber-900'
                        }`}
                      >
                        Reemplazar los de esos días
                      </button>
                    </div>
                  </div>
                ) : null}

                {scheduleSaveStrategy === 'apply_diff' && scheduleDiff.removedCandidates.length > 0 ? (
                  <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={deleteRemovedCandidates}
                        onChange={(e) => setDeleteRemovedCandidates(e.target.checked)}
                        className="h-4 w-4 rounded border-rose-300 text-rose-600"
                      />
                      Eliminar {scheduleDiff.removedCandidates.length}{' '}
                      {scheduleDiff.removedCandidates.length === 1 ? 'baja detectada' : 'bajas detectadas'}
                    </label>
                    <ul className="max-h-28 space-y-0.5 overflow-y-auto pl-6 text-[11px] text-rose-800">
                      {scheduleDiff.removedCandidates.slice(0, 6).map((item) => (
                        <li key={item.id} className="truncate tabular-nums">
                          {item.label}
                        </li>
                      ))}
                      {scheduleDiff.removedCandidates.length > 6 ? (
                        <li className="italic">
                          y {scheduleDiff.removedCandidates.length - 6} más…
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}

                {detectedPersons.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-card px-3 py-2">
                    <span className="mr-1 text-xs font-semibold text-ink-subtle">Personas:</span>
                    <button
                      type="button"
                      onClick={() =>
                        setScheduleRows((prev) => prev.map((item) => ({ ...item, selected: true })))
                      }
                      className="rounded-full border border-border-subtle bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-ink hover:bg-slate-100"
                    >
                      Todas
                    </button>
                    {detectedPersons.map((person) => {
                      const personRows = scheduleRows.filter(
                        (r) => r.personName?.trim() === person,
                      );
                      const allPersonSelected = personRows.every((r) => r.selected);
                      return (
                        <button
                          key={person}
                          type="button"
                          onClick={() =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.personName?.trim() === person
                                  ? { ...item, selected: !allPersonSelected }
                                  : item,
                              ),
                            )
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                            allPersonSelected
                              ? 'border-[#0F172A] bg-[#0F172A] text-white'
                              : 'border-border-subtle bg-surface-muted text-ink-subtle hover:bg-slate-100'
                          }`}
                        >
                          {person} ({personRows.length})
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {scheduleRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  const isOvernight = row.endTime <= row.startTime;
                  const diffEntry = scheduleDiff.byRowId[row.id];
                  return (
                    <div
                      key={row.id}
                      className={`space-y-2 rounded-xl border p-3 transition ${
                        !row.selected
                          ? 'border-border-subtle bg-slate-100/60 opacity-60'
                          : row.confidence !== 'high'
                            ? 'border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10'
                            : 'border-border-subtle bg-surface-muted'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                setScheduleRows((prev) =>
                                  prev.map((item) =>
                                    item.id === row.id
                                      ? { ...item, selected: e.target.checked }
                                      : item,
                                  ),
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-ink"
                            />
                            Incluir
                          </label>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                          >
                            Confianza: {badge.label}
                          </span>
                          {diffEntry ? (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                diffEntry.status === 'added'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                                  : diffEntry.status === 'changed'
                                    ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
                                    : 'border-border-subtle bg-slate-100 text-slate-600'
                              }`}
                            >
                              {diffEntry.status === 'added'
                                ? 'Nuevo'
                                : diffEntry.status === 'changed'
                                  ? `Cambiado: antes ${diffEntry.previousLabel ?? ''}`
                                  : 'Ya existe'}
                            </span>
                          ) : null}
                          {row.personName ? (
                            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-brand-primary dark:border-blue-500/30 dark:bg-blue-500/10">
                              {row.personName}
                            </span>
                          ) : null}
                          {isOvernight ? (
                            <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                              Cruza medianoche (+1d)
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setScheduleRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-ink-subtle hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, title: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Título"
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        />
                        <select
                          value={row.calendarId}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, calendarId: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        >
                          {compatibleCalendars.length === 0 ? (
                            <option value="">
                              {row.personName?.trim()
                                ? `Se creará "${row.personName.trim()}"`
                                : parsedTarget.kind === 'own_personal'
                                  ? 'Se creará "Personal"'
                                  : 'Se creará "Trabajo"'}
                            </option>
                          ) : null}
                          {compatibleCalendars.map((cal) => (
                            <option key={cal.id} value={cal.id}>
                              {cal.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="date"
                          value={row.date}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, date: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2 py-1.5 text-base tabular-nums text-ink sm:text-sm"
                        />
                        <input
                          type="time"
                          value={row.startTime}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, startTime: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2 py-1.5 text-base tabular-nums text-ink sm:text-sm"
                        />
                        <input
                          type="time"
                          value={row.endTime}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, endTime: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2 py-1.5 text-base tabular-nums text-ink sm:text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {scheduleRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-ink-subtle">
                    No se detectaron turnos. Vuelve atrás para probar otra imagen.
                  </p>
                ) : null}
              </div>
            ) : mode === 'overtime' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <span className="font-semibold tabular-nums">
                    Total a guardar: {selectedOvertimeNetMinutes > 0 ? '+' : ''}
                    {formatMinutesToHoursMinutes(selectedOvertimeNetMinutes)} (
                    {selectedOvertimeCount}{' '}
                    {selectedOvertimeCount === 1 ? 'apunte nuevo' : 'apuntes nuevos'})
                  </span>
                  {duplicateCount > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setOvertimeRows((prev) => prev.filter((item) => !item.isDuplicate))
                      }
                      className="rounded-lg border border-amber-300 bg-surface-card px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-50 dark:border-amber-500/40 dark:text-amber-200 dark:hover:bg-amber-500/20"
                    >
                      Quitar duplicados ({duplicateCount})
                    </button>
                  ) : null}
                </div>

                {overtimeRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  return (
                    <div
                      key={row.id}
                      className={`space-y-2 rounded-xl border p-3 transition ${
                        row.isDuplicate && !row.selected
                          ? 'border-amber-200 bg-amber-50/40 opacity-80 dark:border-amber-500/30 dark:bg-amber-500/10'
                          : 'border-border-subtle bg-surface-muted'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                setOvertimeRows((prev) =>
                                  prev.map((item) =>
                                    item.id === row.id
                                      ? { ...item, selected: e.target.checked }
                                      : item,
                                  ),
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-ink"
                            />
                            Incluir
                          </label>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                          >
                            Confianza: {badge.label}
                          </span>
                          {row.isDuplicate ? (
                            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                              Ya registrado (duplicado)
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setOvertimeRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-ink-subtle hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="date"
                          value={row.entryDate}
                          onChange={(e) =>
                            setOvertimeRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, entryDate: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base tabular-nums text-ink sm:text-sm"
                        />
                        <select
                          value={row.entryType}
                          onChange={(e) =>
                            setOvertimeRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, entryType: e.target.value as 'earned' | 'used' }
                                  : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        >
                          <option value="earned">Ganadas (+)</option>
                          <option value="used">Disfrutadas (-)</option>
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label className="text-xs text-ink-subtle">
                          Horas
                          <input
                            type="number"
                            min={0}
                            max={24}
                            value={row.hours}
                            onChange={(e) =>
                              setOvertimeRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, hours: Math.max(0, Number(e.target.value) || 0) }
                                    : item,
                                ),
                              )
                            }
                            className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base tabular-nums text-ink sm:text-sm"
                          />
                        </label>
                        <label className="text-xs text-ink-subtle">
                          Minutos
                          <input
                            type="number"
                            min={0}
                            max={59}
                            value={row.mins}
                            onChange={(e) =>
                              setOvertimeRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, mins: Math.max(0, Math.min(59, Number(e.target.value) || 0)) }
                                    : item,
                                ),
                              )
                            }
                            className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base tabular-nums text-ink sm:text-sm"
                          />
                        </label>
                        <label className="col-span-2 text-xs text-ink-subtle">
                          Notas
                          <input
                            type="text"
                            value={row.notes ?? ''}
                            onChange={(e) =>
                              setOvertimeRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id ? { ...item, notes: e.target.value } : item,
                                ),
                              )
                            }
                            placeholder="Notas (opcional)"
                            className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
                {overtimeRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-ink-subtle">
                    No se detectaron horas extras. Vuelve atrás para probar otra imagen.
                  </p>
                ) : null}
              </div>
            ) : mode === 'document' ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                  <strong>Privacidad (RGPD Art. 9):</strong> El archivo original nunca se almacena en el servidor. Revisa los borradores antes de guardar y evita incluir datos médicos sensibles en calendarios compartidos (usa notas privadas o ausencias privadas).
                </div>

                {documentCalendarRows.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-ink-subtle">Eventos de calendario detectados</p>
                    {documentCalendarRows.map((row) => (
                      <label
                        key={row.id}
                        className="flex items-start gap-2.5 rounded-xl border border-border-subtle bg-surface-muted p-3 text-xs text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            setDocumentCalendarRows?.((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, selected: e.target.checked } : item,
                              ),
                            )
                          }
                          className="mt-0.5 h-4 w-4 rounded border-border-subtle"
                        />
                        <div className="flex-1 space-y-0.5">
                          <div className="font-semibold">{row.title}</div>
                          <div className="text-ink-subtle">
                            {row.date}
                            {row.startTime && row.endTime ? ` · ${row.startTime} - ${row.endTime}` : ''}
                            {` · ${row.category === 'work' ? 'Trabajo' : 'Personal'}`}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                ) : null}

                {documentNoteRows.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-ink-subtle">Apuntes privados detectados</p>
                    {documentNoteRows.map((row) => (
                      <label
                        key={row.id}
                        className="flex items-start gap-2.5 rounded-xl border border-border-subtle bg-surface-muted p-3 text-xs text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            setDocumentNoteRows?.((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, selected: e.target.checked } : item,
                              ),
                            )
                          }
                          className="mt-0.5 h-4 w-4 rounded border-border-subtle"
                        />
                        <div className="flex-1 space-y-0.5">
                          <div className="font-semibold">{row.title}</div>
                          <div className="text-ink-subtle">{row.content}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                ) : null}

                {documentCalendarRows.length === 0 && documentNoteRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-ink-subtle">
                    No se detectaron eventos ni apuntes en el documento.
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3">
                {medRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  return (
                    <div
                      key={row.id}
                      className="space-y-2 rounded-xl border border-border-subtle bg-surface-muted p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          Confianza: {badge.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setMedRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-ink-subtle hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, name: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Medicamento"
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        />
                        <input
                          type="text"
                          value={row.dosage ?? ''}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, dosage: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Dosis (opcional)"
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.scheduleTimesText}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, scheduleTimesText: e.target.value }
                                  : item,
                              ),
                            )
                          }
                          placeholder="Horas HH:MM separadas por comas"
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        />
                        <input
                          type="text"
                          value={row.notes ?? ''}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, notes: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Notas (opcional)"
                          className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-base text-ink sm:text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {medRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-ink-subtle">
                    No se detectaron medicamentos. Vuelve atrás para probar otra imagen.
                  </p>
                ) : null}
              </div>
            )}
    </>
  );
}
