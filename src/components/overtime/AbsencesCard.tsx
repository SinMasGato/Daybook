'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { HeartPulse, Loader2, Lock, Plus, Trash2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  absenceRangeInputSchema,
  computeAnnualHolidaySummary,
  expandDateRangeIso,
  isAbsenceEntryType,
  isMissingSchemaError,
  type HolidayBalanceLoadResult,
  type LeaveHolidayEntryRow,
} from '@/lib/services/holidayBalanceService';
import { formatShortDateEs } from '@/lib/time';

interface AbsencesCardProps {
  userId: string;
  todayStr: string;
  initialBalance: HolidayBalanceLoadResult;
  weeklyContractHours?: number | null;
  onDataChange?: (next: HolidayBalanceLoadResult) => void;
}

/**
 * Tarjeta privada de gestión de bajas laborales/médicas y ausencias justificadas.
 * Permite registrar 1 día, medio día o rangos (hasta 60 días) sin mezclarlos con vacaciones.
 */
export function AbsencesCard({
  userId,
  todayStr,
  initialBalance,
  weeklyContractHours = null,
  onDataChange,
}: AbsencesCardProps) {
  const router = useRouter();
  const [data, setData] = useState<HolidayBalanceLoadResult>(initialBalance);
  const [entryType, setEntryType] = useState<'sick_leave' | 'justified_absence'>('sick_leave');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [daysPerEntry, setDaysPerEntry] = useState<0.5 | 1>(1);
  const [absenceHoursInput, setAbsenceHoursInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const absenceEntries = useMemo(
    () => data.entries.filter((entry) => isAbsenceEntryType(entry.entry_type)),
    [data.entries],
  );

  const defaultDailyHoursLabel = useMemo(() => {
    const hours =
      typeof weeklyContractHours === 'number' && weeklyContractHours > 0
        ? weeklyContractHours / 5
        : 8;
    return `${Number(hours.toFixed(2))} h`;
  }, [weeklyContractHours]);

  function updateAllEntries(nextEntries: LeaveHolidayEntryRow[]) {
    const nextSummary = computeAnnualHolidaySummary({
      year: data.summary.year,
      annualAllowanceDays: data.summary.annualAllowanceDays,
      entries: nextEntries,
    });
    const nextState: HolidayBalanceLoadResult = {
      ...data,
      entries: nextEntries,
      summary: nextSummary,
    };
    setData(nextState);
    onDataChange?.(nextState);
    router.refresh();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);

    const trimmedHours = absenceHoursInput.trim();
    const parsedHours = trimmedHours === '' ? null : Number(trimmedHours.replace(',', '.'));
    if (trimmedHours !== '' && (!Number.isFinite(parsedHours) || (parsedHours ?? 0) <= 0)) {
      setErrorMsg('Introduce un número de horas válido (entre 0,25 y 24).');
      return;
    }

    const parsed = absenceRangeInputSchema.safeParse({
      start_date: startDate,
      end_date: endDate,
      entry_type: entryType,
      days_per_entry: startDate === endDate ? daysPerEntry : 1,
      absence_hours: parsedHours,
      label: labelInput.trim() || undefined,
    });

    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Revisa los datos de la ausencia.');
      return;
    }

    const dates = expandDateRangeIso(parsed.data.start_date, parsed.data.end_date, 60);
    if (dates.length === 0) {
      setErrorMsg('El rango seleccionado no es válido.');
      return;
    }

    const rangeGroupId = dates.length > 1 ? crypto.randomUUID() : null;
    const rowsToInsert = dates.map((dateStr) => ({
      user_id: userId,
      entry_date: dateStr,
      entry_type: parsed.data.entry_type,
      days: parsed.data.days_per_entry,
      label: parsed.data.label ?? null,
      absence_hours: parsed.data.absence_hours ?? null,
      range_group_id: rangeGroupId,
    }));

    setSaving(true);
    try {
      const supabase = createClient();
      const { data: inserted, error } = await supabase
        .from('leave_and_holiday_entries')
        .insert(rowsToInsert)
        .select(
          'id, user_id, entry_date, entry_type, days, label, absence_hours, range_group_id, created_at, updated_at',
        );

      if (error) {
        if (isMissingSchemaError(error)) {
          setErrorMsg(
            'Aplica la migración 032_sick_leave_and_absences.sql en Supabase para registrar bajas y ausencias.',
          );
          return;
        }
        setErrorMsg('No se pudo guardar el registro de ausencia.');
        return;
      }

      const normalizedInserted = (inserted ?? []).map((row) => ({
        ...row,
        days: Number(row.days),
        absence_hours: row.absence_hours != null ? Number(row.absence_hours) : null,
        range_group_id: row.range_group_id ?? null,
      }));

      const nextEntries = [...normalizedInserted, ...data.entries].sort((a, b) =>
        b.entry_date.localeCompare(a.entry_date),
      );
      setLabelInput('');
      setAbsenceHoursInput('');
      updateAllEntries(nextEntries);
    } catch {
      setErrorMsg('Error de conexión al guardar la ausencia.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteOne(entryId: string) {
    if (deletingId) return;
    setErrorMsg(null);
    setDeletingId(entryId);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('leave_and_holiday_entries')
        .delete()
        .eq('id', entryId)
        .eq('user_id', userId);
      if (error) {
        setErrorMsg('No se pudo eliminar el registro.');
        return;
      }
      updateAllEntries(data.entries.filter((item) => item.id !== entryId));
    } catch {
      setErrorMsg('Error de conexión al eliminar el registro.');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleDeleteGroup(rangeGroupId: string) {
    if (deletingId) return;
    setErrorMsg(null);
    setDeletingId(rangeGroupId);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('leave_and_holiday_entries')
        .delete()
        .eq('user_id', userId)
        .eq('range_group_id', rangeGroupId);
      if (error) {
        setErrorMsg('No se pudo eliminar el tramo completo.');
        return;
      }
      updateAllEntries(data.entries.filter((item) => item.range_group_id !== rangeGroupId));
    } catch {
      setErrorMsg('Error de conexión al eliminar el tramo.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <HeartPulse className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          <div>
            <h2 className="text-sm font-bold text-ink">Bajas y ausencias justificadas</h2>
            <p className="text-xs text-ink-subtle">
              Descuenta tu jornada esperada sin restar días de vacaciones
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
          <Lock className="h-3 w-3" />
          Privado · Solo tú puedes verlo
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-border-subtle bg-surface-muted px-3 py-2">
          <p className="text-[10px] font-bold tracking-wider text-ink-subtle uppercase">
            Días de baja ({data.summary.year})
          </p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-ink">
            {data.summary.sickLeaveDays} d
          </p>
        </div>
        <div className="rounded-lg border border-border-subtle bg-surface-muted px-3 py-2">
          <p className="text-[10px] font-bold tracking-wider text-ink-subtle uppercase">
            Ausencias justificadas
          </p>
          <p className="mt-0.5 text-base font-bold tabular-nums text-ink">
            {data.summary.justifiedAbsenceDays} d
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-3 space-y-2.5 rounded-lg border border-border-subtle bg-surface-muted p-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor="abs-type" className="mb-1 block text-xs font-semibold text-ink-muted">
              Tipo
            </label>
            <select
              id="abs-type"
              value={entryType}
              onChange={(e) =>
                setEntryType(e.target.value as 'sick_leave' | 'justified_absence')
              }
              className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-medium text-ink outline-none focus:border-blue-600"
            >
              <option value="sick_leave">Baja por enfermedad / laboral</option>
              <option value="justified_absence">Ausencia justificada / permiso</option>
            </select>
          </div>
          <div>
            <label htmlFor="abs-hours" className="mb-1 block text-xs font-semibold text-ink-muted">
              Horas diarias (opcional)
            </label>
            <input
              id="abs-hours"
              type="number"
              min={0.25}
              max={24}
              step="0.25"
              value={absenceHoursInput}
              onChange={(e) => setAbsenceHoursInput(e.target.value)}
              placeholder={`Auto (${defaultDailyHoursLabel})`}
              className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-xs text-ink outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label htmlFor="abs-start" className="mb-1 block text-xs font-semibold text-ink-muted">
              Desde
            </label>
            <input
              id="abs-start"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (e.target.value > endDate) setEndDate(e.target.value);
              }}
              className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-xs text-ink outline-none focus:border-blue-600"
            />
          </div>
          <div>
            <label htmlFor="abs-end" className="mb-1 block text-xs font-semibold text-ink-muted">
              Hasta (máx. 60 días)
            </label>
            <input
              id="abs-end"
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-xs text-ink outline-none focus:border-blue-600"
            />
          </div>
          {startDate === endDate ? (
            <div>
              <label htmlFor="abs-days" className="mb-1 block text-xs font-semibold text-ink-muted">
                Duración
              </label>
              <select
                id="abs-days"
                value={daysPerEntry}
                onChange={(e) => setDaysPerEntry(Number(e.target.value) as 0.5 | 1)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-medium text-ink outline-none focus:border-blue-600"
              >
                <option value={1}>1 día</option>
                <option value={0.5}>Medio día (0,5)</option>
              </select>
            </div>
          ) : null}
        </div>

        <div>
          <label htmlFor="abs-note" className="mb-1 block text-xs font-semibold text-ink-muted">
            Nota breve (opcional)
          </label>
          <input
            id="abs-note"
            type="text"
            maxLength={120}
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="Ej: Justificante entregado"
            className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-xs text-ink outline-none focus:border-blue-600"
          />
          <p className="mt-1 text-[11px] text-ink-subtle">
            No escribas diagnósticos médicos ni detalles clínicos.
          </p>
        </div>

        {errorMsg ? (
          <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
            {errorMsg}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-surface-card"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Registrar ausencia
        </button>
      </form>

      {absenceEntries.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {absenceEntries.slice(0, 10).map((entry) => (
            <li
              key={entry.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-muted px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-semibold text-ink tabular-nums">
                  {formatShortDateEs(entry.entry_date)}
                </span>
                <span className="mx-1.5 text-ink-subtle">·</span>
                <span className="font-medium text-ink-muted">
                  {entry.entry_type === 'sick_leave' ? 'Baja' : 'Ausencia'} ({entry.days} d
                  {entry.absence_hours != null ? ` · ${entry.absence_hours} h` : ''})
                </span>
                {entry.label ? (
                  <span className="ml-1.5 text-ink-subtle">· {entry.label}</span>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {entry.range_group_id ? (
                  <button
                    type="button"
                    disabled={deletingId === entry.range_group_id}
                    onClick={() => handleDeleteGroup(entry.range_group_id!)}
                    className="rounded-md px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  >
                    Borrar tramo
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={deletingId === entry.id}
                  onClick={() => handleDeleteOne(entry.id)}
                  aria-label="Eliminar ausencia"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-subtle hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
