'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Clock, Coffee, Loader2, LogIn, LogOut, Play, Wrench } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  adjustForgottenTimeClockEntry,
  clockInShift,
  clockOutShift,
  endTimeClockBreak,
  startTimeClockBreak,
  type TimeClockEntryRow,
} from '@/lib/services/timeClockService';
import { enqueueOfflineTimeClock } from '@/lib/offlineMutationQueue';
import { formatDurationMinutesCompact, formatTimeInZone } from '@/lib/time';

export interface ClockShiftOption {
  id: string;
  organizationId: string | null;
  title: string;
  startTime: string;
  endTime: string;
}

interface TimeClockWidgetProps {
  userId?: string;
  timeZone: string;
  primaryOrgId: string | null;
  activeEntry: TimeClockEntryRow | null;
  recentEntries: TimeClockEntryRow[];
  todayShifts: ClockShiftOption[];
  schemaPending?: boolean;
  forcePersonalMode?: boolean;
}

export function TimeClockWidget({
  userId,
  timeZone,
  primaryOrgId,
  activeEntry: initialActiveEntry,
  recentEntries,
  todayShifts,
  schemaPending = false,
  forcePersonalMode = false,
}: TimeClockWidgetProps) {
  const router = useRouter();
  const [activeEntry, setActiveEntry] = useState<TimeClockEntryRow | null>(initialActiveEntry);
  const [prevInitialEntry, setPrevInitialEntry] = useState<TimeClockEntryRow | null>(
    initialActiveEntry,
  );
  const [selectedShiftId, setSelectedShiftId] = useState<string>(todayShifts[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineQueuedNotice, setOfflineQueuedNotice] = useState<string | null>(null);
  const [lastOvertimeGenerated, setLastOvertimeGenerated] = useState<{
    minutes: number;
    isOrg: boolean;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustClockOutLocal, setAdjustClockOutLocal] = useState('');
  const [adjustBreakMinutes, setAdjustBreakMinutes] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  if (initialActiveEntry !== prevInitialEntry) {
    setPrevInitialEntry(initialActiveEntry);
    setActiveEntry(initialActiveEntry);
  }

  useEffect(() => {
    if (!activeEntry) return;
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [activeEntry]);

  const elapsedMinutes = useMemo(() => {
    if (!activeEntry) return 0;
    const startMs = new Date(activeEntry.clock_in).getTime();
    if (!Number.isFinite(startMs)) return 0;
    return Math.max(0, Math.floor((nowMs - startMs) / 60000));
  }, [activeEntry, nowMs]);

  const isBreakActive = Boolean(activeEntry?.break_started_at);
  const accumulatedBreakMinutes = activeEntry?.break_minutes_accumulated ?? 0;
  const isLongOpenEntry = elapsedMinutes >= 720;

  const lastCompletedWithOvertime = useMemo(() => {
    if (lastOvertimeGenerated) return lastOvertimeGenerated;
    const recent = recentEntries.find(
      (entry) => entry.clock_out !== null && entry.overtime_generated_minutes > 0,
    );
    if (!recent) return null;
    return {
      minutes: recent.overtime_generated_minutes,
      isOrg: recent.organization_id !== null,
    };
  }, [lastOvertimeGenerated, recentEntries]);

  async function handleClockIn() {
    if (busy) return;
    setError(null);
    setOfflineQueuedNotice(null);
    setBusy(true);
    const chosenShift = todayShifts.find((shift) => shift.id === selectedShiftId) ?? null;
    const payload = forcePersonalMode
      ? {
          organizationId: null,
          shiftId: chosenShift?.organizationId === null ? chosenShift.id : null,
        }
      : {
          organizationId: chosenShift ? chosenShift.organizationId : primaryOrgId,
          shiftId: chosenShift?.id ?? null,
        };

    if (typeof navigator !== 'undefined' && navigator.onLine === false && userId) {
      try {
        await enqueueOfflineTimeClock({
          userId,
          action: 'clock_in',
          organizationId: payload.organizationId ?? null,
          shiftId: payload.shiftId ?? null,
          entryId: null,
          notes: null,
          clientTimestamp: new Date().toISOString(),
        });
        setOfflineQueuedNotice('Fichaje guardado sin conexión. Se enviará al recuperar la señal.');
      } catch {
        setError('No se pudo guardar el fichaje sin conexión.');
      } finally {
        setBusy(false);
      }
      return;
    }

    try {
      const supabase = createClient();
      const result = await clockInShift(supabase, payload);

      if (!result.ok) {
        if (userId && /fetch|network|offline|conexi[oó]n/i.test(result.error)) {
          await enqueueOfflineTimeClock({
            userId,
            action: 'clock_in',
            organizationId: payload.organizationId ?? null,
            shiftId: payload.shiftId ?? null,
            entryId: null,
            notes: null,
            clientTimestamp: new Date().toISOString(),
          });
          setOfflineQueuedNotice('Fichaje guardado sin conexión. Se enviará al recuperar la señal.');
          return;
        }
        setError(result.error);
        return;
      }

      setLastOvertimeGenerated(null);
      setActiveEntry(result.data);
      setNowMs(Date.now());
      router.refresh();
    } catch {
      if (userId) {
        try {
          await enqueueOfflineTimeClock({
            userId,
            action: 'clock_in',
            organizationId: payload.organizationId ?? null,
            shiftId: payload.shiftId ?? null,
            entryId: null,
            notes: null,
            clientTimestamp: new Date().toISOString(),
          });
          setOfflineQueuedNotice('Fichaje guardado sin conexión. Se enviará al recuperar la señal.');
          return;
        } catch {
          // Si falla también IndexedDB, mostramos error genérico.
        }
      }
      setError('Error de conexión al fichar entrada.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClockOut() {
    if (busy || !activeEntry) return;
    setError(null);
    setOfflineQueuedNotice(null);
    setBusy(true);

    if (typeof navigator !== 'undefined' && navigator.onLine === false && userId) {
      try {
        await enqueueOfflineTimeClock({
          userId,
          action: 'clock_out',
          organizationId: activeEntry.organization_id,
          shiftId: activeEntry.shift_id,
          entryId: activeEntry.id,
          notes: null,
          clientTimestamp: new Date().toISOString(),
        });
        setOfflineQueuedNotice('Fichaje guardado sin conexión. Se enviará al recuperar la señal.');
      } catch {
        setError('No se pudo guardar el fichaje sin conexión.');
      } finally {
        setBusy(false);
      }
      return;
    }

    try {
      const supabase = createClient();
      const result = await clockOutShift(supabase, {
        entryId: activeEntry.id,
      });

      if (!result.ok) {
        if (userId && /fetch|network|offline|conexi[oó]n/i.test(result.error)) {
          await enqueueOfflineTimeClock({
            userId,
            action: 'clock_out',
            organizationId: activeEntry.organization_id,
            shiftId: activeEntry.shift_id,
            entryId: activeEntry.id,
            notes: null,
            clientTimestamp: new Date().toISOString(),
          });
          setOfflineQueuedNotice('Fichaje guardado sin conexión. Se enviará al recuperar la señal.');
          return;
        }
        setError(result.error);
        return;
      }

      setActiveEntry(null);
      if (result.data.overtime_generated_minutes > 0) {
        setLastOvertimeGenerated({
          minutes: result.data.overtime_generated_minutes,
          isOrg: result.data.organization_id !== null,
        });
      }
      router.refresh();
    } catch {
      if (userId) {
        try {
          await enqueueOfflineTimeClock({
            userId,
            action: 'clock_out',
            organizationId: activeEntry.organization_id,
            shiftId: activeEntry.shift_id,
            entryId: activeEntry.id,
            notes: null,
            clientTimestamp: new Date().toISOString(),
          });
          setOfflineQueuedNotice('Fichaje guardado sin conexión. Se enviará al recuperar la señal.');
          return;
        } catch {
          // Si falla también IndexedDB, mostramos error genérico.
        }
      }
      setError('Error de conexión al fichar salida.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartBreak() {
    if (busy || !activeEntry) return;
    setError(null);
    setBusy(true);
    try {
      const supabase = createClient();
      const result = await startTimeClockBreak(supabase, { entryId: activeEntry.id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setActiveEntry(result.data);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleEndBreak() {
    if (busy || !activeEntry) return;
    setError(null);
    setBusy(true);
    try {
      const supabase = createClient();
      const result = await endTimeClockBreak(supabase, { entryId: activeEntry.id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setActiveEntry(result.data);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjustForgotten(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !activeEntry) return;
    setError(null);

    if (!adjustClockOutLocal) {
      setError('Indica la fecha y hora de salida.');
      return;
    }

    const parsedDate = new Date(adjustClockOutLocal);
    if (!Number.isFinite(parsedDate.getTime())) {
      setError('La fecha y hora de salida no son válidas.');
      return;
    }

    const parsedBreak =
      adjustBreakMinutes.trim() === '' ? null : Number.parseInt(adjustBreakMinutes.trim(), 10);
    if (parsedBreak !== null && (!Number.isInteger(parsedBreak) || parsedBreak < 0 || parsedBreak > 480)) {
      setError('Los minutos de pausa deben estar entre 0 y 480.');
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      const result = await adjustForgottenTimeClockEntry(supabase, {
        entryId: activeEntry.id,
        clockOutIso: parsedDate.toISOString(),
        reason: adjustReason,
        breakMinutes: parsedBreak,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setActiveEntry(null);
      setAdjustOpen(false);
      setAdjustClockOutLocal('');
      setAdjustBreakMinutes('');
      setAdjustReason('');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${
              activeEntry
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#1E3A8A]'
            }`}
          >
            <Clock className="h-4 w-4" />
          </span>

          <div className="min-w-0">
            {forcePersonalMode ? (
              <p className="mb-0.5 text-[11px] font-semibold text-[#1E3A8A]">
                Fichaje personal privado
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {activeEntry ? (
                <>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                    En turno
                  </span>
                  <p className="text-sm font-bold text-[#0F172A] tabular-nums">
                    Entrada {formatTimeInZone(activeEntry.clock_in, timeZone)} ·{' '}
                    {formatDurationMinutesCompact(elapsedMinutes)}
                  </p>
                </>
              ) : (
                <p className="text-sm font-bold text-[#0F172A]">Fichaje planificado vs. real</p>
              )}
            </div>

            {activeEntry ? (
              <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
                {activeEntry.planned_end
                  ? `Fin planificado a las ${formatTimeInZone(activeEntry.planned_end, timeZone)}`
                  : 'Turno libre sin hora de fin planificada'}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-[#64748B]">
                Registra entrada y salida para comparar con tu cuadrante.
              </p>
            )}
          </div>
        </div>

        {schemaPending ? (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            Pendiente de activar migración 011
          </div>
        ) : activeEntry ? (
          <div className="flex flex-wrap items-center gap-2">
            {isBreakActive ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleEndBreak}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 text-sm font-semibold text-amber-900 shadow-xs transition hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-200"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Reanudar turno
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleStartBreak}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-sm font-semibold text-ink shadow-xs transition hover:border-brand-primary/40 disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coffee className="h-4 w-4" />}
                Iniciar pausa
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleClockOut}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-60 dark:bg-brand-primary dark:text-slate-950"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
              Fichar salida
            </button>
          </div>
        ) : (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {todayShifts.length > 0 ? (
              <select
                aria-label="Seleccionar turno de hoy"
                value={selectedShiftId}
                onChange={(e) => setSelectedShiftId(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:w-auto sm:max-w-[260px] sm:text-xs"
              >
                {todayShifts.map((shift) => (
                  <option key={shift.id} value={shift.id}>
                    {shift.title} ({formatTimeInZone(shift.startTime, timeZone)} -{' '}
                    {formatTimeInZone(shift.endTime, timeZone)})
                  </option>
                ))}
                <option value="">Turno libre / sin turno asignado</option>
              </select>
            ) : (
              <span className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-xs text-[#64748B]">
                Turno libre / sin turno asignado
              </span>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleClockIn}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-60 sm:flex-initial"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
              Fichar entrada
            </button>
          </div>
        )}
      </div>

      {activeEntry ? (
        <div className="mt-3 space-y-2 border-t border-border-subtle pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {isBreakActive ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-300">
                  En pausa ahora
                </span>
              ) : null}
              <span className="text-ink-subtle tabular-nums">
                Pausa acumulada: <strong className="text-ink">{accumulatedBreakMinutes} min</strong>
              </span>
            </div>

            <button
              type="button"
              onClick={() => setAdjustOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                isLongOpenEntry
                  ? 'border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-200'
                  : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
              ¿Olvidaste fichar salida? Ajustar cierre
            </button>
          </div>

          {adjustOpen ? (
            <form
              onSubmit={handleAdjustForgotten}
              className="grid grid-cols-1 gap-2.5 rounded-lg border border-border-subtle bg-surface-muted p-3 sm:grid-cols-3"
            >
              <div>
                <label htmlFor="adjust-clock-out" className="mb-1 block text-[11px] font-semibold text-ink-muted">
                  Hora de salida real
                </label>
                <input
                  id="adjust-clock-out"
                  type="datetime-local"
                  required
                  value={adjustClockOutLocal}
                  onChange={(e) => setAdjustClockOutLocal(e.target.value)}
                  className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs text-ink outline-none focus:border-brand-primary"
                />
              </div>
              <div>
                <label htmlFor="adjust-break-min" className="mb-1 block text-[11px] font-semibold text-ink-muted">
                  Pausa (min, opcional)
                </label>
                <input
                  id="adjust-break-min"
                  type="number"
                  min={0}
                  max={480}
                  placeholder={String(accumulatedBreakMinutes)}
                  value={adjustBreakMinutes}
                  onChange={(e) => setAdjustBreakMinutes(e.target.value)}
                  className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs text-ink outline-none focus:border-brand-primary"
                />
              </div>
              <div>
                <label htmlFor="adjust-reason" className="mb-1 block text-[11px] font-semibold text-ink-muted">
                  Motivo del ajuste
                </label>
                <input
                  id="adjust-reason"
                  type="text"
                  required
                  minLength={3}
                  maxLength={300}
                  placeholder="Ej. Olvidé fichar salida al terminar"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs text-ink outline-none focus:border-brand-primary"
                />
              </div>
              <div className="flex justify-end sm:col-span-3">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-60 dark:bg-brand-primary dark:text-slate-950"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Guardar ajuste
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {lastCompletedWithOvertime && !activeEntry ? (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span className="tabular-nums">
            Tu último fichaje de salida generó{' '}
            <strong>+{formatDurationMinutesCompact(lastCompletedWithOvertime.minutes)}</strong> de
            horas extras ({lastCompletedWithOvertime.isOrg ? 'Pendiente' : 'Aprobada'}).
          </span>
        </div>
      ) : null}

      {offlineQueuedNotice ? (
        <div
          role="status"
          className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200"
        >
          {offlineQueuedNotice}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}
