'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  enqueueOfflineOvertimeMutation,
  isOfflineNetworkError,
} from '@/lib/offlineMutationQueue';
import type { Database, OvertimeCompensationMode, OvertimeEntryType } from '@/types/database';
import { formatMinutesToHoursMinutes } from '@/lib/time';
import { overtimeEntrySchema, overtimeOrgIdSchema } from '@/lib/validation/overtime';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  computeExitTimeForOvertimeMinutes,
  computeOvertimeMinutesFromExitTime,
  computeQuickExitOvertimeNow,
  partitionWorkEventsForDate,
  resolveOvertimeInsertStatus,
  type WorkEventOption,
} from '@/lib/services/overtimeService';
import type { OrganizationWithRole } from '@/lib/services/organizationService';

type OvertimeRow = Database['public']['Tables']['overtime_entries']['Row'];

export interface OvertimeModalDraft {
  draftKey: string;
  editingEntry: OvertimeRow | null;
  entryType: OvertimeEntryType;
  compensationMode?: OvertimeCompensationMode;
  requestKind: 'standard' | 'time_off' | 'shift_change';
  entryDate: string;
  hoursInput: string;
  minutesInput: string;
  eventId: string;
  selectedOrgId: string;
  notes: string;
  initialQuickNow?: boolean;
}

export interface OvertimeEntryModalProps {
  open: boolean;
  draft: OvertimeModalDraft | null;
  onClose: () => void;
  userId: string;
  timeZone: string;
  workEvents: WorkEventOption[];
  organizations: OrganizationWithRole[];
}

interface OvertimeEntryFormProps {
  draft: OvertimeModalDraft;
  onClose: () => void;
  userId: string;
  timeZone: string;
  workEvents: WorkEventOption[];
  organizations: OrganizationWithRole[];
}

function buildInitialQuickNowState(
  draft: OvertimeModalDraft,
  workEvents: WorkEventOption[],
  timeZone: string,
): {
  hoursInput: string;
  minutesInput: string;
  actualExitTime: string;
  exitHelperInfo: string | null;
  exitHelperError: string | null;
} {
  if (draft.initialQuickNow !== true || draft.entryType !== 'earned') {
    return {
      hoursInput: draft.hoursInput,
      minutesInput: draft.minutesInput,
      actualExitTime: '',
      exitHelperInfo: null,
      exitHelperError: null,
    };
  }

  const selectedShift = draft.eventId
    ? workEvents.find((ev) => ev.id === draft.eventId)
    : undefined;

  if (!selectedShift) {
    return {
      hoursInput: draft.hoursInput,
      minutesInput: draft.minutesInput,
      actualExitTime: '',
      exitHelperInfo: null,
      exitHelperError:
        'No hay ningún turno programado para hoy para calcular tu salida automática. Puedes introducir las horas manualmente.',
    };
  }

  const result = computeQuickExitOvertimeNow({
    shiftEndIso: selectedShift.end_time,
    shiftStartIso: selectedShift.start_time,
    timeZone,
  });

  if (!result.ok) {
    return {
      hoursInput: draft.hoursInput,
      minutesInput: draft.minutesInput,
      actualExitTime: '',
      exitHelperInfo: null,
      exitHelperError: result.error,
    };
  }

  return {
    hoursInput: String(Math.floor(result.minutes / 60)),
    minutesInput: String(result.minutes % 60),
    actualExitTime: result.actualExitTime,
    exitHelperInfo: `Calculado: ${formatMinutesToHoursMinutes(result.minutes)} (fin ${result.plannedEndTime} → salida ${result.actualExitTime}${result.crossedMidnight ? ', cruce de medianoche' : ''}).`,
    exitHelperError: null,
  };
}

