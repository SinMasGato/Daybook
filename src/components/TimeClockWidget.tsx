'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Clock, Loader2, LogIn, LogOut } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  clockInShift,
  clockOutShift,
  type TimeClockEntryRow,
} from '@/lib/services/timeClockService';
import { formatDurationMinutesCompact, formatTimeInZone } from '@/lib/time';

export interface ClockShiftOption {
  id: string;
  organizationId: string | null;
  title: string;
  startTime: string;
  endTime: string;
}

interface TimeClockWidgetProps {
  timeZone: string;
  primaryOrgId: string | null;
  activeEntry: TimeClockEntryRow | null;
  recentEntries: TimeClockEntryRow[];
  todayShifts: ClockShiftOption[];
  schemaPending?: boolean;
  forcePersonalMode?: boolean;
}

export function TimeClockWidget({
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
  const [lastOvertimeGenerated, setLastOvertimeGenerated] = useState<{
    minutes: number;
    isOrg: boolean;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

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
    setBusy(true);
    try {
      const supabase = createClient();
      const chosenShift = todayShifts.find((shift) => shift.id === selectedShiftId) ?? null;
      const result = await clockInShift(
        supabase,
        forcePersonalMode
          ? {
              organizationId: null,
              shiftId: chosenShift?.organizationId === null ? chosenShift.id : null,
            }
          : {
              organizationId: chosenShift ? chosenShift.organizationId : primaryOrgId,
              shiftId: chosenShift?.id ?? null,
            },
      );

      if (!result.ok) {
        setError(result.error);
        return;
      }

      setLastOvertimeGenerated(null);
      setActiveEntry(result.data);
      setNowMs(Date.now());
      router.refresh();
    } catch {
      setError('Error de conexión al fichar entrada.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClockOut() {
    if (busy || !activeEntry) return;
    setError(null);
    setBusy(true);
    try {
      const supabase = createClient();
      const result = await clockOutShift(supabase, {
        entryId: activeEntry.id,
      });

      if (!result.ok) {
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
      setError('Error de conexión al fichar salida.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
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
          <button
            type="button"
            disabled={busy}
            onClick={handleClockOut}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            Fichar salida
          </button>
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
