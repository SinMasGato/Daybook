'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Loader2,
  Pause,
  Pencil,
  Pill,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { Database } from '@/types/database';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  addDaysToIsoDate,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
  isMedicationScheduledOnDate,
} from '@/lib/time';
import {
  computeMedicationWeeklyStreak,
  findNextPendingMedicationSlot,
  formatMedicationDosageLabel,
  type MedicationDayStripItem,
} from '@/lib/services/medicationAdherenceService';
import {
  mapMedLogErrorMessage,
  medicationSchema,
} from '@/lib/validation/medications';
import {
  enqueueOfflineMedMutation,
  isOfflineNetworkError,
} from '@/lib/offlineMutationQueue';

type MedicationRow = Database['public']['Tables']['medications']['Row'];
type MedicationLogRow = Database['public']['Tables']['medication_logs']['Row'];

interface MedsChecklistProps {
  sectionMode?: 'all' | 'today' | 'catalog';
  userId: string;
  timeZone: string;
  logDate: string;
  todayDateStr?: string;
  medications: MedicationRow[];
  initialLogs: MedicationLogRow[];
  focusNext?: boolean;
  initialNowTimeStr?: string;
  weekStrip?: MedicationDayStripItem[];
}

interface SlotState {
  taken: boolean;
  takenAt: string | null;
}

interface UndoAction {
  key: string;
  medicationId: string;
  scheduledTime: string;
  medicationName: string;
  previous: SlotState;
}

const UNDO_TIMEOUT_MS = 6000;

const WEEKDAY_OPTIONS: Array<{ isoDay: number; label: string; fullName: string }> = [
  { isoDay: 1, label: 'L', fullName: 'Lunes' },
  { isoDay: 2, label: 'M', fullName: 'Martes' },
  { isoDay: 3, label: 'X', fullName: 'Miércoles' },
  { isoDay: 4, label: 'J', fullName: 'Jueves' },
  { isoDay: 5, label: 'V', fullName: 'Viernes' },
  { isoDay: 6, label: 'S', fullName: 'Sábado' },
  { isoDay: 7, label: 'D', fullName: 'Domingo' },
];

function formatDaysOfWeekBadge(daysOfWeek: number[] | null | undefined): string {
  if (!daysOfWeek || daysOfWeek.length === 0 || daysOfWeek.length === 7) {
    return 'Todos los días';
  }
  const uniqueSorted = Array.from(new Set(daysOfWeek))
    .filter((d) => d >= 1 && d <= 7)
    .sort((a, b) => a - b);
  if (uniqueSorted.length === 0 || uniqueSorted.length === 7) {
    return 'Todos los días';
  }
  return uniqueSorted
    .map((d) => WEEKDAY_OPTIONS.find((opt) => opt.isoDay === d)?.label ?? '')
    .filter(Boolean)
    .join(' · ');
}

function slotKey(medicationId: string, scheduledTime: string): string {
  return `${medicationId}__${scheduledTime}`;
}

function buildSlotStateMap(logs: MedicationLogRow[]): Map<string, SlotState> {
  const map = new Map<string, SlotState>();
  for (const log of logs) {
    map.set(slotKey(log.medication_id, log.scheduled_time), {
      taken: log.taken,
      takenAt: log.taken_at,
    });
  }
  return map;
}

