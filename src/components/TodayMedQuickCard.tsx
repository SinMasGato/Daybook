'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Lock, Pill, RotateCcw } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  summarizeMedSlots,
  type TodayMedSlotSummary,
  type TodayMedSummary,
} from '@/lib/services/dashboardService';
import {
  mapMedLogErrorMessage,
  validateQuickMedLogInput,
} from '@/lib/validation/medications';
import {
  enqueueOfflineMedMutation,
  isOfflineNetworkError,
} from '@/lib/offlineMutationQueue';

interface TodayMedQuickCardProps {
  userId: string;
  logDate: string;
  initialSummary: TodayMedSummary;
  nowTimeStr: string;
}

interface UndoAction {
  medicationId: string;
  scheduledTime: string;
  medicationName: string;
  previousTaken: boolean;
}

export function TodayMedQuickCard({
  userId,
  logDate,
  initialSummary,
  nowTimeStr,
}: TodayMedQuickCardProps) {
  const router = useRouter();
  const [slots, setSlots] = useState<TodayMedSlotSummary[]>(initialSummary.slots);
  const [prevInitialSummary, setPrevInitialSummary] = useState<TodayMedSummary>(initialSummary);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (initialSummary !== prevInitialSummary) {
    setPrevInitialSummary(initialSummary);
    if (!busy && !undoAction) {
      setSlots(initialSummary.slots);
    }
  }

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const clearUndoTimer = () => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  };

  const summary = summarizeMedSlots(slots, nowTimeStr);

  const handleMarkTaken = async (slot: TodayMedSlotSummary) => {
    if (busy) return;

    const validation = validateQuickMedLogInput({
      userId,
      medicationId: slot.medicationId,
      logDate,
      scheduledTime: slot.scheduledTime,
    });
    if (!validation.ok) {
      setErrorMsg(validation.error);
      return;
    }

    setErrorMsg(null);
    setOfflineNotice(null);
    setBusy(true);
    clearUndoTimer();
    const previousSlots = slots;
    const takenAt = new Date().toISOString();

    setSlots((current) =>
      current.map((item) =>
        item.medicationId === slot.medicationId && item.scheduledTime === slot.scheduledTime
          ? { ...item, taken: true }
          : item,
      ),
    );

    const queueOffline = async () => {
      const queued = await enqueueOfflineMedMutation({
        userId,
        medicationId: slot.medicationId,
        logDate,
        scheduledTime: slot.scheduledTime,
        taken: true,
        takenAt,
      });
      if (!queued.ok) {
        setSlots(previousSlots);
        setErrorMsg(queued.error);
        return false;
      }
      setOfflineNotice('Guardado sin conexión · se enviará al recuperar cobertura');
      return true;
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const queuedOk = await queueOffline();
      setBusy(false);
      if (!queuedOk) return;
    } else {
      try {
        const supabase = createClient();
        const { error } = await supabase.from('medication_logs').upsert(
          {
            user_id: userId,
            medication_id: slot.medicationId,
            log_date: logDate,
            scheduled_time: slot.scheduledTime,
            taken: true,
            taken_at: takenAt,
          },
          { onConflict: 'medication_id,log_date,scheduled_time' },
        );

        if (error) {
          if (isOfflineNetworkError(error)) {
            const queuedOk = await queueOffline();
            setBusy(false);
            if (!queuedOk) return;
          } else {
            setBusy(false);
            setSlots(previousSlots);
            setErrorMsg(mapMedLogErrorMessage(error));
            return;
          }
        } else {
          setBusy(false);
          router.refresh();
        }
      } catch (caught) {
        if (isOfflineNetworkError(caught)) {
          const queuedOk = await queueOffline();
          setBusy(false);
          if (!queuedOk) return;
        } else {
          setBusy(false);
          setSlots(previousSlots);
          setErrorMsg(
            mapMedLogErrorMessage(
              caught instanceof Error
                ? { message: caught.message }
                : (caught as { code?: string | null; message?: string | null } | null),
            ),
          );
          return;
        }
      }
    }

    setUndoAction({
      medicationId: slot.medicationId,
      scheduledTime: slot.scheduledTime,
      medicationName: slot.name,
      previousTaken: false,
    });
    undoTimerRef.current = setTimeout(() => {
      setUndoAction(null);
      undoTimerRef.current = null;
    }, 6000);
  };

  const handleUndo = async () => {
    if (busy || !undoAction) return;

    const action = undoAction;
    clearUndoTimer();
    setUndoAction(null);
    setErrorMsg(null);
    setOfflineNotice(null);
    setBusy(true);
    const previousSlots = slots;

    setSlots((current) =>
      current.map((item) =>
        item.medicationId === action.medicationId && item.scheduledTime === action.scheduledTime
          ? { ...item, taken: action.previousTaken }
          : item,
      ),
    );

    const queueOfflineUndo = async () => {
      const queued = await enqueueOfflineMedMutation({
        userId,
        medicationId: action.medicationId,
        logDate,
        scheduledTime: action.scheduledTime,
        taken: action.previousTaken,
        takenAt: null,
      });
      if (!queued.ok) {
        setSlots(previousSlots);
        setErrorMsg(queued.error);
        return false;
      }
      setOfflineNotice('Guardado sin conexión · se enviará al recuperar cobertura');
      return true;
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await queueOfflineUndo();
      setBusy(false);
      return;
    }

    try {
      const supabase = createClient();
      const { error } = await supabase.from('medication_logs').upsert(
        {
          user_id: userId,
          medication_id: action.medicationId,
          log_date: logDate,
          scheduled_time: action.scheduledTime,
          taken: action.previousTaken,
          taken_at: null,
        },
        { onConflict: 'medication_id,log_date,scheduled_time' },
      );

      setBusy(false);

      if (error) {
        if (isOfflineNetworkError(error)) {
          await queueOfflineUndo();
          return;
        }
        setSlots(previousSlots);
        setErrorMsg(mapMedLogErrorMessage(error));
        return;
      }

      router.refresh();
    } catch (caught) {
      setBusy(false);
      if (isOfflineNetworkError(caught)) {
        await queueOfflineUndo();
        return;
      }
      setSlots(previousSlots);
      setErrorMsg(
        mapMedLogErrorMessage(
          caught instanceof Error
            ? { message: caught.message }
            : (caught as { code?: string | null; message?: string | null } | null),
        ),
      );
    }
  };

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Pill className="h-4 w-4 text-[#2D6A4F]" />
          <h2 className="text-sm font-bold text-ink">Tomas de hoy</h2>
          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
            <Lock className="h-2.5 w-2.5" />
            Privado
          </span>
        </div>
        <Link href="/meds" className="text-xs font-semibold text-brand-primary hover:underline">
          Abrir medicación
        </Link>
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-2">
        <p className="text-xl font-bold tabular-nums text-ink">
          {summary.takenCount} / {summary.totalSlots}{' '}
          <span className="text-xs font-medium text-ink-subtle">tomas completadas</span>
        </p>
      </div>

      {summary.totalSlots > 0 ? (
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-[#2D6A4F] transition-all"
            style={{
              width: `${Math.round((summary.takenCount / summary.totalSlots) * 100)}%`,
            }}
          />
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border-subtle bg-surface-muted px-3.5 py-2.5 text-xs text-ink-muted">
        {summary.nextPendingSlot ? (
          <>
            <p className="min-w-0">
              Próxima pendiente:{' '}
              <strong className="text-ink">
                {summary.nextPendingSlot.name}
                {summary.nextPendingSlot.dosage ? ` (${summary.nextPendingSlot.dosage})` : ''}
              </strong>{' '}
              ·{' '}
              <span className="font-semibold tabular-nums">
                {summary.nextPendingSlot.scheduledTime}
              </span>
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleMarkTaken(summary.nextPendingSlot!)}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#2D6A4F] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#245740] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" />
              Marcar tomada
            </button>
          </>
        ) : summary.totalSlots > 0 ? (
          <p className="font-medium text-emerald-800">
            ¡Todo al día! Has completado todas las tomas de hoy.
          </p>
        ) : (
          <p className="text-ink-subtle">No tienes tomas activas configuradas para hoy.</p>
        )}
      </div>

      {undoAction ? (
        <div
          role="status"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-950"
        >
          <p className="min-w-0 truncate">
            Marcada como tomada: <strong>{undoAction.medicationName}</strong> (
            <span className="tabular-nums">{undoAction.scheduledTime}</span>)
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={handleUndo}
            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-emerald-300 bg-surface-card px-2.5 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100 disabled:opacity-60"
          >
            <RotateCcw className="h-3 w-3" />
            Deshacer
          </button>
        </div>
      ) : null}

      {offlineNotice ? (
        <p role="status" className="mt-2 text-xs font-medium text-amber-800">
          {offlineNotice}
        </p>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
          {errorMsg}
        </p>
      ) : null}
    </div>
  );
}
