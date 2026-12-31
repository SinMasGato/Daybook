'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Trash2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatEventLastEditorLabel } from '@/lib/security/coworkerPrivacy';
import type { Database } from '@/types/database';
import type { EmployeeRow } from '@/lib/services/organizationService';
import { resolveEventEmployee, buildWeeklyRecurringEventPayloads } from '@/lib/services/scheduleService';
import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';
import { MAX_WEEKLY_RECURRENCE_WEEKS, eventFormSchema } from '@/lib/validation/calendar';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Omit<Database['public']['Tables']['events']['Row'], 'created_at' | 'external_shift_id'> & {
  created_at?: string;
  external_shift_id?: string | null;
};

export interface CalendarEventModalProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  timeZone: string;
  activeOrgId: string | null;
  calendars: CalendarRow[];
  orgCalendars: CalendarRow[];
  selectableCalendars: CalendarRow[];
  employees: EmployeeRow[];
  editingEvent: EventRow | null;
  defaultDate: string;
  initialCalendarId: string;
  initialEmployeeId: string | null;
  initialTitle: string;
  draftKey: string;
  editorNameByUserId?: Record<string, string>;
  onEventDeleted?: (deletedEvent: EventRow) => void;
}

function toLocalDateTimeInput(isoString: string, timeZone: string): string {
  const { dateStr, timeStr } = getLocalDateParts(new Date(isoString), timeZone);
  return `${dateStr}T${timeStr}`;
}