function OvertimeEntryForm({
  draft,
  onClose,
  userId,
  timeZone,
  workEvents,
  organizations,
}: OvertimeEntryFormProps) {
  const router = useRouter();
  const [quickNowInit] = useState(() =>
    buildInitialQuickNowState(draft, workEvents, timeZone),
  );

  const [entryType, setEntryType] = useState<OvertimeEntryType>(draft.entryType);
  const [compensationMode, setCompensationMode] = useState<OvertimeCompensationMode>(
    draft.compensationMode ?? draft.editingEntry?.compensation_mode ?? 'time_off',
  );
  const [requestKind, setRequestKind] = useState<'standard' | 'time_off' | 'shift_change'>(
    draft.requestKind,
  );
  const [entryDate, setEntryDate] = useState(draft.entryDate);
  const [hoursInput, setHoursInput] = useState(quickNowInit.hoursInput);
  const [minutesInput, setMinutesInput] = useState(quickNowInit.minutesInput);
  const [eventId, setEventId] = useState(draft.eventId);
  const [selectedOrgId, setSelectedOrgId] = useState(draft.selectedOrgId);
  const [notes, setNotes] = useState(draft.notes);
  const [actualExitTime, setActualExitTime] = useState(quickNowInit.actualExitTime);
  const [exitHelperError, setExitHelperError] = useState<string | null>(
    quickNowInit.exitHelperError,
  );
  const [exitHelperInfo, setExitHelperInfo] = useState<string | null>(
    quickNowInit.exitHelperInfo,
  );
  const [manualDurationEdited, setManualDurationEdited] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [schemaFallbackNotice, setSchemaFallbackNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const editingEntry = draft.editingEntry;

  const workEventMap = useMemo(() => {
    const map = new Map<string, WorkEventOption>();
    for (const ev of workEvents) {
      map.set(ev.id, ev);
    }
    return map;
  }, [workEvents]);

  const orgIdSet = useMemo(() => new Set(organizations.map((org) => org.id)), [organizations]);

  const partitionedWorkEvents = useMemo(
    () =>
      partitionWorkEventsForDate({
        workEvents,
        entryDate,
        timeZone,
        selectedEventId: eventId,
      }),
    [workEvents, entryDate, timeZone, eventId],
  );

  function resetExitHelper() {
    setActualExitTime('');
    setExitHelperError(null);
    setExitHelperInfo(null);
    setManualDurationEdited(false);
  }

  function handleChangeEntryType(nextType: OvertimeEntryType) {
    if (nextType !== entryType) {
      resetExitHelper();
    }
    setEntryType(nextType);
  }

  function applyExitTimeCalculation(nextExitTime: string, forceRecalculate: boolean) {
    const selectedShift = partitionedWorkEvents.selectedEvent;
    if (!selectedShift || entryType !== 'earned') return;

    if (!forceRecalculate && !nextExitTime.trim()) {
      setExitHelperError(null);
      setExitHelperInfo(null);
      return;
    }

    if (!forceRecalculate && manualDurationEdited) {
      return;
    }

    const result = computeOvertimeMinutesFromExitTime({
      shiftEndIso: selectedShift.end_time,
      shiftStartIso: selectedShift.start_time,
      actualExitTime: nextExitTime,
      timeZone,
    });

    if (!result.ok) {
      setExitHelperError(result.error);
      setExitHelperInfo(null);
      return;
    }

    setHoursInput(String(Math.floor(result.minutes / 60)));
    setMinutesInput(String(result.minutes % 60));
    setExitHelperError(null);
    setExitHelperInfo(
      `Calculado: ${formatMinutesToHoursMinutes(result.minutes)} (fin ${result.plannedEndTime} → salida ${result.actualExitTime}${result.crossedMidnight ? ', cruce de medianoche' : ''}).`,
    );
  }

  function handleActualExitTimeChange(nextExitTime: string) {
    setActualExitTime(nextExitTime);
    if (!nextExitTime.trim()) {
      setExitHelperError(null);
      setExitHelperInfo(null);
      return;
    }
    if (!manualDurationEdited && /^([01]\d|2[0-3]):([0-5]\d)$/.test(nextExitTime.trim())) {
      applyExitTimeCalculation(nextExitTime, false);
    }
  }

  function handleCalculateExitOvertime() {
    setManualDurationEdited(false);
    applyExitTimeCalculation(actualExitTime, true);
  }

  function handleQuickExitNow() {
    const selectedShift = partitionedWorkEvents.selectedEvent;
    if (!selectedShift || entryType !== 'earned') return;

    const result = computeQuickExitOvertimeNow({
      shiftEndIso: selectedShift.end_time,
      shiftStartIso: selectedShift.start_time,
      timeZone,
    });

    if (!result.ok) {
      setExitHelperError(result.error);
      setExitHelperInfo(null);
      return;
    }

    setActualExitTime(result.actualExitTime);
    setHoursInput(String(Math.floor(result.minutes / 60)));
    setMinutesInput(String(result.minutes % 60));
    setManualDurationEdited(false);
    setExitHelperError(null);
    setExitHelperInfo(
      `Calculado: ${formatMinutesToHoursMinutes(result.minutes)} (fin ${result.plannedEndTime} → salida ${result.actualExitTime}${result.crossedMidnight ? ', cruce de medianoche' : ''}).`,
    );
  }

  function handleSelectWorkEvent(nextEventId: string) {
    if (nextEventId !== eventId) {
      resetExitHelper();
    }
    setEventId(nextEventId);
    if (!nextEventId) return;
    const chosen = workEventMap.get(nextEventId);
    if (!chosen) return;
    const nextOrgId = chosen.organization_id ?? null;
    if (nextOrgId === null) {
      setSelectedOrgId('');
    } else if (orgIdSet.has(nextOrgId)) {
      setSelectedOrgId(nextOrgId);
    }
  }

  function handleSelectOrgScope(nextOrgId: string) {
    setSelectedOrgId(nextOrgId);
    if (!eventId) return;
    const currentEvent = workEventMap.get(eventId);
    if (!currentEvent || (currentEvent.organization_id ?? '') !== nextOrgId) {
      setEventId('');
      resetExitHelper();
    }
  }

  function applyQuickMinutes(totalMinutes: number) {
    setHoursInput(String(Math.floor(totalMinutes / 60)));
    setMinutesInput(String(totalMinutes % 60));
    setManualDurationEdited(true);
    setExitHelperError(null);
    setExitHelperInfo(null);

    const selectedShift = partitionedWorkEvents.selectedEvent;
    if (entryType === 'earned' && selectedShift !== null) {
      const nextExit = computeExitTimeForOvertimeMinutes({
        shiftEndIso: selectedShift.end_time,
        extraMinutes: totalMinutes,
        timeZone,
      });
      if (nextExit) {
        setActualExitTime(nextExit);
      }
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const h = Number(hoursInput || '0');
    const m = Number(minutesInput || '0');
    const totalMinutes =
      (Number.isFinite(h) ? Math.trunc(h) : 0) * 60 +
      (Number.isFinite(m) ? Math.trunc(m) : 0);

    const trimmedNotes = notes.trim();
    const finalNotes =
      !editingEntry && requestKind === 'shift_change'
        ? trimmedNotes.toLowerCase().includes('cambio de turno')
          ? trimmedNotes
          : `[Cambio de turno] ${trimmedNotes || 'Solicitud de cambio de turno'}`
        : trimmedNotes;

    const parsed = overtimeEntrySchema.safeParse({
      entry_date: entryDate,
      entry_type: entryType,
      minutes: totalMinutes,
      compensation_mode: entryType === 'earned' ? compensationMode : 'time_off',
      event_id: eventId ? eventId : null,
      notes: finalNotes ? finalNotes : null,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del registro.');
      return;
    }

    const parsedOrgId = overtimeOrgIdSchema.safeParse(selectedOrgId ? selectedOrgId : null);
    if (!parsedOrgId.success) {
      setFormError(
        parsedOrgId.error.issues[0]?.message ?? 'La organización seleccionada no es válida.',
      );
      return;
    }

    setSaving(true);
    let queueOffline: (() => Promise<void>) | null = null;
    try {
      const supabase = createClient();
      const orgIdToSave = parsedOrgId.data;
      const resolvedStatus = resolveOvertimeInsertStatus(organizations, orgIdToSave);
      const basePayload = {
        entry_date: parsed.data.entry_date,
        entry_type: parsed.data.entry_type,
        minutes: parsed.data.minutes,
        event_id: parsed.data.event_id ?? null,
        notes: parsed.data.notes ?? null,
        ...(orgIdToSave
          ? { organization_id: orgIdToSave, status: resolvedStatus }
          : { organization_id: null, status: resolvedStatus }),
      };
      const payload = {
        ...basePayload,
        compensation_mode: parsed.data.compensation_mode,
      };

      queueOffline = async () => {
        const queued = await enqueueOfflineOvertimeMutation({
          userId,
          entryDate: parsed.data.entry_date,
          entryType: parsed.data.entry_type,
          minutes: parsed.data.minutes,
          compensationMode: parsed.data.compensation_mode,
          eventId: parsed.data.event_id ?? null,
          organizationId: orgIdToSave,
          status: resolvedStatus,
          notes: parsed.data.notes ?? null,
        });
        if (queued.ok) {
          setSchemaFallbackNotice('Guardado sin conexión · se enviará al recuperar cobertura');
        } else {
          setFormError(queued.error);
        }
      };

      if (!editingEntry && typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueOffline();
        return;
      }

      let { error } = editingEntry
        ? await supabase
            .from('overtime_entries')
            .update(payload)
            .eq('id', editingEntry.id)
            .eq('user_id', userId)
        : await supabase.from('overtime_entries').insert({ ...payload, user_id: userId });

      if (error && isMissingSchemaError(error)) {
        const retryRes = editingEntry
          ? await supabase
              .from('overtime_entries')
              .update(basePayload)
              .eq('id', editingEntry.id)
              .eq('user_id', userId)
          : await supabase.from('overtime_entries').insert({ ...basePayload, user_id: userId });
        error = retryRes.error;
        if (!error) {
          setSchemaFallbackNotice(
            'Guardado en modo clásico: aplica la migración 024 para registrar horas abonadas.',
          );
          onClose();
          router.refresh();
          return;
        }
      }

      if (error) {
        if (!editingEntry && isOfflineNetworkError(error)) {
          await queueOffline();
          return;
        }
        setFormError('No se pudo guardar el registro. Inténtalo de nuevo.');
        setSaving(false);
        return;
      }

      onClose();
      router.refresh();
    } catch (caught) {
      if (!editingEntry && isOfflineNetworkError(caught) && queueOffline) {
        await queueOffline();
        return;
      }
      setFormError('Error de conexión al guardar el registro.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-3xl border border-stone-900/[0.06] bg-surface-card p-5 shadow-md">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-base font-bold text-[#1C1917]">
          {editingEntry ? 'Editar registro' : 'Registrar horas extras'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar formulario"
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 hover:text-[#1C1917]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        {!editingEntry && requestKind !== 'standard' ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setRequestKind('time_off');
                handleChangeEntryType('used');
              }}
              className={`min-h-10 rounded-xl border text-xs font-semibold transition ${
                requestKind === 'time_off'
                  ? 'border-[#0F172A] bg-[#0F172A] text-white'
                  : 'border-border-subtle bg-surface-muted text-ink-muted'
              }`}
            >
              Día libre
            </button>
            <button
              type="button"
              onClick={() => {
                setRequestKind('shift_change');
                handleChangeEntryType('used');
              }}
              className={`min-h-10 rounded-xl border text-xs font-semibold transition ${
                requestKind === 'shift_change'
                  ? 'border-[#0F172A] bg-[#0F172A] text-white'
                  : 'border-border-subtle bg-surface-muted text-ink-muted'
              }`}
            >
              Cambio de turno
            </button>
          </div>
        ) : null}

        {organizations.length > 0 ? (
          <div>
            <label
              htmlFor="overtime-org-scope"
              className="mb-1 block text-xs font-semibold text-stone-600"
            >
              Tipo de registro
            </label>
            <select
              id="overtime-org-scope"
              value={selectedOrgId}
              onChange={(e) => handleSelectOrgScope(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
            >
              <option value="">Personal</option>
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} (pendiente de aprobación)
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleChangeEntryType('earned')}
            className={`min-h-11 rounded-2xl border text-sm font-semibold transition-all duration-150 active:scale-[0.98] ${
              entryType === 'earned'
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-stone-200 bg-[#FAF8F5] text-stone-700'
            }`}
          >
            Ganadas (+)
          </button>
          <button
            type="button"
            onClick={() => handleChangeEntryType('used')}
            className={`min-h-11 rounded-2xl border text-sm font-semibold transition-all duration-150 active:scale-[0.98] ${
              entryType === 'used'
                ? 'border-amber-600 bg-amber-600 text-white'
                : 'border-stone-200 bg-[#FAF8F5] text-stone-700'
            }`}
          >
            Disfrutadas (-)
          </button>
        </div>

        {entryType === 'earned' ? (
          <div>
            <label
              htmlFor="ot-compensation-mode"
              className="mb-1 block text-xs font-semibold text-stone-700"
            >
              Compensación
            </label>
            <select
              id="ot-compensation-mode"
              value={compensationMode}
              onChange={(e) => setCompensationMode(e.target.value as OvertimeCompensationMode)}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
            >
              <option value="time_off">Descanso (bolsa)</option>
              <option value="paid">Abonada en nómina</option>
            </select>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {[
            { label: '+15m', minutes: 15 },
            { label: '+30m', minutes: 30 },
            { label: '+1h', minutes: 60 },
          ].map((preset) => (
            <button
              key={preset.minutes}
              type="button"
              onClick={() => applyQuickMinutes(preset.minutes)}
              className="min-h-10 rounded-full border border-stone-200 bg-[#FAF8F5] px-3.5 text-xs font-semibold tabular-nums text-stone-700 transition active:scale-[0.98] hover:bg-stone-100"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="ot-date" className="mb-1 block text-xs font-semibold text-stone-700">
              Fecha
            </label>
            <input
              id="ot-date"
              type="date"
              required
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
            />
          </div>
          <div>
            <label htmlFor="ot-hours" className="mb-1 block text-xs font-semibold text-stone-700">
              Horas
            </label>
            <input
              id="ot-hours"
              type="number"
              min={0}
              max={24}
              value={hoursInput}
              onChange={(e) => {
                setHoursInput(e.target.value);
                setManualDurationEdited(true);
                setExitHelperInfo(null);
              }}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
            />
          </div>
          <div>
            <label htmlFor="ot-minutes" className="mb-1 block text-xs font-semibold text-stone-700">
              Minutos
            </label>
            <input
              id="ot-minutes"
              type="number"
              min={0}
              max={59}
              value={minutesInput}
              onChange={(e) => {
                setMinutesInput(e.target.value);
                setManualDurationEdited(true);
                setExitHelperInfo(null);
              }}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
            />
          </div>
        </div>

        {partitionedWorkEvents.sameDayEvents.length > 0 ||
        partitionedWorkEvents.otherRecentEvents.length > 0 ? (
          <div>
            <label htmlFor="ot-event" className="mb-1 block text-xs font-semibold text-stone-700">
              Turno asociado (opcional)
            </label>
            {partitionedWorkEvents.sameDayEvents.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {partitionedWorkEvents.sameDayEvents.map((ev) => {
                  const isSelected = eventId === ev.id;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => handleSelectWorkEvent(ev.id)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-[0.98] ${
                        isSelected
                          ? 'border-[#0F172A] bg-[#0F172A] text-white'
                          : 'border-border-subtle bg-[#FAF8F5] text-ink hover:bg-stone-100'
                      }`}
                    >
                      <span className="max-w-[180px] truncate">{ev.title}</span>
                      <span className="tabular-nums opacity-85">· {ev.timeRangeLabel}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            <select
              id="ot-event"
              value={eventId}
              onChange={(e) => handleSelectWorkEvent(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
            >
              <option value="">Sin turno asociado</option>
              {partitionedWorkEvents.sameDayEvents.length > 0 ? (
                <optgroup label="Turnos del día">
                  {partitionedWorkEvents.sameDayEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.optionLabel}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {partitionedWorkEvents.otherRecentEvents.length > 0 ? (
                <optgroup label="Otros turnos recientes">
                  {partitionedWorkEvents.otherRecentEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.optionLabel}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            {partitionedWorkEvents.selectedEvent ? (
              <p className="mt-1.5 text-xs font-medium tabular-nums text-ink-muted">
                {partitionedWorkEvents.selectedEvent.shortDateLabel} ·{' '}
                {partitionedWorkEvents.selectedEvent.title} (
                {partitionedWorkEvents.selectedEvent.startTimeLabel} -{' '}
                {partitionedWorkEvents.selectedEvent.endTimeLabel})
              </p>
            ) : null}
          </div>
        ) : null}

        {entryType === 'earned' && partitionedWorkEvents.selectedEvent !== null ? (
          <div className="rounded-2xl border border-border-subtle bg-[#FAF8F5] p-3.5">
            <p className="text-xs font-semibold text-ink">¿A qué hora saliste?</p>
            <p className="mt-0.5 text-[11px] text-ink-subtle">
              Calcula automáticamente el exceso desde el fin previsto del turno (
              {partitionedWorkEvents.selectedEvent.endTimeLabel}).
            </p>
            <div className="mt-2.5 flex flex-wrap items-end gap-2">
              <div className="min-w-[140px] flex-1">
                <label
                  htmlFor="ot-actual-exit"
                  className="mb-1 block text-xs font-semibold text-stone-700"
                >
                  Hora real de salida
                </label>
                <input
                  id="ot-actual-exit"
                  type="time"
                  value={actualExitTime}
                  onChange={(e) => handleActualExitTimeChange(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-surface-card px-3 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F]"
                />
              </div>
              <button
                type="button"
                onClick={handleCalculateExitOvertime}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#0F172A] bg-[#0F172A] px-4 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98]"
              >
                Calcular
              </button>
              <button
                type="button"
                onClick={handleQuickExitNow}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border-subtle bg-surface-card px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
              >
                Salí ahora
              </button>
            </div>
            {exitHelperInfo ? (
              <p className="mt-2 text-xs font-medium text-emerald-700">{exitHelperInfo}</p>
            ) : null}
            {exitHelperError ? (
              <p className="mt-2 text-xs font-medium text-amber-800">{exitHelperError}</p>
            ) : null}
          </div>
        ) : null}

        <div>
          <label htmlFor="ot-notes" className="mb-1 block text-xs font-semibold text-stone-700">
            Notas (opcional)
          </label>
          <input
            id="ot-notes"
            type="text"
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Motivo o detalle..."
            className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3.5 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-surface-card"
          />
        </div>

        {schemaFallbackNotice ? (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
          >
            {schemaFallbackNotice}
          </div>
        ) : null}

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
          className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {editingEntry ? 'Guardar cambios' : 'Guardar registro'}
        </button>
      </form>
    </div>
  );
}

/**
 * Formulario modal para crear o editar registros y solicitudes de horas extras.
 */
export function OvertimeEntryModal({
  open,
  draft,
  onClose,
  userId,
  timeZone,
  workEvents,
  organizations,
}: OvertimeEntryModalProps) {
  if (!open || !draft) return null;

  return (
    <OvertimeEntryForm
      key={draft.draftKey}
      draft={draft}
      onClose={onClose}
      userId={userId}
      timeZone={timeZone}
      workEvents={workEvents}
      organizations={organizations}
    />
  );
}
