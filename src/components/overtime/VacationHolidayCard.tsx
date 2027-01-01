'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { CalendarDays, ChevronDown, Loader2, Plus, Trash2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { LeaveHolidayEntryType } from '@/types/database';
import { computeLeaveExpiryAlerts, type WorkEventOption } from '@/lib/services/overtimeService';
import {
  SPAIN_REGIONS,
  findWorkedShiftsOnHolidays,
  getSpainHolidaysForYear,
  readStoredHolidayRegion,
  writeStoredHolidayRegion,
  type SpainRegionCode,
  type WorkedHolidayMatch,
} from '@/lib/holidays/spainHolidays';
import {
  annualAllowanceInputSchema,
  leaveHolidayEntryInputSchema,
  loadAnnualHolidayBalance,
  type HolidayBalanceLoadResult,
  type LeaveHolidayEntryRow,
} from '@/lib/services/holidayBalanceService';

interface VacationHolidayCardProps {
  userId: string;
  initialYear: number;
  initialData: HolidayBalanceLoadResult;
  todayDateStr?: string;
  timeZone?: string;
  workEvents?: WorkEventOption[];
  onDataChange?: (next: HolidayBalanceLoadResult) => void;
}

const ENTRY_TYPE_LABELS: Partial<Record<LeaveHolidayEntryType, string>> = {
  vacation: 'Vacaciones',
  worked_holiday: 'Festivo trabajado',
  compensated_holiday: 'Festivo compensado',
};