function localInputToIso(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

type CalendarEventModalFormProps = Omit<CalendarEventModalProps, 'open' | 'draftKey'>;

function CalendarEventModalForm({
  onClose,
  userId,
  timeZone,
  activeOrgId,
  calendars,
  orgCalendars,
  selectableCalendars,
  employees,
  editingEvent,
  defaultDate,
  initialCalendarId,
  initialEmployeeId,
  initialTitle,
  editorNameByUserId,
  onEventDeleted,
}: CalendarEventModalFormProps) {
  const router = useRouter();

  const [modalEmployeeId, setModalEmployeeId] = useState<string | null>(
    editingEvent ? (editingEvent.employee_id ?? null) : initialEmployeeId,
  );
  const [calendarId, setCalendarId] = useState(
    editingEvent ? editingEvent.calendar_id : initialCalendarId,
  );
  const [title, setTitle] = useState(editingEvent ? editingEvent.title : initialTitle);
  const [notes, setNotes] = useState(editingEvent ? (editingEvent.notes ?? '') : '');
  const [startInput, setStartInput] = useState(
    editingEvent ? toLocalDateTimeInput(editingEvent.start_time, timeZone) : `${defaultDate}T09:00`,
  );
  const [endInput, setEndInput] = useState(
    editingEvent ? toLocalDateTimeInput(editingEvent.end_time, timeZone) : `${defaultDate}T10:00`,
  );
  const [breakMinutesInput, setBreakMinutesInput] = useState<string>(
    editingEvent && typeof editingEvent.break_minutes === 'number' && editingEvent.break_minutes > 0
      ? String(editingEvent.break_minutes)
      : '',
  );
  const [repeatWeekly, setRepeatWeekly] = useState(false);
  const [repeatWeeks, setRepeatWeeks] = useState(4);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const currentSelectedCal = calendars.find((c) => c.id === calendarId);
  const canRepeatWeekly = Boolean(!editingEvent && currentSelectedCal && !currentSelectedCal.organization_id);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const [startDatePart, startTimePart] = startInput.split('T');
    const [endDatePart, endTimePart] = endInput.split('T');
    let normalizedEndInput = endInput;
    if (
      startDatePart &&
      endDatePart &&
      startTimePart &&
      endTimePart &&
      endDatePart === startDatePart &&
      endTimePart <= startTimePart
    ) {
      normalizedEndInput = `${addDaysToIsoDate(endDatePart, 1)}T${endTimePart}`;
    }

    let targetCalendarId = calendarId;
    let selectedCal = calendars.find((c) => c.id === targetCalendarId);

    setSaving(true);
    try {
      const supabase = createClient();

      if (
        !editingEvent &&
        activeOrgId &&
        modalEmployeeId &&
        (!selectedCal || !selectedCal.organization_id) &&
        orgCalendars.length === 0
      ) {
        const emp = employees.find((item) => item.id === modalEmployeeId);
        if (!emp) {
          setFormError('No se encontró el empleado seleccionado.');
          setSaving(false);
          return;
        }
        const { data: createdOrgCal, error: createCalError } = await supabase
          .from('calendars')
          .insert({
            user_id: userId,
            organization_id: activeOrgId,
            name: emp.full_name,
            category: 'work',
            color: emp.color,
            is_visible: true,
          })
          .select('*')
          .single();

        if (createCalError || !createdOrgCal) {
          setFormError('No se pudo crear el calendario del equipo para este empleado.');
          setSaving(false);
          return;
        }
        targetCalendarId = createdOrgCal.id;
        selectedCal = createdOrgCal;
        setCalendarId(createdOrgCal.id);
      }

      const isOwnTarget = !selectedCal?.organization_id;
      const calendarChanged = Boolean(editingEvent && editingEvent.calendar_id !== targetCalendarId);
      const candidateEmployeeId = isOwnTarget
        ? null
        : calendarChanged
          ? modalEmployeeId
          : (modalEmployeeId ?? editingEvent?.employee_id ?? null);
      const resolvedEmployee =
        !isOwnTarget && selectedCal?.organization_id
          ? resolveEventEmployee({
              event: {
                calendar_id: targetCalendarId,
                employee_id: candidateEmployeeId,
                title,
                organization_id: selectedCal.organization_id,
              },
              employees,
              calendars: orgCalendars,
            })
          : null;
      const finalEmployeeId = isOwnTarget
        ? null
        : (resolvedEmployee?.id ?? candidateEmployeeId ?? null);
      const resolvedDepartmentId = isOwnTarget
        ? null
        : resolvedEmployee
          ? (resolvedEmployee.department_id ?? null)
          : calendarChanged
            ? null
            : (editingEvent?.department_id ?? null);

      const parsedBreakMinutes = breakMinutesInput.trim() === '' ? 0 : Number(breakMinutesInput);
      const parsed = eventFormSchema.safeParse({
        calendar_id: targetCalendarId,
        employee_id: finalEmployeeId,
        department_id: resolvedDepartmentId,
        title,
        notes: notes || undefined,
        start_time: localInputToIso(startInput),
        end_time: localInputToIso(normalizedEndInput),
        breakMinutes: Number.isFinite(parsedBreakMinutes) ? parsedBreakMinutes : -1,
      });

      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del evento.');
        setSaving(false);
        return;
      }

      const eventDurationMin = Math.round(
        (Date.parse(parsed.data.end_time) - Date.parse(parsed.data.start_time)) / 60_000,
      );
      if (parsed.data.breakMinutes >= eventDurationMin) {
        setFormError('La pausa de comida debe ser menor que la duración total del evento.');
        setSaving(false);
        return;
      }

      const payload =
        isOwnTarget || !selectedCal?.organization_id
          ? {
              calendar_id: parsed.data.calendar_id,
              organization_id: null,
              employee_id: null,
              department_id: null,
              split_group_id: null,
              title: parsed.data.title,
              notes: parsed.data.notes ?? null,
              start_time: parsed.data.start_time,
              end_time: parsed.data.end_time,
              break_minutes: parsed.data.breakMinutes,
            }
          : {
              calendar_id: parsed.data.calendar_id,
              organization_id: selectedCal.organization_id,
              employee_id: parsed.data.employee_id ?? null,
              department_id: parsed.data.department_id ?? null,
              title: parsed.data.title,
              notes: parsed.data.notes ?? null,
              start_time: parsed.data.start_time,
              end_time: parsed.data.end_time,
              break_minutes: parsed.data.breakMinutes,
            };

      const shouldRepeatWeekly =
        !editingEvent && repeatWeekly && (isOwnTarget || !selectedCal?.organization_id);

      const { error } = editingEvent
        ? await supabase.from('events').update(payload).eq('id', editingEvent.id)
        : shouldRepeatWeekly
          ? await supabase.from('events').insert(
              buildWeeklyRecurringEventPayloads({
                baseEvent: parsed.data,
                userId,
                repeatWeeks,
                timeZone,
              }),
            )
          : await supabase.from('events').insert({ ...payload, user_id: userId });

      if (error) {
        setFormError('No se pudo guardar el evento. Inténtalo de nuevo.');
        setSaving(false);
        return;
      }

      onClose();
      router.refresh();
    } catch {
      setFormError('Error de conexión al guardar el evento.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editingEvent) return;
    setFormError(null);
    setDeleting(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.from('events').delete().eq('id', editingEvent.id);

      if (error) {
        setFormError('No se pudo borrar el evento. Inténtalo de nuevo.');
        setDeleting(false);
        return;
      }

      onEventDeleted?.(editingEvent);
      onClose();
      router.refresh();
    } catch {
      setFormError('Error de conexión al borrar el evento.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-surface-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:pb-5">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 id="event-modal-title" className="text-base font-bold text-ink">
              {editingEvent ? 'Editar turno' : 'Nuevo turno'}
            </h2>
            {editingEvent?.organization_id && editingEvent.updated_at ? (
              <p className="mt-0.5 text-[11px] text-ink-subtle">
                {formatEventLastEditorLabel({
                  updatedAt: editingEvent.updated_at,
                  updatedBy: editingEvent.updated_by,
                  viewerUserId: userId,
                  editorNameByUserId,
                  timeZone,
                })}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-ink-subtle hover:bg-slate-100 hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label htmlFor="ev-calendar" className="mb-1 block text-xs font-semibold text-slate-700">
              Calendario
            </label>
            <select
              id="ev-calendar"
              value={calendarId}
              onChange={(e) => {
                setCalendarId(e.target.value);
                setModalEmployeeId(null);
              }}
              required={!(activeOrgId && modalEmployeeId && orgCalendars.length === 0)}
              className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
            >
              {activeOrgId && modalEmployeeId && orgCalendars.length === 0 ? (
                <option value="">
                  Se creará calendario de equipo para{' '}
                  {employees.find((emp) => emp.id === modalEmployeeId)?.full_name ?? 'el empleado'}
                </option>
              ) : null}
              {selectableCalendars.map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {cal.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ev-title" className="mb-1 block text-xs font-semibold text-slate-700">
              Título
            </label>
            <input
              id="ev-title"
              type="text"
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Turno mañana - Cocina"
              className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ev-start" className="mb-1 block text-xs font-semibold text-slate-700">
                Inicio
              </label>
              <input
                id="ev-start"
                type="datetime-local"
                required
                value={startInput}
                onChange={(e) => setStartInput(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
            </div>
            <div>
              <label htmlFor="ev-end" className="mb-1 block text-xs font-semibold text-slate-700">
                Fin
              </label>
              <input
                id="ev-end"
                type="datetime-local"
                required
                value={endInput}
                onChange={(e) => setEndInput(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
            </div>
          </div>

          {canRepeatWeekly ? (
            <div className="rounded-xl border border-border-subtle bg-surface-muted p-3">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="ev-repeat-weekly"
                  className="text-xs font-semibold text-ink"
                >
                  Repetir cada semana
                </label>
                <input
                  id="ev-repeat-weekly"
                  type="checkbox"
                  checked={repeatWeekly}
                  onChange={(e) => setRepeatWeekly(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-[#1E3A8A]"
                />
              </div>
              {repeatWeekly ? (
                <div className="mt-2.5 flex items-center gap-2">
                  <label htmlFor="ev-repeat-weeks" className="text-xs text-ink-subtle">
                    Número de semanas:
                  </label>
                  <input
                    id="ev-repeat-weeks"
                    type="number"
                    min={2}
                    max={MAX_WEEKLY_RECURRENCE_WEEKS}
                    value={repeatWeeks}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      if (Number.isFinite(next)) {
                        setRepeatWeeks(Math.min(MAX_WEEKLY_RECURRENCE_WEEKS, Math.max(2, Math.trunc(next))));
                      }
                    }}
                    className="h-9 w-20 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-sm tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
                  />
                  <span className="text-xs text-ink-subtle">(máx. {MAX_WEEKLY_RECURRENCE_WEEKS})</span>
                </div>
              ) : null}
            </div>
          ) : null}

          <div>
            <label htmlFor="ev-break" className="mb-1 block text-xs font-semibold text-slate-700">
              Pausa comida (min)
            </label>
            <input
              id="ev-break"
              type="number"
              min={0}
              max={240}
              step={5}
              value={breakMinutesInput}
              onChange={(e) => setBreakMinutesInput(e.target.value)}
              placeholder="0"
              className="w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 py-2.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
            />
          </div>

          <div>
            <label htmlFor="ev-notes" className="mb-1 block text-xs font-semibold text-ink-muted">
              Notas (opcional)
            </label>
            <textarea
              id="ev-notes"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalles adicionales..."
              className="w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 py-2.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
            />
            {currentSelectedCal?.organization_id ? (
              <p className="mt-1 text-[11px] text-ink-subtle">
                En calendarios compartidos no escribas motivos médicos ni datos sensibles.
              </p>
            ) : null}
          </div>

          {formError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {formError}
            </div>
          ) : null}

          <div className="flex items-center gap-2 pt-1">
            {editingEvent ? (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting || saving}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 text-sm font-semibold text-red-700 transition active:scale-[0.98] hover:bg-red-100 disabled:opacity-50"
              >
                {deleting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                Borrar
              </button>
            ) : null}
            <button
              type="submit"
              disabled={saving || deleting}
              className="inline-flex min-h-11 flex-1 select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] dark:bg-brand-primary dark:text-slate-950 dark:hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {editingEvent ? 'Guardar cambios' : 'Crear turno'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Modal de creación y edición de turnos o eventos del calendario.
 */
export function CalendarEventModal({
  open,
  draftKey,
  ...formProps
}: CalendarEventModalProps) {
  if (!open) return null;
  return <CalendarEventModalForm key={draftKey} {...formProps} />;
}
