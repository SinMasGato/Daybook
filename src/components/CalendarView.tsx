'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Plus, Trash2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { Database } from '@/types/database';
import { addDaysToIsoDate, formatTimeInZone, getLocalDateParts } from '@/lib/time';
import { eventFormSchema } from '@/lib/validation/calendar';
import { BoxingGloveIcon, ChefKnifeIcon } from '@/components/icons/FriendlyIcons';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Database['public']['Tables']['events']['Row'];

type ViewMode = 'day' | 'week' | 'month';

interface CalendarViewProps {
  userId: string;
  timeZone: string;
  calendars: CalendarRow[];
  events: EventRow[];
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getMondayOfWeek(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(dateStr, diff);
}

function formatDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

function formatFullDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dt);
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

export function CalendarView({ userId, timeZone, calendars, events }: CalendarViewProps) {
  const router = useRouter();
  const todayStr = useMemo(() => getLocalDateParts(new Date(), timeZone).dateStr, [timeZone]);

  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [anchorDate, setAnchorDate] = useState(todayStr);
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [visibleCalendarIds, setVisibleCalendarIds] = useState<Set<string>>(
    () => new Set(calendars.filter((c) => c.is_visible).map((c) => c.id)),
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null);
  const [calendarId, setCalendarId] = useState(calendars[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [startInput, setStartInput] = useState(`${todayStr}T09:00`);
  const [endInput, setEndInput] = useState(`${todayStr}T10:00`);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const calendarMap = useMemo(() => {
    const map = new Map<string, CalendarRow>();
    for (const cal of calendars) {
      map.set(cal.id, cal);
    }
    return map;
  }, [calendars]);

  const filteredEvents = useMemo(
    () => events.filter((ev) => visibleCalendarIds.has(ev.calendar_id)),
    [events, visibleCalendarIds],
  );

  const eventsByDate = useMemo(() => {
    const map = new Map<string, EventRow[]>();
    for (const ev of filteredEvents) {
      const dateStr = getLocalDateParts(new Date(ev.start_time), timeZone).dateStr;
      const list = map.get(dateStr) ?? [];
      list.push(ev);
      map.set(dateStr, list);
    }
    return map;
  }, [filteredEvents, timeZone]);

  const weekDates = useMemo(() => {
    const monday = getMondayOfWeek(anchorDate);
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }, [anchorDate]);

  const monthInfo = useMemo(() => {
    const [year, month] = anchorDate.split('-').map(Number);
    const firstDay = new Date(Date.UTC(year, month - 1, 1));
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const firstWeekday = (firstDay.getUTCDay() + 6) % 7; // Lunes = 0
    const label = new Intl.DateTimeFormat('es-ES', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, 15)));

    const days: Array<string | null> = [];
    for (let i = 0; i < firstWeekday; i += 1) days.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      days.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    return { label, days };
  }, [anchorDate]);

  function toggleCalendar(id: string) {
    let nextVisible = false;
    setVisibleCalendarIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        nextVisible = false;
      } else {
        next.add(id);
        nextVisible = true;
      }
      return next;
    });

    const supabase = createClient();
    void supabase
      .from('calendars')
      .update({ is_visible: nextVisible })
      .eq('id', id)
      .eq('user_id', userId);
  }

  function setAllCalendarsVisible(visible: boolean) {
    setVisibleCalendarIds(visible ? new Set(calendars.map((c) => c.id)) : new Set());
    const supabase = createClient();
    void supabase
      .from('calendars')
      .update({ is_visible: visible })
      .eq('user_id', userId);
  }

  function shiftRange(direction: -1 | 1) {
    if (viewMode === 'day') {
      const next = addDays(selectedDate, direction);
      setSelectedDate(next);
      setAnchorDate(next);
      return;
    }
    if (viewMode === 'week') {
      setAnchorDate((prev) => addDays(prev, direction * 7));
      return;
    }
    const [year, month] = anchorDate.split('-').map(Number);
    const dt = new Date(Date.UTC(year, month - 1 + direction, 1));
    setAnchorDate(dt.toISOString().slice(0, 10));
  }

  function openNewEventModal(defaultDate = selectedDate) {
    setEditingEvent(null);
    setCalendarId(calendars[0]?.id ?? '');
    setTitle('');
    setNotes('');
    setStartInput(`${defaultDate}T09:00`);
    setEndInput(`${defaultDate}T10:00`);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditEventModal(event: EventRow) {
    setEditingEvent(event);
    setCalendarId(event.calendar_id);
    setTitle(event.title);
    setNotes(event.notes ?? '');
    setStartInput(toLocalDateTimeInput(event.start_time, timeZone));
    setEndInput(toLocalDateTimeInput(event.end_time, timeZone));
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const [startDatePart, startTimePart] = startInput.split('T');
    const [endDatePart, endTimePart] = endInput.split('T');
    let normalizedEndInput = endInput;
    if (startDatePart && endDatePart && startTimePart && endTimePart && endDatePart === startDatePart && endTimePart <= startTimePart) {
      normalizedEndInput = `${addDaysToIsoDate(endDatePart, 1)}T${endTimePart}`;
    }

    const parsed = eventFormSchema.safeParse({
      calendar_id: calendarId,
      title,
      notes: notes || undefined,
      start_time: localInputToIso(startInput),
      end_time: localInputToIso(normalizedEndInput),
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del evento.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const payload = {
        calendar_id: parsed.data.calendar_id,
        title: parsed.data.title,
        notes: parsed.data.notes ?? null,
        start_time: parsed.data.start_time,
        end_time: parsed.data.end_time,
      };

      const { error } = editingEvent
        ? await supabase
            .from('events')
            .update(payload)
            .eq('id', editingEvent.id)
            .eq('user_id', userId)
        : await supabase.from('events').insert({ ...payload, user_id: userId });

      if (error) {
        setFormError('No se pudo guardar el evento. Inténtalo de nuevo.');
        setSaving(false);
        return;
      }

      setModalOpen(false);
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
      const { error } = await supabase
        .from('events')
        .delete()
        .eq('id', editingEvent.id)
        .eq('user_id', userId);

      if (error) {
        setFormError('No se pudo borrar el evento. Inténtalo de nuevo.');
        setDeleting(false);
        return;
      }

      setModalOpen(false);
      router.refresh();
    } catch {
      setFormError('Error de conexión al borrar el evento.');
    } finally {
      setDeleting(false);
    }
  }

  const displayedEvents =
    viewMode === 'week'
      ? weekDates.flatMap((dateStr) =>
          (eventsByDate.get(dateStr) ?? []).map((event) => ({ dateStr, event })),
        )
      : (eventsByDate.get(selectedDate) ?? []).map((event) => ({ dateStr: selectedDate, event }));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-800">Calendario</h1>
          <p className="text-xs text-stone-500">Zona horaria: {timeZone}</p>
        </div>
        <button
          type="button"
          onClick={() => openNewEventModal()}
          disabled={calendars.length === 0}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2D6A4F] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Nuevo evento
        </button>
      </div>

      {/* Selector de vista y navegación de rango */}
      <div className="flex items-center justify-between gap-2 rounded-3xl border border-stone-200/80 bg-white/95 p-2 shadow-xs">
        <div className="flex rounded-xl bg-stone-100 p-1">
          <button
            type="button"
            onClick={() => setViewMode('day')}
            className={`min-h-9 rounded-lg px-3 text-sm font-semibold transition ${
              viewMode === 'day' ? 'bg-white text-stone-800 shadow-xs' : 'text-stone-500'
            }`}
          >
            Día
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`min-h-9 rounded-lg px-3 text-sm font-semibold transition ${
              viewMode === 'week' ? 'bg-white text-stone-800 shadow-xs' : 'text-stone-500'
            }`}
          >
            Semana
          </button>
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`min-h-9 rounded-lg px-3 text-sm font-semibold transition ${
              viewMode === 'month' ? 'bg-white text-stone-800 shadow-xs' : 'text-stone-500'
            }`}
          >
            Mes
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => shiftRange(-1)}
            aria-label="Anterior"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-700 hover:bg-stone-100"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAnchorDate(todayStr);
              setSelectedDate(todayStr);
            }}
            className="min-h-10 rounded-xl px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={() => shiftRange(1)}
            aria-label="Siguiente"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-700 hover:bg-stone-100"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Filtros toggle por calendario */}
      {calendars.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {calendars.length > 2 ? (
            <>
              <button
                type="button"
                onClick={() => setAllCalendarsVisible(true)}
                className="min-h-9 rounded-full border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-[#2D6A4F] transition hover:bg-emerald-100"
              >
                Todas
              </button>
              <button
                type="button"
                onClick={() => setAllCalendarsVisible(false)}
                className="min-h-9 rounded-full border border-stone-200 bg-white px-3 text-xs font-semibold text-stone-600 transition hover:bg-stone-100"
              >
                Ninguna
              </button>
            </>
          ) : null}
          {calendars.map((cal) => {
            const active = visibleCalendarIds.has(cal.id);
            return (
              <button
                key={cal.id}
                type="button"
                onClick={() => toggleCalendar(cal.id)}
                aria-pressed={active}
                className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition ${
                  active
                    ? 'border-[#2D6A4F] bg-[#2D6A4F] text-white'
                    : 'border-stone-300 bg-white text-stone-500'
                }`}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60"
                  style={{ backgroundColor: cal.color }}
                />
                {cal.category === 'work' ? (
                  <ChefKnifeIcon className="h-4 w-4 shrink-0" />
                ) : cal.category === 'boxing' ? (
                  <BoxingGloveIcon className="h-4 w-4 shrink-0" />
                ) : null}
                {cal.name}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          No hay calendarios configurados para tu cuenta todavía.
        </div>
      )}

      {/* Cuadrícula compacta mensual */}
      {viewMode === 'month' ? (
        <div className="rounded-3xl border border-stone-200/80 bg-white/95 p-3 shadow-xs">
          <h2 className="mb-3 text-center text-sm font-semibold capitalize text-stone-800">
            {monthInfo.label}
          </h2>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-stone-500">
            {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthInfo.days.map((dateStr, idx) => {
              if (!dateStr) return <div key={`empty-${idx}`} />;
              const dayEvents = eventsByDate.get(dateStr) ?? [];
              const distinctCalendars = Array.from(
                new Map(
                  dayEvents
                    .map((ev) => calendarMap.get(ev.calendar_id))
                    .filter((cal): cal is CalendarRow => Boolean(cal))
                    .map((cal) => [cal.id, cal]),
                ).values(),
              );
              const visibleDots = distinctCalendars.slice(0, 4);
              const extraCount = distinctCalendars.length - visibleDots.length;
              const isSelected = dateStr === selectedDate;
              const isToday = dateStr === todayStr;

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  className={`flex min-h-14 flex-col items-center justify-start rounded-xl px-1 pt-1.5 pb-1 text-sm font-medium transition ${
                    isSelected
                      ? 'bg-[#2D6A4F] text-white'
                      : isToday
                        ? 'border border-[#2D6A4F] text-stone-800'
                        : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span>{Number(dateStr.slice(8, 10))}</span>
                  {visibleDots.length > 0 ? (
                    <div className="mt-1 flex max-w-full flex-wrap items-center justify-center gap-0.5">
                      {visibleDots.map((cal) => (
                        <span
                          key={cal.id}
                          className={`h-1.5 w-2.5 rounded-full ${isSelected ? 'ring-1 ring-white/80' : ''}`}
                          style={{ backgroundColor: cal.color }}
                        />
                      ))}
                      {extraCount > 0 ? (
                        <span
                          className={`text-[9px] leading-none font-semibold ${
                            isSelected ? 'text-emerald-100' : 'text-stone-500'
                          }`}
                        >
                          +{extraCount}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Lista de eventos */}
      {viewMode === 'week' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-700">
              Semana del {formatDateHeading(weekDates[0])}
            </h2>
            <span className="text-xs text-stone-500">{displayedEvents.length} eventos</span>
          </div>

          <div className="space-y-2.5">
            {weekDates.map((dateStr) => {
              const dayEvents = eventsByDate.get(dateStr) ?? [];
              const isToday = dateStr === todayStr;

              return (
                <div
                  key={dateStr}
                  className={`rounded-3xl border p-3.5 ${
                    isToday
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : 'border-stone-200/80 bg-white/95'
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold capitalize text-stone-700">
                      {formatDateHeading(dateStr)}
                      {isToday ? (
                        <span className="ml-2 rounded-full bg-[#2D6A4F] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Hoy
                        </span>
                      ) : null}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openNewEventModal(dateStr)}
                      aria-label={`Añadir evento el ${dateStr}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-600 transition hover:bg-emerald-50 hover:text-[#2D6A4F]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {dayEvents.length === 0 ? (
                    <p className="text-xs text-stone-400">Sin turnos</p>
                  ) : (
                    <ul className="space-y-2">
                      {dayEvents.map((event) => {
                        const cal = calendarMap.get(event.calendar_id);
                        const color = cal?.color ?? '#2D6A4F';
                        const startLabel = formatTimeInZone(event.start_time, timeZone);
                        const endLabel = formatTimeInZone(event.end_time, timeZone);

                        return (
                          <li key={event.id}>
                            <button
                              type="button"
                              onClick={() => openEditEventModal(event)}
                              className="flex w-full items-stretch overflow-hidden rounded-2xl border border-stone-200/70 bg-[#FAF8F5] text-left transition hover:border-stone-300"
                            >
                              <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                              <div className="min-w-0 flex-1 px-3 py-2.5">
                                <p className="truncate text-sm font-semibold text-stone-800">
                                  {event.title}
                                </p>
                                <p className="mt-0.5 text-xs text-stone-500">
                                  {startLabel} - {endLabel}
                                  {cal ? ` · ${cal.name}` : ''}
                                </p>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold capitalize text-stone-700">
              {viewMode === 'day'
                ? formatFullDateHeading(selectedDate)
                : `Eventos del ${formatDateHeading(selectedDate)}`}
            </h2>
            <span className="text-xs text-stone-500">{displayedEvents.length} eventos</span>
          </div>

          {displayedEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-medium text-stone-700">No hay eventos visibles</p>
              <p className="mt-1 text-xs text-stone-500">
                Pulsa &ldquo;Nuevo evento&rdquo; o activa un calendario arriba.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {displayedEvents.map(({ event }) => {
                const cal = calendarMap.get(event.calendar_id);
                const color = cal?.color ?? '#3B82F6';
                const startLabel = formatTimeInZone(event.start_time, timeZone);
                const endLabel = formatTimeInZone(event.end_time, timeZone);

                return (
                  <li key={event.id}>
                    <button
                      type="button"
                      onClick={() => openEditEventModal(event)}
                      className="flex w-full items-stretch overflow-hidden rounded-3xl border border-stone-200/80 bg-white/95 text-left shadow-xs transition hover:border-stone-300 hover:shadow-sm"
                    >
                      <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                      <div className="flex flex-1 items-center justify-between gap-3 px-4 py-3.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-stone-800">
                            {event.title}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500">
                            {startLabel} - {endLabel}
                            {cal ? ` · ${cal.name}` : ''}
                          </p>
                          {event.notes ? (
                            <p className="mt-1 line-clamp-2 text-xs text-stone-500">{event.notes}</p>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Modal crear / editar evento */}
      {modalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="event-modal-title"
          className="fixed inset-0 z-30 flex items-end justify-center bg-[#2D6A4F]/40 p-4 sm:items-center"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="event-modal-title" className="text-base font-bold text-stone-800">
                {editingEvent ? 'Editar evento' : 'Nuevo evento'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="ev-calendar" className="mb-1 block text-xs font-semibold text-stone-700">
                  Calendario
                </label>
                <select
                  id="ev-calendar"
                  value={calendarId}
                  onChange={(e) => setCalendarId(e.target.value)}
                  required
                  className="min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F] focus:ring-2 focus:ring-[#2D6A4F]/10"
                >
                  {calendars.map((cal) => (
                    <option key={cal.id} value={cal.id}>
                      {cal.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="ev-title" className="mb-1 block text-xs font-semibold text-stone-700">
                  Título
                </label>
                <input
                  id="ev-title"
                  type="text"
                  required
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ej. Turno mañana o Entreno de boxeo"
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F] focus:ring-2 focus:ring-[#2D6A4F]/10"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="ev-start" className="mb-1 block text-xs font-semibold text-stone-700">
                    Inicio
                  </label>
                  <input
                    id="ev-start"
                    type="datetime-local"
                    required
                    value={startInput}
                    onChange={(e) => setStartInput(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F] focus:ring-2 focus:ring-[#2D6A4F]/10"
                  />
                </div>
                <div>
                  <label htmlFor="ev-end" className="mb-1 block text-xs font-semibold text-stone-700">
                    Fin
                  </label>
                  <input
                    id="ev-end"
                    type="datetime-local"
                    required
                    value={endInput}
                    onChange={(e) => setEndInput(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F] focus:ring-2 focus:ring-[#2D6A4F]/10"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ev-notes" className="mb-1 block text-xs font-semibold text-stone-700">
                  Notas (opcional)
                </label>
                <textarea
                  id="ev-notes"
                  rows={2}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Detalles adicionales..."
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-800 outline-none focus:border-[#2D6A4F] focus:ring-2 focus:ring-[#2D6A4F]/10"
                />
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
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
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
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {editingEvent ? 'Guardar cambios' : 'Crear evento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