const ENTRY_TYPE_STYLES: Partial<Record<LeaveHolidayEntryType, string>> = {
  vacation: 'bg-blue-50 text-brand-primary border-blue-200',
  worked_holiday: 'bg-amber-50 text-amber-800 border-amber-200',
  compensated_holiday: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

function formatDays(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Tarjeta privada para gestionar el saldo anual de vacaciones
 * y los festivos trabajados o compensados del usuario.
 */
export function VacationHolidayCard({
  userId,
  initialYear,
  initialData,
  todayDateStr,
  timeZone = 'Europe/Madrid',
  workEvents = [],
  onDataChange,
}: VacationHolidayCardProps) {
  const effectiveTodayStr = todayDateStr ?? new Date().toISOString().slice(0, 10);
  const [year, setYear] = useState(initialYear);
  const [data, setData] = useState<HolidayBalanceLoadResult>(initialData);
  const [allowanceInput, setAllowanceInput] = useState(
    String(initialData.summary.annualAllowanceDays),
  );
  const [loadingYear, setLoadingYear] = useState(false);
  const [savingAllowance, setSavingAllowance] = useState(false);
  const [savingEntry, setSavingEntry] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  const [entryDate, setEntryDate] = useState(`${initialYear}-01-01`);
  const [entryType, setEntryType] = useState<LeaveHolidayEntryType>('vacation');
  const [entryDays, setEntryDays] = useState<0.5 | 1>(1);
  const [entryLabel, setEntryLabel] = useState('');
  const [region, setRegion] = useState<SpainRegionCode>(() => readStoredHolidayRegion());
  const [showPreloadedHolidays, setShowPreloadedHolidays] = useState(false);
  const [quickSavingDate, setQuickSavingDate] = useState<string | null>(null);

  const preloadedHolidays = useMemo(
    () => getSpainHolidaysForYear(year, region),
    [year, region],
  );

  const alreadyRecordedHolidayDates = useMemo(
    () =>
      new Set(
        data.entries
          .filter((entry) => entry.entry_type === 'worked_holiday')
          .map((entry) => entry.entry_date),
      ),
    [data.entries],
  );

  const workedHolidayMatches = useMemo(
    () =>
      findWorkedShiftsOnHolidays({
        events: workEvents,
        holidays: preloadedHolidays,
        timeZone,
        alreadyRecordedHolidayDates,
      }),
    [workEvents, preloadedHolidays, timeZone, alreadyRecordedHolidayDates],
  );

  function handleRegionChange(nextRegion: SpainRegionCode) {
    setRegion(nextRegion);
    writeStoredHolidayRegion(nextRegion);
  }

  async function handleQuickRecordWorkedHoliday(match: WorkedHolidayMatch) {
    setQuickSavingDate(match.dateStr);
    setFeedback(null);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('leave_and_holiday_entries').insert({
        user_id: userId,
        entry_date: match.dateStr,
        entry_type: 'worked_holiday',
        days: 1,
        label: match.holidayName,
      });

      if (error) {
        if (error.code === '23505') {
          setFeedback({
            type: 'error',
            text: `Ya existe un festivo trabajado registrado el ${match.dateStr}.`,
          });
        } else {
          setFeedback({ type: 'error', text: 'No se pudo registrar el festivo trabajado.' });
        }
        return;
      }

      setFeedback({
        type: 'success',
        text: `Festivo trabajado registrado (${match.dateStr} · ${match.holidayName}).`,
      });
      await reloadYear(year);
    } finally {
      setQuickSavingDate(null);
    }
  }

  async function reloadYear(targetYear: number) {
    setLoadingYear(true);
    setFeedback(null);
    try {
      const supabase = createClient();
      const next = await loadAnnualHolidayBalance(supabase, userId, targetYear);
      setData(next);
      onDataChange?.(next);
      setAllowanceInput(String(next.summary.annualAllowanceDays));
      setEntryDate(`${targetYear}-01-01`);
    } finally {
      setLoadingYear(false);
    }
  }

  async function handleYearChange(delta: -1 | 1) {
    const nextYear = Math.min(2100, Math.max(2000, year + delta));
    if (nextYear === year) return;
    setYear(nextYear);
    await reloadYear(nextYear);
  }

  async function handleSaveAllowance(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    const parsed = annualAllowanceInputSchema.safeParse({
      year,
      annual_allowance_days: Number(allowanceInput),
    });
    if (!parsed.success) {
      setFeedback({
        type: 'error',
        text: parsed.error.issues[0]?.message ?? 'Revisa los días asignados.',
      });
      return;
    }

    setSavingAllowance(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('annual_leave_balances').upsert(
        {
          user_id: userId,
          year: parsed.data.year,
          annual_allowance_days: parsed.data.annual_allowance_days,
        },
        { onConflict: 'user_id,year' },
      );

      if (error) {
        setFeedback({ type: 'error', text: 'No se pudo guardar la asignación anual.' });
        return;
      }

      await reloadYear(year);
      setFeedback({ type: 'success', text: 'Asignación anual actualizada.' });
    } catch {
      setFeedback({ type: 'error', text: 'Error de conexión al guardar la asignación.' });
    } finally {
      setSavingAllowance(false);
    }
  }

  async function handleAddEntry(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    const parsed = leaveHolidayEntryInputSchema.safeParse({
      entry_date: entryDate,
      entry_type: entryType,
      days: entryDays,
      label: entryLabel || undefined,
    });
    if (!parsed.success) {
      setFeedback({
        type: 'error',
        text: parsed.error.issues[0]?.message ?? 'Revisa los datos del registro.',
      });
      return;
    }

    setSavingEntry(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('leave_and_holiday_entries').insert({
        user_id: userId,
        entry_date: parsed.data.entry_date,
        entry_type: parsed.data.entry_type,
        days: parsed.data.days,
        label: parsed.data.label || null,
      });

      if (error) {
        if (error.code === '23505') {
          setFeedback({
            type: 'error',
            text: 'Ya existe un registro de ese mismo tipo para esa fecha.',
          });
        } else {
          setFeedback({ type: 'error', text: 'No se pudo guardar el registro.' });
        }
        return;
      }

      setEntryLabel('');
      await reloadYear(year);
      setFeedback({ type: 'success', text: 'Registro guardado.' });
    } catch {
      setFeedback({ type: 'error', text: 'Error de conexión al guardar el registro.' });
    } finally {
      setSavingEntry(false);
    }
  }

  async function handleDeleteEntry(entry: LeaveHolidayEntryRow) {
    setFeedback(null);
    setDeletingId(entry.id);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('leave_and_holiday_entries')
        .delete()
        .eq('id', entry.id);

      if (error) {
        setFeedback({ type: 'error', text: 'No se pudo borrar el registro.' });
        return;
      }

      await reloadYear(year);
      setFeedback({ type: 'success', text: 'Registro eliminado.' });
    } catch {
      setFeedback({ type: 'error', text: 'Error de conexión al borrar el registro.' });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-brand-primary">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-ink">Vacaciones y festivos</h2>
            <p className="text-xs text-ink-subtle">Registro privado por año</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-muted p-1">
          <button
            type="button"
            onClick={() => void handleYearChange(-1)}
            disabled={loadingYear}
            className="min-h-8 rounded-md px-2.5 text-xs font-semibold text-ink hover:bg-surface-card disabled:opacity-50"
          >
            {year - 1}
          </button>
          <span className="min-w-14 text-center text-sm font-bold tabular-nums text-ink">
            {loadingYear ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : year}
          </span>
          <button
            type="button"
            onClick={() => void handleYearChange(1)}
            disabled={loadingYear}
            className="min-h-8 rounded-md px-2.5 text-xs font-semibold text-ink hover:bg-surface-card disabled:opacity-50"
          >
            {year + 1}
          </button>
        </div>
      </div>

      {data.schemaPending ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          Esta función necesita aplicar la migración{' '}
          <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
            021_vacations_and_holidays.sql
          </code>{' '}
          en Supabase. El resto de la página de horas extras funciona con normalidad.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-border-subtle bg-surface-muted p-3">
              <p className="text-[11px] font-semibold text-ink-subtle">Asignadas</p>
              <p className="text-lg font-bold tabular-nums text-ink">
                {formatDays(data.summary.annualAllowanceDays)} d
              </p>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface-muted p-3">
              <p className="text-[11px] font-semibold text-ink-subtle">Disfrutadas</p>
              <p className="text-lg font-bold tabular-nums text-ink">
                {formatDays(data.summary.vacationUsedDays)} d
              </p>
            </div>
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3">
              <p className="text-[11px] font-semibold text-brand-primary">Restantes</p>
              <p className="text-lg font-bold tabular-nums text-brand-primary">
                {formatDays(data.summary.vacationRemainingDays)} d
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
              <p className="text-[11px] font-semibold text-amber-800">Festivos pend.</p>
              <p className="text-lg font-bold tabular-nums text-amber-900">
                {formatDays(data.summary.pendingHolidayCompensationDays)} d
              </p>
            </div>
          </div>

          {(() => {
            const expiryAlerts = computeLeaveExpiryAlerts({
              todayDateStr: effectiveTodayStr,
              vacationRemainingDays: data.summary.vacationRemainingDays,
              pendingHolidayCompensationDays: data.summary.pendingHolidayCompensationDays,
              year,
            });
            if (expiryAlerts.length === 0) return null;
            return (
              <div className="space-y-1.5">
                {expiryAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      alert.severity === 'warning'
                        ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200'
                        : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-200'
                    }`}
                  >
                    {alert.message}
                  </div>
                ))}
              </div>
            );
          })()}

          <form
            onSubmit={handleSaveAllowance}
            className="flex flex-wrap items-end gap-2 rounded-lg border border-border-subtle bg-surface-muted p-3"
          >
            <div className="min-w-36 flex-1">
              <label
                htmlFor="vh-allowance"
                className="mb-1 block text-xs font-semibold text-ink"
              >
                Días de vacaciones ({year})
              </label>
              <input
                id="vh-allowance"
                type="number"
                step="0.5"
                min="0"
                max="365"
                value={allowanceInput}
                onChange={(e) => setAllowanceInput(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-sm tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
              />
            </div>
            <button
              type="submit"
              disabled={savingAllowance}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
            >
              {savingAllowance ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Guardar saldo
            </button>
          </form>

          <form
            onSubmit={handleAddEntry}
            className="grid grid-cols-1 gap-2.5 rounded-lg border border-border-subtle p-3 sm:grid-cols-12 sm:items-end"
          >
            <div className="sm:col-span-3">
              <label htmlFor="vh-date" className="mb-1 block text-xs font-semibold text-ink">
                Fecha
              </label>
              <input
                id="vh-date"
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-sm tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="vh-type" className="mb-1 block text-xs font-semibold text-ink">
                Tipo
              </label>
              <select
                id="vh-type"
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as LeaveHolidayEntryType)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-sm text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
              >
                <option value="vacation">Vacaciones</option>
                <option value="worked_holiday">Festivo trabajado</option>
                <option value="compensated_holiday">Festivo compensado</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="vh-days" className="mb-1 block text-xs font-semibold text-ink">
                Días
              </label>
              <select
                id="vh-days"
                value={entryDays}
                onChange={(e) => setEntryDays(Number(e.target.value) === 0.5 ? 0.5 : 1)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-sm tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
              >
                <option value={1}>1 día</option>
                <option value={0.5}>0.5 día</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="vh-label" className="mb-1 block text-xs font-semibold text-ink">
                Nota (opc.)
              </label>
              <input
                id="vh-label"
                type="text"
                maxLength={120}
                placeholder="Ej. Navidad"
                value={entryLabel}
                onChange={(e) => setEntryLabel(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-sm text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={savingEntry}
                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
              >
                {savingEntry ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Añadir
              </button>
            </div>
          </form>

          {feedback ? (
            <p
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                feedback.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {feedback.text}
            </p>
          ) : null}

          {data.error ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {data.error}
            </p>
          ) : null}

          {data.entries.filter(
            (entry) =>
              entry.entry_type === 'vacation' ||
              entry.entry_type === 'worked_holiday' ||
              entry.entry_type === 'compensated_holiday',
          ).length > 0 ? (
            <ul className="space-y-1.5">
              {data.entries
                .filter(
                  (entry) =>
                    entry.entry_type === 'vacation' ||
                    entry.entry_type === 'worked_holiday' ||
                    entry.entry_type === 'compensated_holiday',
                )
                .map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-muted px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-semibold tabular-nums text-ink">
                      {entry.entry_date}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ENTRY_TYPE_STYLES[entry.entry_type]}`}
                    >
                      {ENTRY_TYPE_LABELS[entry.entry_type]}
                    </span>
                    <span className="font-semibold tabular-nums text-ink">
                      {formatDays(entry.days)} d
                    </span>
                    {entry.label ? (
                      <span className="truncate text-ink-subtle">{entry.label}</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteEntry(entry)}
                    disabled={deletingId === entry.id}
                    aria-label={`Borrar registro del ${entry.entry_date}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-subtle hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                  >
                    {deletingId === entry.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-subtle">No hay registros guardados en {year}.</p>
          )}

          {/* Festivos precargados de España por CCAA y detección automática */}
          <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-muted/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink">
                <span>Calendario laboral (CCAA):</span>
                <select
                  value={region}
                  onChange={(e) => handleRegionChange(e.target.value as SpainRegionCode)}
                  aria-label="Comunidad Autónoma para festivos"
                  className="min-h-8 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1 text-xs font-medium text-ink outline-none focus:border-brand-primary"
                >
                  {SPAIN_REGIONS.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={() => setShowPreloadedHolidays((prev) => !prev)}
                aria-expanded={showPreloadedHolidays}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-[11px] font-semibold text-ink-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <span>Ver festivos precargados ({year})</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showPreloadedHolidays ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>

            <p className="text-[11px] text-ink-subtle">
              Incluye festivos nacionales y autonómicos base. Los 2 festivos locales/municipales y
              traslados por domingo deben contrastarse con el BOE / boletín oficial anual.
              {region === 'ES-CE' || region === 'ES-ML'
                ? ' En Ceuta y Melilla, consulta además el calendario oficial autonómico anual.'
                : ''}
            </p>

            {workedHolidayMatches.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                  Turnos en festivo detectados ({workedHolidayMatches.length})
                </p>
                <ul className="space-y-1.5">
                  {workedHolidayMatches.map((match) => (
                    <li
                      key={`${match.dateStr}-${match.eventId}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold tabular-nums text-ink">
                          {match.dateStr}
                        </span>{' '}
                        <span className="text-ink-muted">· {match.holidayName}</span>
                      </div>
                      <button
                        type="button"
                        disabled={quickSavingDate === match.dateStr}
                        onClick={() => void handleQuickRecordWorkedHoliday(match)}
                        className="inline-flex min-h-7 items-center gap-1 rounded-md bg-amber-600 px-2.5 text-[11px] font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                      >
                        {quickSavingDate === match.dateStr ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : null}
                        Registrar festivo trabajado
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {showPreloadedHolidays ? (
              <ul className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
                {preloadedHolidays.map((holiday) => (
                  <li
                    key={holiday.dateStr}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-card px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="font-semibold tabular-nums text-ink">{holiday.dateStr}</span>
                    <span className="truncate text-ink-muted">{holiday.name}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
