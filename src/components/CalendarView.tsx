'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { WeeklyScheduleMatrix } from '@/components/WeeklyScheduleMatrix';
import type { Database } from '@/types/database';
import type {
  DepartmentRow,
  EmployeeRow,
  OrganizationWithRole,
} from '@/lib/services/organizationService';
import {
  addDaysToIsoDate,
  formatMonthYearEs,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import {
  eventFormSchema,
  personalCalendarInputSchema,
} from '@/lib/validation/calendar';
import { recordAuditEvent } from '@/lib/services/auditService';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Database['public']['Tables']['events']['Row'];

type ViewMode = 'day' | 'week' | 'month' | 'matrix';

interface CalendarViewProps {
  userId: string;
  timeZone: string;
  calendars: CalendarRow[];
  trashedCalendars?: CalendarRow[];
  events: EventRow[];
  organizations?: OrganizationWithRole[];
  activeOrgId?: string | null;
  canManage?: boolean;
  employeeOnly?: boolean;
  rosterName?: string | null;
  departments?: DepartmentRow[];
  employees?: EmployeeRow[];
  initialMonth?: string;
  initialScope?: 'all' | 'org' | 'personal';
  openNewOnLoad?: boolean;
  loadedRange?: { start: string; end: string };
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
  const raw = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatFullDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const raw = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dt);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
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

export function CalendarView({
  userId,
  timeZone,
  calendars,
  trashedCalendars = [],
  events,
  organizations = [],
  activeOrgId = null,
  canManage = true,
  employeeOnly = false,
  rosterName = null,
  departments = [],
  employees = [],
  initialMonth,
  initialScope,
  openNewOnLoad = false,
  loadedRange,
}: CalendarViewProps) {
  const router = useRouter();
  const todayStr = useMemo(() => getLocalDateParts(new Date(), timeZone).dateStr, [timeZone]);
  const defaultAnchor =
    initialMonth && initialMonth !== todayStr.slice(0, 7) ? `${initialMonth}-01` : todayStr;

  const hasOrg = Boolean(activeOrgId);
  const resolvedInitialScope: 'all' | 'org' | 'personal' =
    initialScope === 'personal'
      ? 'personal'
      : initialScope === 'org' && hasOrg
        ? 'org'
        : initialScope === 'all' && hasOrg
          ? 'all'
          : hasOrg
            ? 'all'
            : 'personal';
  const initialPersonalCalendars = calendars.filter(
    (c) => !c.organization_id && c.user_id === userId,
  );
  const initialOrgCalendars = calendars.filter((c) => c.organization_id === activeOrgId);
  const initialScopeCalendars =
    resolvedInitialScope === 'personal'
      ? initialPersonalCalendars
      : initialOrgCalendars.length > 0
        ? initialOrgCalendars
        : calendars;

  const [scope, setScope] = useState<'all' | 'org' | 'personal'>(resolvedInitialScope);
  const [viewMode, setViewMode] = useState<ViewMode>(
    resolvedInitialScope !== 'personal' && hasOrg && !employeeOnly ? 'matrix' : 'month',
  );
  const [selectedDeptId, setSelectedDeptId] = useState<string>('all');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('all');
  const [employeeSearch, setEmployeeSearch] = useState('');

  const [personalModalOpen, setPersonalModalOpen] = useState(
    () => openNewOnLoad && resolvedInitialScope === 'personal' && initialPersonalCalendars.length === 0,
  );
  const [personalCalName, setPersonalCalName] = useState('');
  const [personalCalColor, setPersonalCalColor] = useState('#1E3A8A');
  const [savingPersonalCal, setSavingPersonalCal] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [anchorDate, setAnchorDate] = useState(defaultAnchor);
  const [selectedDate, setSelectedDate] = useState(defaultAnchor);
  const [visibleCalendarIds, setVisibleCalendarIds] = useState<Set<string>>(
    () => new Set(calendars.filter((c) => c.is_visible).map((c) => c.id)),
  );

  const [modalOpen, setModalOpen] = useState(
    () => openNewOnLoad && initialScopeCalendars.length > 0,
  );
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null);
  const [calendarId, setCalendarId] = useState(initialScopeCalendars[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [startInput, setStartInput] = useState(`${todayStr}T09:00`);
  const [endInput, setEndInput] = useState(`${todayStr}T10:00`);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [editingCalendar, setEditingCalendar] = useState<CalendarRow | null>(null);
  const [calName, setCalName] = useState('');
  const [calColor, setCalColor] = useState('#1E3A8A');
  const [savingCalendar, setSavingCalendar] = useState(false);

  async function handleSaveCalendar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const newName = calName.trim();
    if (!editingCalendar || !newName) return;
    const oldName = editingCalendar.name;
    setSavingCalendar(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('calendars')
        .update({ name: newName, color: calColor })
        .eq('id', editingCalendar.id);
      if (!error) {
        if (oldName && oldName !== newName) {
          const matchingEvents = events.filter(
            (ev) => ev.calendar_id === editingCalendar.id && ev.title.includes(oldName),
          );
          await Promise.all(
            matchingEvents.map((ev) =>
              supabase
                .from('events')
                .update({ title: ev.title.replaceAll(oldName, newName) })
                .eq('id', ev.id),
            ),
          );
        }
        setEditingCalendar(null);
        router.refresh();
      }
    } finally {
      setSavingCalendar(false);
    }
  }

  async function handleTrashCalendar(cal: CalendarRow) {
    setSavingCalendar(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('calendars')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', cal.id);
      if (!error) {
        await recordAuditEvent(supabase, {
          organizationId: cal.organization_id ?? null,
          actorId: userId,
          action: 'calendar_trashed',
          entityType: 'calendar',
          entityId: cal.id,
          metadata: { name: cal.name },
        });
        setEditingCalendar(null);
        router.refresh();
      }
    } finally {
      setSavingCalendar(false);
    }
  }

  async function handleRestoreCalendar(cal: CalendarRow) {
    const supabase = createClient();
    const { error } = await supabase
      .from('calendars')
      .update({ deleted_at: null })
      .eq('id', cal.id);
    if (!error) {
      await recordAuditEvent(supabase, {
        organizationId: cal.organization_id ?? null,
        actorId: userId,
        action: 'calendar_restored',
        entityType: 'calendar',
        entityId: cal.id,
        metadata: { name: cal.name },
      });
      router.refresh();
    }
  }

  const calendarMap = useMemo(() => {
    const map = new Map<string, CalendarRow>();
    for (const cal of calendars) {
      map.set(cal.id, cal);
    }
    return map;
  }, [calendars]);

  const personalCalendars = useMemo(
    () => calendars.filter((c) => !c.organization_id && c.user_id === userId),
    [calendars, userId],
  );
  const orgCalendars = useMemo(
    () => calendars.filter((c) => c.organization_id === activeOrgId),
    [calendars, activeOrgId],
  );
  const filteredOrgEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (selectedDeptId === 'none' && emp.department_id) return false;
      if (selectedDeptId !== 'all' && selectedDeptId !== 'none' && emp.department_id !== selectedDeptId) {
        return false;
      }
      if (employeeSearch.trim()) {
        return emp.full_name.toLowerCase().includes(employeeSearch.trim().toLowerCase());
      }
      return true;
    });
  }, [employees, selectedDeptId, employeeSearch]);

  const scopedEmployeesForMatrix = useMemo(() => {
    if (selectedEmployeeId !== 'all') {
      return filteredOrgEmployees.filter((emp) => emp.id === selectedEmployeeId);
    }
    return filteredOrgEmployees;
  }, [filteredOrgEmployees, selectedEmployeeId]);

  const filteredEvents = useMemo(() => {
    if (scope === 'personal') {
      return events.filter((ev) => !ev.organization_id && visibleCalendarIds.has(ev.calendar_id));
    }
    const allowedEmpIds = new Set(scopedEmployeesForMatrix.map((e) => e.id));
    const allowedLegacyCalIds = new Set(
      scopedEmployeesForMatrix.map((e) => e.legacy_calendar_id).filter(Boolean),
    );
    return events.filter((ev) => {
      if (scope === 'all' && !ev.organization_id) {
        return visibleCalendarIds.has(ev.calendar_id);
      }
      if (ev.organization_id !== activeOrgId) return false;
      if (selectedDeptId === 'all' && selectedEmployeeId === 'all' && !employeeSearch.trim()) {
        return true;
      }
      if (ev.employee_id && allowedEmpIds.has(ev.employee_id)) return true;
      if (allowedLegacyCalIds.has(ev.calendar_id)) return true;
      return false;
    });
  }, [
    events,
    scope,
    visibleCalendarIds,
    activeOrgId,
    scopedEmployeesForMatrix,
    selectedDeptId,
    selectedEmployeeId,
    employeeSearch,
  ]);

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
    const label = formatMonthYearEs(year, month);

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
      .eq('id', id);
  }

  function setAllCalendarsVisible(visible: boolean) {
    setVisibleCalendarIds(visible ? new Set(calendars.map((c) => c.id)) : new Set());
    if (calendars.length === 0) return;
    const supabase = createClient();
    void supabase
      .from('calendars')
      .update({ is_visible: visible })
      .in(
        'id',
        calendars.map((c) => c.id),
      );
  }

  function syncWindowIfNeeded(targetDate: string) {
    if (!loadedRange) return;
    if (targetDate <= loadedRange.start || targetDate >= loadedRange.end) {
      router.push(`/calendar?month=${targetDate.slice(0, 7)}`);
    }
  }

  function shiftRange(direction: -1 | 1) {
    if (viewMode === 'day') {
      const next = addDays(selectedDate, direction);
      setSelectedDate(next);
      setAnchorDate(next);
      syncWindowIfNeeded(next);
      return;
    }
    if (viewMode === 'week') {
      const next = addDays(anchorDate, direction * 7);
      setAnchorDate(next);
      syncWindowIfNeeded(next);
      return;
    }
    const [year, month] = anchorDate.split('-').map(Number);
    const dt = new Date(Date.UTC(year, month - 1 + direction, 1));
    const nextMonthDate = dt.toISOString().slice(0, 10);
    setAnchorDate(nextMonthDate);
    syncWindowIfNeeded(nextMonthDate);
  }

  function openNewEventModal(defaultDate = selectedDate) {
    setEditingEvent(null);
    setCalendarId(
      scope === 'personal'
        ? (personalCalendars[0]?.id ?? '')
        : (orgCalendars[0]?.id ?? calendars[0]?.id ?? ''),
    );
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
      const selectedCal = calendars.find((c) => c.id === parsed.data.calendar_id);
      const payload = {
        calendar_id: parsed.data.calendar_id,
        organization_id: selectedCal?.organization_id ?? null,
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
        .eq('id', editingEvent.id);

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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-[#1E3A8A] uppercase">
            Planificación
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">Calendario</h1>
          <p className="text-xs text-[#64748B]">Zona horaria: {timeZone}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasOrg ? (
            <div className="flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setScope('all');
                  setViewMode(employeeOnly ? 'month' : 'matrix');
                }}
                className={`min-h-9 rounded-md px-3 text-xs font-semibold transition ${
                  scope === 'all' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                Todo
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('org');
                  setViewMode(employeeOnly ? 'month' : 'matrix');
                }}
                className={`min-h-9 rounded-md px-3 text-xs font-semibold transition ${
                  scope === 'org' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                Solo Trabajo
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('personal');
                  if (viewMode === 'matrix') setViewMode('month');
                }}
                className={`min-h-9 rounded-md px-3 text-xs font-semibold transition ${
                  scope === 'personal' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                Personal
              </button>
            </div>
          ) : null}

          {scope !== 'personal' ? (
            canManage ? (
              <>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
                >
                  <Upload className="h-4 w-4 text-[#64748B]" />
                  Importar
                </button>
                <button
                  type="button"
                  onClick={() => openNewEventModal()}
                  disabled={orgCalendars.length === 0 && calendars.length === 0}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  Nuevo turno
                </button>
              </>
            ) : null
          ) : (
            <>
              <button
                type="button"
                onClick={() => setPersonalModalOpen(true)}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <Plus className="h-4 w-4 text-[#1E3A8A]" />
                Calendario personal
              </button>
              <button
                type="button"
                onClick={() => openNewEventModal()}
                disabled={personalCalendars.length === 0}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                Nuevo evento
              </button>
            </>
          )}
        </div>
      </div>

      {/* Barra de vistas y navegación de rango */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white p-2 shadow-xs">
        <div className="flex flex-wrap rounded-lg bg-[#F8FAFC] p-1">
          {scope !== 'personal' && !employeeOnly ? (
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
                viewMode === 'matrix' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              Cuadrante
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setViewMode('day')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
              viewMode === 'day' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
            }`}
          >
            Día
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
              viewMode === 'week' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
            }`}
          >
            Semana
          </button>
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
              viewMode === 'month' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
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
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-700 transition hover:bg-stone-100 active:scale-[0.96]"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAnchorDate(todayStr);
              setSelectedDate(todayStr);
              if (initialMonth && todayStr.slice(0, 7) !== initialMonth) {
                router.push('/calendar');
              }
            }}
            className="min-h-11 rounded-xl px-3 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 active:scale-[0.96]"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={() => shiftRange(1)}
            aria-label="Siguiente"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-700 transition hover:bg-stone-100 active:scale-[0.96]"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Filtros: Empresa/Todo (compactos) vs Personal (privado) */}
      {scope !== 'personal' ? (
        employeeOnly ? (
          <p className="text-xs font-medium text-[#64748B]">
            Mostrando únicamente tus turnos asignados.
          </p>
        ) : (
        <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xs sm:grid-cols-2">
          <div>
            <label htmlFor="filter-dept" className="mb-1 block text-[11px] font-semibold text-[#64748B] uppercase">
              Departamento
            </label>
            <select
              id="filter-dept"
              value={selectedDeptId}
              onChange={(e) => {
                setSelectedDeptId(e.target.value);
                setSelectedEmployeeId('all');
              }}
              className="min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-sm"
            >
              <option value="all">Todos</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
              <option value="none">Sin departamento</option>
            </select>
          </div>
          <div>
            <label htmlFor="filter-emp-search" className="mb-1 block text-[11px] font-semibold text-[#64748B] uppercase">
              Empleado
            </label>
            <div className="flex gap-1.5">
              <input
                id="filter-emp-search"
                type="search"
                value={employeeSearch}
                onChange={(e) => setEmployeeSearch(e.target.value)}
                placeholder="Buscar..."
                className="min-h-10 w-28 shrink-0 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-sm"
              />
              <select
                aria-label="Seleccionar empleado"
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className="min-h-10 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-sm"
              >
                <option value="all">Todos ({filteredOrgEmployees.length})</option>
                {filteredOrgEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
        )
      ) : (
        <div className="space-y-2">
          <p className="text-xs font-medium text-[#64748B]">
            Calendario privado: solo visible para ti.
          </p>
          {personalCalendars.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {personalCalendars.length > 2 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setAllCalendarsVisible(true)}
                    className="min-h-10 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-xs font-semibold text-[#0F172A] transition active:scale-[0.98] hover:bg-slate-100"
                  >
                    Todas
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllCalendarsVisible(false)}
                    className="min-h-10 rounded-full border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#64748B] transition active:scale-[0.98] hover:bg-[#F8FAFC]"
                  >
                    Ninguna
                  </button>
                </>
              ) : null}
              {personalCalendars.map((cal) => {
                const active = visibleCalendarIds.has(cal.id);
                return (
                  <div key={cal.id} className="inline-flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => toggleCalendar(cal.id)}
                      aria-pressed={active}
                      className={`inline-flex min-h-11 select-none items-center gap-2 rounded-full border px-4 text-sm font-medium transition-all duration-150 active:scale-[0.98] ${
                        active
                          ? 'border-[#0F172A] bg-[#0F172A] text-white'
                          : 'border-[#E2E8F0] bg-white text-slate-600'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60"
                        style={{ backgroundColor: cal.color }}
                      />
                      {cal.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Editar ${cal.name}`}
                      onClick={() => {
                        setEditingCalendar(cal);
                        setCalName(cal.name);
                        setCalColor(cal.color);
                      }}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              No tienes calendarios personales aún. Crea uno con el botón «+ Calendario personal».
            </div>
          )}
        </div>
      )}

      {/* Cuadrante semanal B2B */}
      {scope !== 'personal' && viewMode === 'matrix' ? (
        <WeeklyScheduleMatrix
          employees={scopedEmployeesForMatrix}
          departments={departments}
          events={filteredEvents}
          weekStartDate={getMondayOfWeek(anchorDate)}
          timeZone={timeZone}
          canManage={canManage}
          onCellClick={({ employee, dateStr, block }) => {
            if (!canManage) return;
            setSelectedDate(dateStr);
            if (block && block.segments[0]) {
              const firstEvent = events.find((e) => e.id === block.segments[0].id);
              if (firstEvent) {
                openEditEventModal(firstEvent);
                return;
              }
            }
            openNewEventModal(dateStr);
            if (employee.legacy_calendar_id) {
              setCalendarId(employee.legacy_calendar_id);
            }
            setTitle(`Turno ${employee.full_name}`);
          }}
        />
      ) : null}

      {/* Cuadrícula compacta mensual */}
      {viewMode === 'month' ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
          <h2 className="mb-3 text-center text-sm font-semibold text-[#0F172A]">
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
                  className={`flex min-h-14 flex-col items-center justify-start rounded-xl px-1 pt-1.5 pb-1 text-sm font-medium tabular-nums transition ${
                    isSelected
                      ? 'bg-[#0F172A] text-white shadow-xs'
                      : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-full ${
                      isToday && !isSelected
                        ? 'bg-[#1E3A8A] text-xs font-bold text-white'
                        : ''
                    }`}
                  >
                    {Number(dateStr.slice(8, 10))}
                  </span>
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
                          className={`text-[9px] leading-none font-semibold tabular-nums ${
                            isSelected ? 'text-slate-200' : 'text-[#64748B]'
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
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
              Semana del {formatShortDateEs(weekDates[0])}
            </h2>
            <span className="text-xs tabular-nums text-[#64748B]">{displayedEvents.length} turnos</span>
          </div>

          <div className="space-y-2.5">
            {weekDates.map((dateStr) => {
              const dayEvents = eventsByDate.get(dateStr) ?? [];
              const isToday = dateStr === todayStr;

              return (
                <div
                  key={dateStr}
                  className={`rounded-xl border p-3.5 shadow-xs ${
                    isToday
                      ? 'border-blue-200 bg-blue-50/40'
                      : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold tabular-nums text-[#0F172A]">
                      {formatDateHeading(dateStr)}
                      {isToday ? (
                        <span className="ml-2 rounded-full bg-[#1E3A8A] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Hoy
                        </span>
                      ) : null}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openNewEventModal(dateStr)}
                      aria-label={`Añadir turno el ${formatShortDateEs(dateStr)}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#1E3A8A]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {dayEvents.length === 0 ? (
                    <p className="text-xs text-slate-400">Sin turnos</p>
                  ) : (
                    <ul className="space-y-2">
                      {dayEvents.map((event) => {
                        const cal = calendarMap.get(event.calendar_id);
                        const color = cal?.color ?? '#1E3A8A';
                        const startLabel = formatTimeInZone(event.start_time, timeZone);
                        const endLabel = formatTimeInZone(event.end_time, timeZone);

                        return (
                          <li key={event.id}>
                            <button
                              type="button"
                              onClick={() => openEditEventModal(event)}
                              className="flex w-full items-stretch overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-left transition hover:border-slate-300 active:scale-[0.99]"
                            >
                              <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                              <div className="min-w-0 flex-1 px-3 py-2.5">
                                <p className="truncate text-sm font-semibold text-[#0F172A]">
                                  {event.title}
                                </p>
                                <p className="mt-0.5 text-xs tabular-nums text-[#64748B]">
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
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
              {viewMode === 'day'
                ? formatFullDateHeading(selectedDate)
                : `Turnos del ${formatShortDateEs(selectedDate)}`}
            </h2>
            <span className="text-xs tabular-nums text-[#64748B]">{displayedEvents.length} turnos</span>
          </div>

          {displayedEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] bg-white px-4 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-medium text-[#0F172A]">No hay turnos visibles</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Pulsa &ldquo;Nuevo turno&rdquo; o activa un calendario arriba.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {displayedEvents.map(({ event }) => {
                const cal = calendarMap.get(event.calendar_id);
                const color = cal?.color ?? '#1E3A8A';
                const startLabel = formatTimeInZone(event.start_time, timeZone);
                const endLabel = formatTimeInZone(event.end_time, timeZone);

                return (
                  <li key={event.id}>
                    <button
                      type="button"
                      onClick={() => openEditEventModal(event)}
                      className="flex w-full items-stretch overflow-hidden rounded-xl border border-[#E2E8F0] bg-white text-left shadow-xs transition hover:border-slate-300 active:scale-[0.99]"
                    >
                      <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                      <div className="flex flex-1 items-center justify-between gap-3 px-4 py-3.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#0F172A]">
                            {event.title}
                          </p>
                          <p className="mt-0.5 text-xs tabular-nums text-[#64748B]">
                            {startLabel} - {endLabel}
                            {cal ? ` · ${cal.name}` : ''}
                          </p>
                          {event.notes ? (
                            <p className="mt-1 line-clamp-2 text-xs text-[#64748B]">{event.notes}</p>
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

      {/* Modal crear / editar evento (Bottom Sheet en móvil) */}
      {modalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="event-modal-title"
          className="fixed inset-0 z-30 flex items-end justify-center bg-slate-900/40 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:pb-5">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />
            <div className="mb-4 flex items-center justify-between">
              <h2 id="event-modal-title" className="text-base font-bold text-[#0F172A]">
                {editingEvent ? 'Editar turno' : 'Nuevo turno'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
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
                  onChange={(e) => setCalendarId(e.target.value)}
                  required
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
                >
                  {(scope === 'personal' ? personalCalendars : calendars).map((cal) => (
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
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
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
                    className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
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
                    className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ev-notes" className="mb-1 block text-xs font-semibold text-slate-700">
                  Notas (opcional)
                </label>
                <textarea
                  id="ev-notes"
                  rows={2}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Detalles adicionales..."
                  className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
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
                  className="inline-flex min-h-11 flex-1 select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {editingEvent ? 'Guardar cambios' : 'Crear turno'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Modal para editar nombre y color de un calendario/empleado */}
      {editingCalendar ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F172A]">Editar calendario</h2>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setEditingCalendar(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#64748B] hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveCalendar} className="space-y-4">
              <div>
                <label htmlFor="edit-cal-name" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  Nombre
                </label>
                <input
                  id="edit-cal-name"
                  type="text"
                  required
                  value={calName}
                  onChange={(e) => setCalName(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor="edit-cal-color" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  Color
                </label>
                <div className="flex items-center gap-3">
                  <input
                    id="edit-cal-color"
                    type="color"
                    value={calColor}
                    onChange={(e) => setCalColor(e.target.value)}
                    className="h-11 w-14 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                  />
                  <span className="font-mono text-xs text-[#64748B]">{calColor}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingCalendar}
                  onClick={() => handleTrashCalendar(editingCalendar)}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Mover a papelera
                </button>
                <button
                  type="submit"
                  disabled={savingCalendar || !calName.trim()}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0F172A] text-sm font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {savingCalendar ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Papelera de calendarios */}
      {trashedCalendars.length > 0 ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <p className="mb-2.5 text-xs font-semibold tracking-wider text-[#64748B] uppercase">
            Papelera ({trashedCalendars.length})
          </p>
          <ul className="divide-y divide-slate-100">
            {trashedCalendars.map((cal) => (
              <li key={cal.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2 truncate text-slate-600">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full opacity-60"
                    style={{ backgroundColor: cal.color }}
                  />
                  <span className="truncate">{cal.name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleRestoreCalendar(cal)}
                  className="min-h-9 shrink-0 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#1E3A8A] hover:bg-slate-100"
                >
                  Restaurar
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Modal para crear calendario personal */}
      {personalModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F172A]">Nuevo calendario personal</h2>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setPersonalModalOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const parsed = personalCalendarInputSchema.safeParse({
                  name: personalCalName,
                  color: personalCalColor,
                  category: 'other',
                });
                if (!parsed.success) return;
                setSavingPersonalCal(true);
                try {
                  const supabase = createClient();
                  const { error } = await supabase.from('calendars').insert({
                    user_id: userId,
                    organization_id: null,
                    name: parsed.data.name,
                    color: parsed.data.color,
                    category: parsed.data.category,
                    is_visible: true,
                  });
                  if (!error) {
                    setPersonalCalName('');
                    setPersonalModalOpen(false);
                    router.refresh();
                  }
                } finally {
                  setSavingPersonalCal(false);
                }
              }}
              className="space-y-4"
            >
              <div>
                <label htmlFor="personal-cal-name" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  Nombre
                </label>
                <input
                  id="personal-cal-name"
                  type="text"
                  required
                  value={personalCalName}
                  onChange={(e) => setPersonalCalName(e.target.value)}
                  placeholder="Ej. Boxeo, Médico, Clases..."
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor="personal-cal-color" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  Color
                </label>
                <div className="flex items-center gap-3">
                  <input
                    id="personal-cal-color"
                    type="color"
                    value={personalCalColor}
                    onChange={(e) => setPersonalCalColor(e.target.value)}
                    className="h-11 w-14 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                  />
                  <span className="font-mono text-xs text-slate-500">{personalCalColor}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPersonalModalOpen(false)}
                  className="min-h-11 flex-1 rounded-lg border border-[#E2E8F0] bg-white text-sm font-semibold text-slate-700 hover:bg-[#F8FAFC]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPersonalCal || !personalCalName.trim()}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#0F172A] text-sm font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {savingPersonalCal ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Crear
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <ScreenshotImporter
        open={importOpen}
        onClose={() => setImportOpen(false)}
        calendars={calendars}
        timezone={timeZone}
        initialMode="schedule"
        rosterName={rosterName}
        managedOrganizations={organizations.filter(
          (o) =>
            o.mode === 'coworker_group' || o.role === 'owner' || o.role === 'manager',
        )}
      />
    </section>
  );
}