export function MedsChecklist({
  sectionMode = 'all',
  userId,
  timeZone,
  logDate,
  todayDateStr,
  medications,
  initialLogs,
  focusNext = false,
  initialNowTimeStr,
  weekStrip,
}: MedsChecklistProps) {
  const router = useRouter();
  const effectiveToday = todayDateStr ?? logDate;
  const yesterdayDateStr = addDaysToIsoDate(effectiveToday, -1);
  const minDateStr = addDaysToIsoDate(effectiveToday, -14);
  const isToday = logDate === effectiveToday;
  const [nowTimeStr] = useState(
    () => initialNowTimeStr ?? getLocalDateParts(new Date(), timeZone).timeStr,
  );
  const focusedSlotRef = useRef<HTMLLIElement | null>(null);
  const hasScrolledToFocusRef = useRef(false);

  const [slotStates, setSlotStates] = useState<Map<string, SlotState>>(() =>
    buildSlotStateMap(initialLogs),
  );
  const [medList, setMedList] = useState<MedicationRow[]>(medications);
  const [prevMedications, setPrevMedications] = useState(medications);
  const [prevLogDate, setPrevLogDate] = useState(logDate);
  const [prevInitialLogs, setPrevInitialLogs] = useState(initialLogs);

  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);

  if (medications !== prevMedications) {
    setPrevMedications(medications);
    setMedList(medications);
  }

  if (logDate !== prevLogDate || initialLogs !== prevInitialLogs) {
    const dateChanged = logDate !== prevLogDate;
    setPrevLogDate(logDate);
    setPrevInitialLogs(initialLogs);
    setSlotStates(buildSlotStateMap(initialLogs));
    if (dateChanged) {
      setUndoAction(null);
      setStatusError(null);
    }
  }

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<MedicationRow | null>(null);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [times, setTimes] = useState<string[]>(['08:00']);
  const [newTimeInput, setNewTimeInput] = useState('20:00');
  const [daysOfWeek, setDaysOfWeek] = useState<number[] | null>(null);
  const [isPrn, setIsPrn] = useState(false);
  const [stockRemainingInput, setStockRemainingInput] = useState('');
  const [lowStockThresholdInput, setLowStockThresholdInput] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const dailySlots = useMemo(() => {
    const list: Array<{
      key: string;
      medication: MedicationRow;
      scheduledTime: string;
    }> = [];

    for (const med of medList) {
      if (!med.active || med.is_prn === true) continue;
      if (!isMedicationScheduledOnDate(med.days_of_week, logDate)) continue;
      for (const scheduledTime of med.schedule_times) {
        list.push({
          key: slotKey(med.id, scheduledTime),
          medication: med,
          scheduledTime,
        });
      }
    }

    return list.sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));
  }, [medList, logDate]);

  const prnMedications = useMemo(
    () => medList.filter((med) => med.active && med.is_prn === true),
    [medList],
  );

  async function adjustMedicationStock(medicationId: string, delta: -1 | 1) {
    const targetMed = medList.find((m) => m.id === medicationId);
    if (!targetMed || targetMed.stock_remaining == null) return;
    const nextStock =
      delta < 0
        ? Math.max(0, targetMed.stock_remaining + delta)
        : Math.min(10000, targetMed.stock_remaining + delta);
    if (nextStock === targetMed.stock_remaining) return;

    setMedList((prev) =>
      prev.map((m) => (m.id === medicationId ? { ...m, stock_remaining: nextStock } : m)),
    );

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('medications')
        .update({ stock_remaining: nextStock })
        .eq('id', medicationId)
        .eq('user_id', userId);
      if (error && !isMissingSchemaError(error)) {
        // Ignorar errores no bloqueantes de stock para no revertir la toma.
      }
    } catch {
      // Ignorar errores de red al ajustar stock.
    }
  }

  async function persistSlot(
    medicationId: string,
    scheduledTime: string,
    nextState: SlotState,
  ): Promise<{ ok: boolean; offlineQueued: boolean }> {
    setOfflineNotice(null);

    const queueOffline = async (): Promise<{ ok: boolean; offlineQueued: boolean }> => {
      const queued = await enqueueOfflineMedMutation({
        userId,
        medicationId,
        logDate,
        scheduledTime,
        taken: nextState.taken,
        takenAt: nextState.takenAt,
      });
      if (!queued.ok) {
        setStatusError(queued.error);
        return { ok: false, offlineQueued: false };
      }
      setOfflineNotice('Guardado sin conexión · se enviará al recuperar cobertura');
      return { ok: true, offlineQueued: true };
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return queueOffline();
    }

    try {
      const supabase = createClient();
      const { error } = await supabase.from('medication_logs').upsert(
        {
          user_id: userId,
          medication_id: medicationId,
          log_date: logDate,
          scheduled_time: scheduledTime,
          taken: nextState.taken,
          taken_at: nextState.takenAt,
        },
        { onConflict: 'medication_id,log_date,scheduled_time' },
      );

      if (error) {
        if (isOfflineNetworkError(error)) {
          return queueOffline();
        }
        setStatusError(mapMedLogErrorMessage(error));
        return { ok: false, offlineQueued: false };
      }
      return { ok: true, offlineQueued: false };
    } catch (caught) {
      if (isOfflineNetworkError(caught)) {
        return queueOffline();
      }
      setStatusError(
        mapMedLogErrorMessage(
          caught instanceof Error
            ? { message: caught.message }
            : (caught as { code?: string | null; message?: string | null } | null),
        ),
      );
      return { ok: false, offlineQueued: false };
    }
  }

  async function handleToggleSlot(medication: MedicationRow, scheduledTime: string) {
    setStatusError(null);
    const key = slotKey(medication.id, scheduledTime);
    const previous = slotStates.get(key) ?? { taken: false, takenAt: null };
    const nextState: SlotState = previous.taken
      ? { taken: false, takenAt: null }
      : { taken: true, takenAt: new Date().toISOString() };

    setSlotStates((prev) => {
      const next = new Map(prev);
      next.set(key, nextState);
      return next;
    });

    const result = await persistSlot(medication.id, scheduledTime, nextState);
    if (!result.ok) {
      setSlotStates((prev) => {
        const next = new Map(prev);
        next.set(key, previous);
        return next;
      });
      return;
    }

    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoAction({
      key,
      medicationId: medication.id,
      scheduledTime,
      medicationName: medication.name,
      previous,
    });
    undoTimerRef.current = setTimeout(() => {
      setUndoAction(null);
    }, UNDO_TIMEOUT_MS);

    await adjustMedicationStock(medication.id, nextState.taken ? -1 : 1);

    if (!result.offlineQueued) {
      router.refresh();
    }
  }

  async function handleRegisterPrnDose(medication: MedicationRow) {
    setStatusError(null);
    const nowHHMM = getLocalDateParts(new Date(), timeZone).timeStr;
    const key = slotKey(medication.id, nowHHMM);
    const previous = slotStates.get(key) ?? { taken: false, takenAt: null };
    if (previous.taken) {
      setStatusError(
        `Ya registraste una dosis de rescate a las ${nowHHMM}. Espera al siguiente minuto para registrar otra.`,
      );
      return;
    }

    const nextState: SlotState = { taken: true, takenAt: new Date().toISOString() };
    setSlotStates((prev) => {
      const next = new Map(prev);
      next.set(key, nextState);
      return next;
    });

    const result = await persistSlot(medication.id, nowHHMM, nextState);
    if (!result.ok) {
      setSlotStates((prev) => {
        const next = new Map(prev);
        next.set(key, previous);
        return next;
      });
      return;
    }

    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoAction({
      key,
      medicationId: medication.id,
      scheduledTime: nowHHMM,
      medicationName: medication.name,
      previous,
    });
    undoTimerRef.current = setTimeout(() => {
      setUndoAction(null);
    }, UNDO_TIMEOUT_MS);

    await adjustMedicationStock(medication.id, -1);

    if (!result.offlineQueued) {
      router.refresh();
    }
  }

  async function handleUndo() {
    if (!undoAction) return;
    const action = undoAction;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoAction(null);

    setSlotStates((prev) => {
      const next = new Map(prev);
      next.set(action.key, action.previous);
      return next;
    });

    const result = await persistSlot(action.medicationId, action.scheduledTime, action.previous);
    if (!result.ok) {
      setSlotStates((prev) => {
        const next = new Map(prev);
        next.set(action.key, {
          taken: !action.previous.taken,
          takenAt: action.previous.taken ? null : new Date().toISOString(),
        });
        return next;
      });
      return;
    }

    await adjustMedicationStock(action.medicationId, action.previous.taken ? -1 : 1);

    if (!result.offlineQueued) {
      router.refresh();
    }
  }

  function openNewMedModal() {
    setEditingMed(null);
    setName('');
    setDosage('');
    setTimes(['08:00']);
    setNewTimeInput('20:00');
    setDaysOfWeek(null);
    setIsPrn(false);
    setStockRemainingInput('');
    setLowStockThresholdInput('');
    setNotes('');
    setActive(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditMedModal(med: MedicationRow) {
    setEditingMed(med);
    setName(med.name);
    setDosage(med.dosage ?? '');
    setTimes([...med.schedule_times]);
    setNewTimeInput('20:00');
    setDaysOfWeek(med.days_of_week && med.days_of_week.length > 0 ? [...med.days_of_week] : null);
    setIsPrn(med.is_prn === true);
    setStockRemainingInput(med.stock_remaining != null ? String(med.stock_remaining) : '');
    setLowStockThresholdInput(
      med.low_stock_threshold != null ? String(med.low_stock_threshold) : '',
    );
    setNotes(med.notes ?? '');
    setActive(med.active);
    setFormError(null);
    setModalOpen(true);
  }

  function toggleWeekday(isoDay: number) {
    setFormError(null);
    setDaysOfWeek((prev) => {
      const current = prev ?? WEEKDAY_OPTIONS.map((o) => o.isoDay);
      const exists = current.includes(isoDay);
      const next = exists
        ? current.filter((d) => d !== isoDay)
        : [...current, isoDay].sort((a, b) => a - b);
      if (next.length === 7) return null;
      return next;
    });
  }

  function addTimeSlot() {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(newTimeInput)) {
      setFormError('Introduce una hora válida en formato HH:MM.');
      return;
    }
    setFormError(null);
    setTimes((prev) => Array.from(new Set([...prev, newTimeInput])).sort());
  }

  function removeTimeSlot(value: string) {
    setTimes((prev) => prev.filter((t) => t !== value));
  }

  async function handleSaveMed(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const parsedStockRemaining =
      stockRemainingInput.trim() === '' ? null : Number(stockRemainingInput.trim());
    const parsedLowStockThreshold =
      lowStockThresholdInput.trim() === '' ? null : Number(lowStockThresholdInput.trim());

    const parsed = medicationSchema.safeParse({
      name,
      dosage: dosage.trim() ? dosage.trim() : null,
      is_prn: isPrn,
      schedule_times: isPrn ? [] : times,
      days_of_week: isPrn ? null : daysOfWeek,
      stock_remaining: parsedStockRemaining,
      low_stock_threshold: parsedLowStockThreshold,
      notes: notes.trim() ? notes.trim() : null,
      active,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del medicamento.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const basePayload = {
        name: parsed.data.name,
        dosage: parsed.data.dosage ?? null,
        schedule_times: parsed.data.schedule_times,
        notes: parsed.data.notes ?? null,
        active: parsed.data.active,
      };
      const payload020 = {
        ...basePayload,
        days_of_week: parsed.data.days_of_week,
      };
      const fullPayload = {
        ...payload020,
        is_prn: parsed.data.is_prn,
        stock_remaining: parsed.data.stock_remaining,
        low_stock_threshold: parsed.data.low_stock_threshold,
      };

      let { error } = editingMed
        ? await supabase
            .from('medications')
            .update(fullPayload)
            .eq('id', editingMed.id)
            .eq('user_id', userId)
        : await supabase.from('medications').insert({ ...fullPayload, user_id: userId });

      if (error && isMissingSchemaError(error)) {
        if (parsed.data.is_prn) {
          setFormError(
            'Falta aplicar la migración 026 para guardar medicación a demanda (PRN).',
          );
          setSaving(false);
          return;
        }
        const retry020Res = editingMed
          ? await supabase
              .from('medications')
              .update(payload020)
              .eq('id', editingMed.id)
              .eq('user_id', userId)
          : await supabase.from('medications').insert({ ...payload020, user_id: userId });
        error = retry020Res.error;

        if (error && isMissingSchemaError(error)) {
          if (parsed.data.days_of_week !== null) {
            setFormError(
              'Falta aplicar la migración 020 para guardar pautas por días concretos. Selecciona "Todos los días" mientras tanto.',
            );
            setSaving(false);
            return;
          }
          const retryBaseRes = editingMed
            ? await supabase
                .from('medications')
                .update(basePayload)
                .eq('id', editingMed.id)
                .eq('user_id', userId)
            : await supabase.from('medications').insert({ ...basePayload, user_id: userId });
          error = retryBaseRes.error;
        }
      }

      if (error) {
        setFormError('No se pudo guardar el medicamento.');
        setSaving(false);
        return;
      }

      setModalOpen(false);
      router.refresh();
    } catch {
      setFormError('Error de conexión al guardar el medicamento.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(med: MedicationRow) {
    const supabase = createClient();
    const { error } = await supabase
      .from('medications')
      .update({ active: !med.active })
      .eq('id', med.id)
      .eq('user_id', userId);

    if (error) {
      setStatusError('No se pudo cambiar el estado del medicamento.');
      return;
    }
    router.refresh();
  }

  async function handleDeleteMed(med: MedicationRow) {
    const supabase = createClient();
    const { error } = await supabase
      .from('medications')
      .delete()
      .eq('id', med.id)
      .eq('user_id', userId);

    if (error) {
      setStatusError('No se pudo eliminar el medicamento.');
      return;
    }
    router.refresh();
  }

  const completedCount = dailySlots.filter((s) => slotStates.get(s.key)?.taken).length;
  const pendingSlots = dailySlots.filter((s) => !slotStates.get(s.key)?.taken);
  const takenSlots = dailySlots.filter((s) => slotStates.get(s.key)?.taken);

  const nextPendingSlot = useMemo(() => {
    if (!focusNext || !isToday) return null;
    const logsForNext = Array.from(slotStates.entries()).map(([key, state]) => {
      const [medication_id, scheduled_time] = key.split('__');
      return { medication_id, scheduled_time, taken: state.taken };
    });
    return findNextPendingMedicationSlot({
      medications: medList,
      logs: logsForNext,
      todayDateStr: logDate,
      nowTimeStr,
    });
  }, [focusNext, isToday, slotStates, medList, logDate, nowTimeStr]);

  function renderStockBadge(med: MedicationRow) {
    if (med.stock_remaining == null) return null;
    const stock = med.stock_remaining;
    const threshold = med.low_stock_threshold;
    if (stock === 0) {
      return (
        <span className="inline-flex items-center rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200/80">
          Sin stock (0 dosis)
        </span>
      );
    }
    if (threshold != null && stock <= threshold) {
      return (
        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200/80">
          Quedan {stock} dosis · Reponer pronto
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">
        Quedan {stock} dosis
      </span>
    );
  }

  useEffect(() => {
    if (!focusNext || !nextPendingSlot || hasScrolledToFocusRef.current) return;
    if (focusedSlotRef.current) {
      hasScrolledToFocusRef.current = true;
      focusedSlotRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusNext, nextPendingSlot]);

  const showToday = sectionMode === 'all' || sectionMode === 'today';
  const showCatalog = sectionMode === 'all' || sectionMode === 'catalog';
  const weeklyStreak = useMemo(
    () => (weekStrip && weekStrip.length > 0 ? computeMedicationWeeklyStreak(weekStrip) : 0),
    [weekStrip],
  );

  return (
    <section className="space-y-5">
      {showToday ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-ink">Medicinas</h1>
              <p className="text-xs tabular-nums text-ink-subtle">
                {isToday ? `Hoy · ${formatShortDateEs(logDate)}` : formatShortDateEs(logDate)}:{' '}
                {completedCount}/{dailySlots.length} tomas completadas
              </p>
            </div>
            {sectionMode === 'all' ? (
              <button
                type="button"
                onClick={openNewMedModal}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-2xl bg-[#2D6A4F] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98]"
              >
                <Plus className="h-4 w-4" />
                Añadir medicina
              </button>
            ) : null}
          </div>

      {/* Tira semanal interactiva de 7 días */}
      {sectionMode === 'today' && weekStrip && weekStrip.length > 0 ? (
        <div className="space-y-2 rounded-2xl border border-border-subtle bg-surface-card p-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
              Últimos 7 días
            </span>
            {weeklyStreak > 0 ? (
              <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                Racha: {weeklyStreak} {weeklyStreak === 1 ? 'día' : 'días'}
              </span>
            ) : null}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {weekStrip.map((day) => {
              const isSelected = day.dateStr === logDate;
              const dotClass =
                day.status === 'complete'
                  ? 'bg-emerald-500'
                  : day.status === 'partial'
                    ? 'bg-amber-500'
                    : day.status === 'missed'
                      ? 'bg-rose-500'
                      : day.status === 'pending'
                        ? 'bg-blue-500 dark:bg-blue-400'
                        : 'bg-border-subtle';

              return (
                <button
                  key={day.dateStr}
                  type="button"
                  onClick={() =>
                    router.push(
                      day.dateStr === effectiveToday ? '/meds' : `/meds?date=${day.dateStr}`,
                    )
                  }
                  aria-current={isSelected ? 'date' : undefined}
                  aria-label={`${day.weekdayShort} ${day.dayNumber}: ${day.takenCount} de ${day.scheduledCount} tomas`}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-center transition ${
                    isSelected
                      ? 'border-[#2D6A4F] bg-[#2D6A4F]/10 text-ink ring-1 ring-[#2D6A4F]/40 dark:border-emerald-400 dark:bg-emerald-500/15'
                      : 'border-border-subtle bg-surface-muted/60 text-ink-muted hover:bg-surface-muted hover:text-ink'
                  }`}
                >
                  <span className="text-[10px] font-semibold uppercase text-ink-subtle">
                    {day.weekdayShort}
                  </span>
                  <span className="text-xs font-bold tabular-nums">{day.dayNumber}</span>
                  <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Navegación rápida de fecha (hasta 14 días atrás) */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border-subtle bg-surface-card p-2.5 shadow-xs">
        <button
          type="button"
          onClick={() => router.push('/meds')}
          className={`min-h-9 rounded-xl px-3 text-xs font-semibold transition ${
            isToday
              ? 'bg-[#2D6A4F] text-white'
              : 'border border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
          }`}
        >
          Hoy
        </button>
        <button
          type="button"
          onClick={() => router.push(`/meds?date=${yesterdayDateStr}`)}
          className={`min-h-9 rounded-xl px-3 text-xs font-semibold transition ${
            logDate === yesterdayDateStr
              ? 'bg-[#2D6A4F] text-white'
              : 'border border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
          }`}
        >
          Ayer
        </button>
        <label className="ml-auto flex items-center gap-2 text-xs font-medium text-ink-muted">
          <span>Fecha</span>
          <input
            type="date"
            min={minDateStr}
            max={effectiveToday}
            value={logDate}
            onChange={(e) => {
              const nextDate = e.target.value;
              if (nextDate && nextDate >= minDateStr && nextDate <= effectiveToday) {
                router.push(nextDate === effectiveToday ? '/meds' : `/meds?date=${nextDate}`);
              }
            }}
            aria-label="Seleccionar fecha de medicación"
            className="min-h-9 rounded-xl border border-stone-200 bg-surface-muted px-2.5 text-xs tabular-nums text-ink outline-none focus:border-[#2D6A4F]"
          />
        </label>
      </div>

      {offlineNotice ? (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
        >
          {offlineNotice}
        </div>
      ) : null}

      {statusError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {statusError}
        </div>
      ) : null}

      {undoAction ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-xs"
        >
          <span className="tabular-nums">
            {undoAction.medicationName} ({undoAction.scheduledTime}) actualizado.
          </span>
          <button
            type="button"
            onClick={handleUndo}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-900 px-3 text-xs font-semibold text-white transition active:scale-[0.98] hover:bg-amber-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Deshacer
          </button>
        </div>
      ) : null}

      {/* Tomas pendientes de hoy */}
      <div className="space-y-2.5">
        <h2 className="px-1 text-xs font-semibold tracking-wider text-ink-subtle uppercase">
          Tomas pendientes de hoy ({pendingSlots.length})
        </h2>
        {dailySlots.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-surface-card px-4 py-8 text-center">
            <Pill className="mb-2 h-8 w-8 text-stone-300" />
            <p className="text-sm font-medium text-ink">Sin tomas programadas hoy</p>
            <p className="mt-1 text-xs text-ink-subtle">Añade un medicamento activo para empezar.</p>
          </div>
        ) : pendingSlots.length === 0 ? (
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-4 text-sm font-medium text-emerald-800">
            ¡Todo listo por hoy! No te quedan tomas pendientes.
          </div>
        ) : (
          <ul className="space-y-2.5">
            {pendingSlots.map(({ key, medication, scheduledTime }) => {
              const isNextFocused = nextPendingSlot?.key === key;
              return (
                <li
                  key={key}
                  ref={isNextFocused ? focusedSlotRef : null}
                  className={`flex items-center justify-between gap-3 rounded-2xl border bg-surface-card px-4 py-3.5 shadow-sm ${
                    isNextFocused
                      ? 'border-[#2D6A4F]/40 ring-2 ring-[#2D6A4F] ring-offset-2'
                      : 'border-border-subtle'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Pill className="h-5 w-5 shrink-0 text-[#2D6A4F]/70" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">
                        {medication.name}
                        {formatMedicationDosageLabel(medication.dosage) ? (
                          <span className="font-normal text-ink-subtle">
                            {' '}
                            · {formatMedicationDosageLabel(medication.dosage)}
                          </span>
                        ) : null}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <p className="text-xs tabular-nums text-ink-subtle">
                          Programada: {scheduledTime}
                        </p>
                        {isNextFocused ? (
                          <span className="inline-flex items-center rounded-full bg-[#2D6A4F]/10 px-2 py-0.5 text-[10px] font-semibold text-[#2D6A4F]">
                            Siguiente toma
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleSlot(medication, scheduledTime)}
                    className="inline-flex min-h-11 shrink-0 select-none items-center justify-center rounded-xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white shadow-xs transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98]"
                  >
                    Tomar
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Tomas ya completadas */}
      {takenSlots.length > 0 ? (
        <div className="space-y-2">
          <h2 className="px-1 text-xs font-semibold tracking-wider text-ink-subtle uppercase">
            Ya tomadas ({takenSlots.length})
          </h2>
          <ul className="space-y-2">
            {takenSlots.map(({ key, medication, scheduledTime }) => {
              const state = slotStates.get(key) ?? { taken: true, takenAt: null };
              return (
                <li
                  key={key}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200/70 bg-emerald-50/50 px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-emerald-900 line-through">
                        {medication.name}
                        {medication.dosage ? ` · ${medication.dosage}` : ''}
                      </p>
                      <p className="text-xs tabular-nums text-emerald-700/80">
                        {scheduledTime}
                        {state.takenAt
                          ? ` · Tomada a las ${formatTimeInZone(state.takenAt, timeZone)}`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleSlot(medication, scheduledTime)}
                    className="inline-flex min-h-10 shrink-0 select-none items-center gap-1 rounded-xl border border-emerald-200 bg-surface-card px-3 text-xs font-semibold text-emerald-800 transition-all duration-150 hover:bg-emerald-50 active:scale-[0.98]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Deshacer
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {/* Medicación a demanda (PRN / rescate) */}
      {prnMedications.length > 0 ? (
        <div className="space-y-2.5">
          <h2 className="px-1 text-xs font-semibold tracking-wider text-ink-subtle uppercase">
            Medicación a demanda (PRN / rescate)
          </h2>
          <ul className="space-y-2.5">
            {prnMedications.map((med) => {
              const prnDosesToday = Array.from(slotStates.entries())
                .filter(([key, state]) => key.startsWith(`${med.id}__`) && state.taken)
                .map(([key, state]) => ({
                  scheduledTime: key.split('__')[1] ?? '',
                  takenAt: state.takenAt,
                }))
                .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));

              return (
                <li
                  key={med.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface-card px-4 py-3.5 shadow-sm"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold text-ink">
                        {med.name}
                        {formatMedicationDosageLabel(med.dosage) ? (
                          <span className="font-normal text-ink-subtle">
                            {' '}
                            · {formatMedicationDosageLabel(med.dosage)}
                          </span>
                        ) : null}
                      </p>
                      <span className="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200/70">
                        A demanda
                      </span>
                      {renderStockBadge(med)}
                    </div>
                    {prnDosesToday.length > 0 ? (
                      <p className="text-xs tabular-nums text-ink-subtle">
                        Registradas hoy:{' '}
                        {prnDosesToday.map((d) => d.scheduledTime).join(', ')}
                      </p>
                    ) : (
                      <p className="text-xs text-ink-subtle">Sin tomas registradas hoy</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRegisterPrnDose(med)}
                    className="inline-flex min-h-11 shrink-0 select-none items-center justify-center rounded-xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white shadow-xs transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98]"
                  >
                    Registrar dosis ahora
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

        </>
      ) : null}

      {/* Catálogo de medicamentos */}
      {showCatalog ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="px-1 text-xs font-semibold tracking-wider text-ink-subtle uppercase">
              Catálogo
            </h2>
            {sectionMode === 'catalog' ? (
              <button
                type="button"
                onClick={openNewMedModal}
                className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-xl bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98]"
              >
                <Plus className="h-4 w-4" />
                Añadir medicina
              </button>
            ) : null}
          </div>
        {medList.length === 0 ? (
          <p className="px-1 text-xs text-ink-subtle">No has añadido medicamentos todavía.</p>
        ) : (
          <ul className="space-y-2">
            {medList.map((med) => (
              <li
                key={med.id}
                className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 shadow-sm ${
                  med.active
                    ? 'border-border-subtle bg-surface-card'
                    : 'border-stone-200/80 bg-stone-100/80 opacity-75'
                }`}
              >
                <div className="min-w-0 space-y-1.5">
                  <p className="truncate text-sm font-semibold text-ink">
                    {med.name}
                    {!med.active ? (
                      <span className="ml-1.5 text-xs font-normal text-ink-subtle">(Pausada)</span>
                    ) : null}
                  </p>
                  {formatMedicationDosageLabel(med.dosage) ? (
                    <p className="text-xs text-ink-subtle">
                      {formatMedicationDosageLabel(med.dosage)}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-1.5">
                    {med.is_prn ? (
                      <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-800 ring-1 ring-indigo-200/70">
                        A demanda (PRN)
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200/70">
                          {formatDaysOfWeekBadge(med.days_of_week)}
                        </span>
                        {med.schedule_times.map((t) => (
                          <span
                            key={t}
                            className="inline-flex items-center rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium tabular-nums text-stone-700"
                          >
                            {t}
                          </span>
                        ))}
                      </>
                    )}
                    {renderStockBadge(med)}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(med)}
                    aria-label={med.active ? 'Pausar medicamento' : 'Reactivar medicamento'}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-subtle transition hover:bg-stone-100 hover:text-ink"
                  >
                    {med.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditMedModal(med)}
                    aria-label="Editar medicamento"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-subtle transition hover:bg-stone-100 hover:text-ink"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteMed(med)}
                    aria-label="Eliminar medicamento"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-subtle transition hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        </div>
      ) : null}

      {/* Modal crear / editar medicamento (Bottom Sheet en móvil) */}
      {modalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="med-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/40 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <div className="w-full max-w-md rounded-t-3xl bg-surface-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-3xl sm:pb-5">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-stone-200 sm:hidden" />
            <div className="mb-4 flex items-center justify-between">
              <h2 id="med-modal-title" className="text-base font-bold text-ink">
                {editingMed ? 'Editar medicina' : 'Nueva medicina'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-ink-subtle hover:bg-stone-100 hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMed} className="space-y-3.5">
              <div>
                <label htmlFor="med-name" className="mb-1 block text-xs font-semibold text-stone-700">
                  Nombre
                </label>
                <input
                  id="med-name"
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Vitamina D"
                  className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#2D6A4F] focus:bg-surface-card focus:ring-2 focus:ring-[#2D6A4F]/15"
                />
              </div>

              <div>
                <label htmlFor="med-dosage" className="mb-1 block text-xs font-semibold text-stone-700">
                  Dosis (opcional)
                </label>
                <input
                  id="med-dosage"
                  type="text"
                  maxLength={100}
                  value={dosage}
                  onChange={(e) => setDosage(e.target.value)}
                  placeholder="Ej. 1 cápsula / 500 mg"
                  className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#2D6A4F] focus:bg-surface-card focus:ring-2 focus:ring-[#2D6A4F]/15"
                />
              </div>

              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={isPrn}
                  onChange={(e) => setIsPrn(e.target.checked)}
                  className="h-5 w-5 rounded border-stone-300 text-[#2D6A4F]"
                />
                A demanda (PRN / rescate)
              </label>

              {!isPrn ? (
                <>
                  <div>
                    <span className="mb-1 block text-xs font-semibold text-stone-700">
                      Horarios (HH:MM)
                    </span>
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {times.map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 rounded-full bg-[#2D6A4F] px-3 py-1 text-xs font-semibold tabular-nums text-white"
                        >
                          {t}
                          <button
                            type="button"
                            onClick={() => removeTimeSlot(t)}
                            aria-label={`Quitar hora ${t}`}
                            className="rounded-full hover:text-rose-200"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="time"
                        value={newTimeInput}
                        onChange={(e) => setNewTimeInput(e.target.value)}
                        className="min-h-11 flex-1 rounded-xl border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
                      />
                      <button
                        type="button"
                        onClick={addTimeSlot}
                        className="min-h-11 rounded-xl border border-stone-200 bg-surface-muted px-4 text-sm font-semibold text-ink transition active:scale-[0.98] hover:bg-stone-100"
                      >
                        Añadir
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-stone-700">Días de la semana</span>
                      <button
                        type="button"
                        aria-pressed={daysOfWeek === null}
                        onClick={() => {
                          setFormError(null);
                          setDaysOfWeek(null);
                        }}
                        className={`min-h-8 rounded-lg px-2.5 text-xs font-semibold transition ${
                          daysOfWeek === null
                            ? 'bg-[#2D6A4F] text-white'
                            : 'border border-stone-200 bg-surface-muted text-stone-700 hover:bg-stone-100'
                        }`}
                      >
                        Todos los días
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {WEEKDAY_OPTIONS.map((opt) => {
                        const selected = daysOfWeek === null || daysOfWeek.includes(opt.isoDay);
                        return (
                          <button
                            key={opt.isoDay}
                            type="button"
                            aria-label={opt.fullName}
                            aria-pressed={selected}
                            onClick={() => toggleWeekday(opt.isoDay)}
                            className={`min-h-11 rounded-xl text-xs font-semibold transition active:scale-[0.98] ${
                              selected
                                ? 'bg-[#2D6A4F] text-white shadow-xs'
                                : 'border border-stone-200 bg-surface-muted text-ink-muted hover:bg-stone-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : null}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="med-stock-remaining"
                    className="mb-1 block text-xs font-semibold text-stone-700"
                  >
                    Stock restante
                  </label>
                  <input
                    id="med-stock-remaining"
                    type="number"
                    min={0}
                    max={10000}
                    step={1}
                    value={stockRemainingInput}
                    onChange={(e) => setStockRemainingInput(e.target.value)}
                    placeholder="Opcional"
                    className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
                  />
                </div>
                <div>
                  <label
                    htmlFor="med-low-stock-threshold"
                    className="mb-1 block text-xs font-semibold text-stone-700"
                  >
                    Avisar cuando queden ≤
                  </label>
                  <input
                    id="med-low-stock-threshold"
                    type="number"
                    min={0}
                    max={1000}
                    step={1}
                    value={lowStockThresholdInput}
                    onChange={(e) => setLowStockThresholdInput(e.target.value)}
                    placeholder="Opcional"
                    className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="med-notes" className="mb-1 block text-xs font-semibold text-stone-700">
                  Notas (opcional)
                </label>
                <input
                  id="med-notes"
                  type="text"
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Con comida, en ayunas..."
                  className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#2D6A4F] focus:bg-surface-card focus:ring-2 focus:ring-[#2D6A4F]/15"
                />
              </div>

              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="h-5 w-5 rounded border-stone-300 text-[#2D6A4F]"
                />
                Activa (mostrar en el checklist diario)
              </label>

              {formError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                >
                  {formError}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={saving}
                className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-2xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {editingMed ? 'Guardar cambios' : 'Crear medicina'}
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
