'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { WeeklyScheduleMatrix } from '@/components/WeeklyScheduleMatrix';
import type { Database } from '@/types/database';
import {
  updateEmployee,
  type DepartmentRow,
  type EmployeeRow,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import {
  addDaysToIsoDate,
  formatMonthYearEs,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import {
  calendarIdSchema,
  eventFormSchema,
  personalCalendarInputSchema,
} from '@/lib/validation/calendar';
import { recordAuditEvent } from '@/lib/services/auditService';
import { normalizeRosterKey } from '@/lib/rosterMatching';
import {
  buildBulkMovePayload,
  classifyCalendarScopes,
  resolveEventEmployee,
  resolveEventEmployeeId,
} from '@/lib/services/scheduleService';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Database['public']['Tables']['events']['Row'];

type ViewMode = 'day' | 'week' | 'month' | 'matrix';

interface CalendarViewProps {
  userId: string;
  timeZone: string;
  calendars: CalendarRow[];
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
  const initialScopes = classifyCalendarScopes(calendars, userId, activeOrgId);
  const resolvedInitialScope: 'all' | 'org' | 'personal' =
    initialScope === 'personal'
      ? 'personal'
      : initialScope === 'org'
        ? 'org'
        : 'all';
  const initialScopeCalendars =
    resolvedInitialScope === 'personal'
      ? initialScopes.ownPersonalCalendars
      : resolvedInitialScope === 'org'
        ? canManage
          ? initialScopes.workCalendars
          : initialScopes.ownWorkCalendars
        : canManage
          ? [...initialScopes.workCalendars, ...initialScopes.ownPersonalCalendars]
          : [...initialScopes.ownWorkCalendars, ...initialScopes.ownPersonalCalendars];

  const [scope, setScope] = useState<'all' | 'org' | 'personal'>(resolvedInitialScope);
  const [viewMode, setViewMode] = useState<ViewMode>(
    resolvedInitialScope !== 'personal' && hasOrg && !employeeOnly ? 'matrix' : 'month',
  );
  const [selectedDeptId, setSelectedDeptId] = useState<string>('all');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('all');
  const [employeeSearch, setEmployeeSearch] = useState('');

  const [personalModalOpen, setPersonalModalOpen] = useState(
    () =>
      openNewOnLoad &&
      resolvedInitialScope === 'personal' &&
      initialScopes.ownPersonalCalendars.length === 0,
  );
  const [personalCalName, setPersonalCalName] = useState('');
  const [personalCalCategory, setPersonalCalCategory] = useState<'work' | 'other'>(
    resolvedInitialScope === 'org' ? 'work' : 'other',
  );
  const [personalCalColor, setPersonalCalColor] = useState(
    resolvedInitialScope === 'org' ? '#1E3A8A' : '#059669',
  );
  const [savingPersonalCal, setSavingPersonalCal] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importScope, setImportScope] = useState<'all' | 'org' | 'personal'>(resolvedInitialScope);
  const [anchorDate, setAnchorDate] = useState(defaultAnchor);
  const [selectedDate, setSelectedDate] = useState(defaultAnchor);
  const [visibleCalendarIds, setVisibleCalendarIds] = useState<Set<string>>(
    () => new Set(calendars.filter((c) => c.is_visible).map((c) => c.id)),
  );

  const [modalOpen, setModalOpen] = useState(
    () => openNewOnLoad && initialScopeCalendars.length > 0,
  );
  const [editingEvent, setEditingEvent] = useState<EventRow | null>(null);
  const [modalEmployeeId, setModalEmployeeId] = useState<string | null>(null);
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
  const [calCategory, setCalCategory] = useState<'work' | 'other'>('other');
  const [savingCalendar, setSavingCalendar] = useState(false);
  const [confirmEmptyCal, setConfirmEmptyCal] = useState(false);
  const [emptyingCal, setEmptyingCal] = useState(false);
  const [confirmDeleteCal, setConfirmDeleteCal] = useState(false);
  const [deactivateLinkedEmployee, setDeactivateLinkedEmployee] = useState(true);
  const [deletingCalendar, setDeletingCalendar] = useState(false);
  const [calFeedback, setCalFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [promotingOwnWork, setPromotingOwnWork] = useState(false);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedEventIds, setSelectedEventIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkTargetCalendarId, setBulkTargetCalendarId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  function openCreateCalendarModal(defaultCategory: 'work' | 'other') {
    setPersonalCalName('');
    setPersonalCalCategory(defaultCategory);
    setPersonalCalColor(defaultCategory === 'work' ? '#1E3A8A' : '#059669');
    setPersonalModalOpen(true);
  }

  function openEditCalendarModal(cal: CalendarRow) {
    setEditingCalendar(cal);
    setCalName(cal.name);
    setCalColor(cal.color);
    setCalCategory(cal.category === 'work' ? 'work' : 'other');
    setConfirmEmptyCal(false);
    setConfirmDeleteCal(false);
    setDeactivateLinkedEmployee(true);
    setDeletingCalendar(false);
    setCalFeedback(null);
  }

  async function handleSaveCalendar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const newName = calName.trim();
    if (!editingCalendar || !newName) return;
    const oldName = editingCalendar.name;
    setSavingCalendar(true);
    setCalFeedback(null);
    try {
      const supabase = createClient();
      const updatePayload = editingCalendar.organization_id
        ? { name: newName, color: calColor }
        : { name: newName, color: calColor, category: calCategory };
      const { error } = await supabase
        .from('calendars')
        .update(updatePayload)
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
      } else {
        setCalFeedback({ type: 'error', text: 'No se pudo guardar el calendario.' });
      }
    } finally {
      setSavingCalendar(false);
    }
  }

  async function handleEmptyCalendar(cal: CalendarRow) {
    setEmptyingCal(true);
    setCalFeedback(null);
    try {
      const supabase = createClient();
      let query = supabase.from('events').delete().eq('calendar_id', cal.id);
      if (!cal.organization_id) {
        query = query.eq('user_id', userId);
      }
      const { error } = await query;
      if (error) {
        setCalFeedback({ type: 'error', text: 'No se pudieron borrar los eventos del calendario.' });
        return;
      }
      setConfirmEmptyCal(false);
      setCalFeedback({ type: 'success', text: 'Calendario vaciado correctamente.' });
      router.refresh();
    } catch {
      setCalFeedback({ type: 'error', text: 'Error de conexión al vaciar el calendario.' });
    } finally {
      setEmptyingCal(false);
    }
  }

  async function handleDeleteCalendar(cal: CalendarRow) {
    const parsedId = calendarIdSchema.safeParse(cal.id);
    if (!parsedId.success) {
      setCalFeedback({
        type: 'error',
        text: parsedId.error.issues[0]?.message ?? 'Calendario no válido.',
      });
      return;
    }

    setDeletingCalendar(true);
    setCalFeedback(null);
    const linkedEmp = employees.find(
      (e) => e.legacy_calendar_id === cal.id && e.user_id === null && e.is_active,
    );
    try {
      const supabase = createClient();
      let query = supabase.from('calendars').delete().eq('id', parsedId.data);
      if (!cal.organization_id) {
        query = query.eq('user_id', userId);
      }
      const { data, error } = await query.select('id');

      if (!error && data && data.length > 0) {
        if (linkedEmp && deactivateLinkedEmployee) {
          await updateEmployee(supabase, linkedEmp.id, { isActive: false });
        }
        await recordAuditEvent(supabase, {
          organizationId: cal.organization_id ?? null,
          actorId: userId,
          action: 'calendar_deleted',
          entityType: 'calendar',
          entityId: parsedId.data,
          metadata: { name: cal.name },
        });
        setConfirmDeleteCal(false);
        setEditingCalendar(null);
        router.refresh();
        return;
      }

      const isCoworkerGroup = Boolean(
        cal.organization_id &&
          organizations.some(
            (org) => org.id === cal.organization_id && org.mode === 'coworker_group',
          ),
      );

      if (!error && (!data || data.length === 0) && isCoworkerGroup) {
        const { error: evError } = await supabase
          .from('events')
          .delete()
          .eq('calendar_id', parsedId.data);
        if (evError) {
          setCalFeedback({
            type: 'error',
            text: 'No se pudieron eliminar los eventos del calendario.',
          });
          return;
        }

        const { data: softData, error: softError } = await supabase
          .from('calendars')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', parsedId.data)
          .select('id');

        if (!softError && softData && softData.length > 0) {
          if (linkedEmp && deactivateLinkedEmployee) {
            await updateEmployee(supabase, linkedEmp.id, { isActive: false });
          }
          await recordAuditEvent(supabase, {
            organizationId: cal.organization_id ?? null,
            actorId: userId,
            action: 'calendar_deleted',
            entityType: 'calendar',
            entityId: parsedId.data,
            metadata: { name: cal.name, fallback: 'soft_delete' },
          });
          setConfirmDeleteCal(false);
          setEditingCalendar(null);
          router.refresh();
          return;
        }
      }

      setCalFeedback({
        type: 'error',
        text: 'No se pudo eliminar el calendario. Comprueba tus permisos o inténtalo de nuevo.',
      });
    } catch {
      setCalFeedback({ type: 'error', text: 'Error de conexión al eliminar el calendario.' });
    } finally {
      setDeletingCalendar(false);
    }
  }

  const calendarMap = useMemo(() => {
    const map = new Map<string, CalendarRow>();
    for (const cal of calendars) {
      map.set(cal.id, cal);
    }
    return map;
  }, [calendars]);

  const {
    ownWorkCalendars,
    ownPersonalCalendars,
    orgCalendars,
    workCalendars,
    personalCalendars,
  } = useMemo(
    () => classifyCalendarScopes(calendars, userId, activeOrgId),
    [calendars, userId, activeOrgId],
  );
  const ownWorkCalIds = useMemo(
    () => new Set(ownWorkCalendars.map((c) => c.id)),
    [ownWorkCalendars],
  );
  const ownPersonalCalIds = useMemo(
    () => new Set(ownPersonalCalendars.map((c) => c.id)),
    [ownPersonalCalendars],
  );
  const selectableModalCalendars = useMemo(() => {
    if (scope === 'personal') return ownPersonalCalendars;
    if (scope === 'org') return canManage ? workCalendars : ownWorkCalendars;
    return canManage
      ? [...workCalendars, ...ownPersonalCalendars]
      : [...ownWorkCalendars, ...ownPersonalCalendars];
  }, [scope, canManage, workCalendars, ownWorkCalendars, ownPersonalCalendars]);
  const bulkMoveTargetCalendars = useMemo(
    () => (canManage ? [...workCalendars, ...ownPersonalCalendars] : [...ownWorkCalendars, ...ownPersonalCalendars]),
    [canManage, workCalendars, ownWorkCalendars, ownPersonalCalendars],
  );
  const editingCalendarEventCount = useMemo(
    () =>
      editingCalendar
        ? events.filter((ev) => ev.calendar_id === editingCalendar.id).length
        : 0,
    [editingCalendar, events],
  );
  const editingCalendarLinkedEmployee = useMemo(
    () =>
      editingCalendar
        ? (employees.find(
            (e) =>
              e.legacy_calendar_id === editingCalendar.id &&
              e.user_id === null &&
              e.is_active,
          ) ?? null)
        : null,
    [editingCalendar, employees],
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
      return events.filter(
        (ev) =>
          !ev.organization_id &&
          ownPersonalCalIds.has(ev.calendar_id) &&
          visibleCalendarIds.has(ev.calendar_id),
      );
    }
    const allowedEmpIds = new Set(scopedEmployeesForMatrix.map((e) => e.id));
    return events.filter((ev) => {
      if (!ev.organization_id) {
        if (scope === 'org') {
          return ownWorkCalIds.has(ev.calendar_id) && visibleCalendarIds.has(ev.calendar_id);
        }
        return (
          (ownWorkCalIds.has(ev.calendar_id) || ownPersonalCalIds.has(ev.calendar_id)) &&
          visibleCalendarIds.has(ev.calendar_id)
        );
      }
      if (!activeOrgId || ev.organization_id !== activeOrgId) return false;
      if (selectedDeptId === 'all' && selectedEmployeeId === 'all' && !employeeSearch.trim()) {
        return true;
      }
      const resolvedEmpId = resolveEventEmployeeId({
        event: ev,
        employees,
        calendars: orgCalendars,
      });
      return Boolean(resolvedEmpId && allowedEmpIds.has(resolvedEmpId));
    });
  }, [
    events,
    scope,
    visibleCalendarIds,
    activeOrgId,
    ownWorkCalIds,
    ownPersonalCalIds,
    scopedEmployeesForMatrix,
    employees,
    orgCalendars,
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
    setModalEmployeeId(null);
    const defaultCalId =
      scope === 'personal'
        ? (ownPersonalCalendars[0]?.id ?? '')
        : scope === 'org'
          ? canManage
            ? (orgCalendars[0]?.id ?? ownWorkCalendars[0]?.id ?? '')
            : (ownWorkCalendars[0]?.id ?? '')
          : canManage
            ? (orgCalendars[0]?.id ?? ownWorkCalendars[0]?.id ?? ownPersonalCalendars[0]?.id ?? '')
            : (ownWorkCalendars[0]?.id ?? ownPersonalCalendars[0]?.id ?? '');
    setCalendarId(defaultCalId);
    setTitle('');
    setNotes('');
    setStartInput(`${defaultDate}T09:00`);
    setEndInput(`${defaultDate}T10:00`);
    setFormError(null);
    setModalOpen(true);
  }

  function toggleEventSelection(id: string) {
    setConfirmBulkDelete(false);
    setSelectedEventIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleBulkDelete() {
    const ids = Array.from(selectedEventIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    setBulkFeedback(null);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('events').delete().in('id', ids);
      if (error) {
        setBulkFeedback({ type: 'error', text: 'No se pudieron borrar los eventos seleccionados.' });
        return;
      }
      setSelectedEventIds(new Set());
      setConfirmBulkDelete(false);
      setSelectionMode(false);
      setBulkFeedback({
        type: 'success',
        text: `${ids.length} ${ids.length === 1 ? 'evento borrado' : 'eventos borrados'}.`,
      });
      router.refresh();
    } catch {
      setBulkFeedback({ type: 'error', text: 'Error de conexión al borrar en lote.' });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkMove() {
    const ids = Array.from(selectedEventIds);
    const targetCal = calendars.find((c) => c.id === bulkTargetCalendarId);
    if (ids.length === 0 || !targetCal) return;
    setBulkBusy(true);
    setBulkFeedback(null);
    try {
      const supabase = createClient();
      const payload = buildBulkMovePayload(targetCal);
      const { error } = await supabase.from('events').update(payload).in('id', ids);
      if (error) {
        setBulkFeedback({ type: 'error', text: 'No se pudieron mover los eventos seleccionados.' });
        return;
      }
      setSelectedEventIds(new Set());
      setConfirmBulkDelete(false);
      setSelectionMode(false);
      setBulkFeedback({
        type: 'success',
        text: `${ids.length} ${ids.length === 1 ? 'evento movido' : 'eventos movidos'} a ${targetCal.name}.`,
      });
      router.refresh();
    } catch {
      setBulkFeedback({ type: 'error', text: 'Error de conexión al mover en lote.' });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handlePromoteOwnWorkToOrg() {
    if (!canManage || !activeOrgId || ownWorkCalendars.length === 0) return;
    setPromotingOwnWork(true);
    setBulkFeedback(null);
    try {
      const supabase = createClient();
      const activeEmployees = employees.filter((e) => e.is_active);
      const existingOrgCals = [...orgCalendars];
      let movedEvents = 0;

      for (const ownCal of ownWorkCalendars) {
        const ownKey = normalizeRosterKey(ownCal.name);
        const matchingEmployees = ownKey
          ? activeEmployees.filter((e) => normalizeRosterKey(e.full_name) === ownKey)
          : [];
        const uniqueEmployee = matchingEmployees.length === 1 ? matchingEmployees[0] : null;

        let targetOrgCal = existingOrgCals.find(
          (c) => normalizeRosterKey(c.name) === ownKey,
        );
        if (!targetOrgCal) {
          const { data: createdCal, error: createCalError } = await supabase
            .from('calendars')
            .insert({
              user_id: userId,
              organization_id: activeOrgId,
              name: ownCal.name,
              category: 'work',
              color: ownCal.color,
              is_visible: true,
            })
            .select('*')
            .single();
          if (createCalError || !createdCal) {
            setBulkFeedback({
              type: 'error',
              text: `No se pudo crear el calendario de equipo para «${ownCal.name}».`,
            });
            return;
          }
          targetOrgCal = createdCal;
          existingOrgCals.push(createdCal);
        }

        const calEvents = events.filter((ev) => ev.calendar_id === ownCal.id);
        if (calEvents.length === 0) continue;

        if (!targetOrgCal) continue;
        const basePayload = buildBulkMovePayload(targetOrgCal);
        const updatePayload = uniqueEmployee
          ? {
              ...basePayload,
              employee_id: uniqueEmployee.id,
              department_id: uniqueEmployee.department_id ?? null,
            }
          : basePayload;

        const { error: moveError } = await supabase
          .from('events')
          .update(updatePayload)
          .in(
            'id',
            calEvents.map((ev) => ev.id),
          );
        if (moveError) {
          setBulkFeedback({
            type: 'error',
            text: `No se pudieron mover los eventos de «${ownCal.name}».`,
          });
          return;
        }
        movedEvents += calEvents.length;
      }

      setBulkFeedback({
        type: 'success',
        text:
          movedEvents > 0
            ? `${movedEvents} ${movedEvents === 1 ? 'turno pasado' : 'turnos pasados'} al cuadrante de equipo.`
            : 'No había turnos pendientes por pasar al cuadrante de equipo.',
      });
      router.refresh();
    } catch {
      setBulkFeedback({
        type: 'error',
        text: 'Error de conexión al pasar los calendarios al cuadrante de equipo.',
      });
    } finally {
      setPromotingOwnWork(false);
    }
  }

  function openEditEventModal(event: EventRow) {
    setEditingEvent(event);
    setModalEmployeeId(event.employee_id ?? null);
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

      const parsed = eventFormSchema.safeParse({
        calendar_id: targetCalendarId,
        employee_id: finalEmployeeId,
        department_id: resolvedDepartmentId,
        title,
        notes: notes || undefined,
        start_time: localInputToIso(startInput),
        end_time: localInputToIso(normalizedEndInput),
      });

      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del evento.');
        setSaving(false);
        return;
      }

      const payload = isOwnTarget || !selectedCal?.organization_id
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
          <div className="flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
            <button
              type="button"
              onClick={() => {
                setScope('all');
                setSelectionMode(false);
                setSelectedEventIds(new Set());
                setConfirmBulkDelete(false);
                setViewMode(hasOrg && !employeeOnly ? 'matrix' : 'month');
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
                setSelectionMode(false);
                setSelectedEventIds(new Set());
                setConfirmBulkDelete(false);
                setViewMode(hasOrg && !employeeOnly ? 'matrix' : 'month');
              }}
              className={`min-h-9 rounded-md px-3 text-xs font-semibold transition ${
                scope === 'org' ? 'bg-blue-50 text-[#1E3A8A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              Solo Trabajo
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('personal');
                setSelectionMode(false);
                setSelectedEventIds(new Set());
                setConfirmBulkDelete(false);
                if (viewMode === 'matrix') setViewMode('month');
              }}
              className={`min-h-9 rounded-md px-3 text-xs font-semibold transition ${
                scope === 'personal' ? 'bg-emerald-50 text-emerald-700 shadow-xs' : 'text-[#64748B]'
              }`}
            >
              Personal
            </button>
          </div>

          {scope === 'org' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportScope('org');
                  setImportOpen(true);
                }}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <Upload className="h-4 w-4 text-[#1E3A8A]" />
                Importar
              </button>
              <button
                type="button"
                onClick={() => openCreateCalendarModal('work')}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <Plus className="h-4 w-4 text-[#1E3A8A]" />
                Nuevo calendario
              </button>
              <button
                type="button"
                onClick={() => openNewEventModal()}
                disabled={(canManage ? workCalendars : ownWorkCalendars).length === 0}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                Nuevo turno
              </button>
            </>
          ) : scope === 'personal' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportScope('personal');
                  setImportOpen(true);
                }}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <Upload className="h-4 w-4 text-emerald-700" />
                Importar
              </button>
              <button
                type="button"
                onClick={() => openCreateCalendarModal('other')}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <Plus className="h-4 w-4 text-emerald-700" />
                Calendario personal
              </button>
              <button
                type="button"
                onClick={() => openNewEventModal()}
                disabled={ownPersonalCalendars.length === 0}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                Nuevo evento
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportScope('all');
                  setImportOpen(true);
                }}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <Upload className="h-4 w-4 text-[#64748B]" />
                Importar
              </button>
              <button
                type="button"
                onClick={() => openNewEventModal()}
                disabled={selectableModalCalendars.length === 0}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                Nuevo turno
              </button>
            </>
          )}
        </div>
      </div>

      {/* Barra de vistas y navegación de rango */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white p-2 shadow-xs">
        <div className="flex flex-wrap rounded-lg bg-[#F8FAFC] p-1">
          {scope !== 'personal' && hasOrg && !employeeOnly ? (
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
        <div className="space-y-2.5">
          {!hasOrg ? (
            <p className="text-xs font-medium text-[#64748B]">
              {scope === 'org'
                ? 'Mostrando únicamente tus calendarios y turnos de trabajo.'
                : 'Vista unificada de tus eventos de trabajo y personales.'}
            </p>
          ) : employeeOnly ? (
            <p className="text-xs font-medium text-[#64748B]">
              Mostrando únicamente tus turnos asignados y calendarios propios.
            </p>
          ) : (
            <div
              className={`grid grid-cols-1 gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xs ${
                departments.length > 1 ? 'sm:grid-cols-2' : ''
              }`}
            >
              {departments.length > 1 ? (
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
                    <option value="none">Cocina</option>
                  </select>
                </div>
              ) : null}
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
          )}

          {scope === 'org' && ownWorkCalendars.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {ownWorkCalendars.map((cal) => {
                const active = visibleCalendarIds.has(cal.id);
                return (
                  <div key={cal.id} className="inline-flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => toggleCalendar(cal.id)}
                      aria-pressed={active}
                      className={`inline-flex min-h-10 select-none items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-all duration-150 active:scale-[0.98] ${
                        active
                          ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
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
                      onClick={() => openEditCalendarModal(cal)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
              {canManage && activeOrgId ? (
                <button
                  type="button"
                  disabled={promotingOwnWork}
                  onClick={handlePromoteOwnWorkToOrg}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#1E3A8A]/30 bg-blue-50 px-3.5 text-xs font-semibold text-[#1E3A8A] transition hover:bg-blue-100 disabled:opacity-50"
                >
                  {promotingOwnWork ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Pasar al cuadrante de equipo
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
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
                      onClick={() => openEditCalendarModal(cal)}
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
          calendars={[...orgCalendars, ...ownWorkCalendars]}
          ownWorkCalendarIds={ownWorkCalIds}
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
            const matchedOrgCal =
              (employee.legacy_calendar_id
                ? orgCalendars.find((c) => c.id === employee.legacy_calendar_id)
                : undefined) ??
              orgCalendars.find(
                (c) => normalizeRosterKey(c.name) === normalizeRosterKey(employee.full_name),
              );
            if (matchedOrgCal) {
              setCalendarId(matchedOrgCal.id);
            } else if (activeOrgId) {
              setCalendarId(orgCalendars[0]?.id ?? '');
            }
            setModalEmployeeId(employee.id);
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
      {bulkFeedback ? (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            bulkFeedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span>{bulkFeedback.text}</span>
          <button
            type="button"
            onClick={() => setBulkFeedback(null)}
            aria-label="Cerrar aviso"
            className="rounded p-0.5 hover:bg-black/5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {selectionMode ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1E3A8A]/25 bg-blue-50/70 p-3 shadow-xs">
          <button
            type="button"
            onClick={() => {
              setSelectedEventIds(new Set(displayedEvents.map(({ event }) => event.id)));
              setConfirmBulkDelete(false);
            }}
            className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            Todos visibles
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedEventIds(new Set());
              setConfirmBulkDelete(false);
            }}
            className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC]"
          >
            Ninguno
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-xs">
            <select
              aria-label="Mover eventos seleccionados a"
              value={bulkTargetCalendarId}
              onChange={(e) => setBulkTargetCalendarId(e.target.value)}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs text-[#0F172A]"
            >
              <option value="">Mover a...</option>
              {bulkMoveTargetCalendars.map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {cal.name} ({cal.organization_id || cal.category === 'work' ? 'Trabajo' : 'Personal'})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={bulkBusy || selectedEventIds.size === 0 || !bulkTargetCalendarId}
              onClick={handleBulkMove}
              className="min-h-10 shrink-0 rounded-lg bg-[#1E3A8A] px-3 text-xs font-semibold text-white hover:bg-[#0F172A] disabled:opacity-50"
            >
              Mover
            </button>
          </div>
          {!confirmBulkDelete ? (
            <button
              type="button"
              disabled={bulkBusy || selectedEventIds.size === 0}
              onClick={() => setConfirmBulkDelete(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Borrar ({selectedEventIds.size})
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkDelete}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {bulkBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Confirmar borrado
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmBulkDelete(false)}
                className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#64748B]"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      ) : null}

      {viewMode === 'week' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
              Semana del {formatShortDateEs(weekDates[0])}
            </h2>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-[#64748B]">
                {displayedEvents.length} {displayedEvents.length === 1 ? 'evento' : 'eventos'}
              </span>
              {displayedEvents.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode((prev) => !prev);
                    setSelectedEventIds(new Set());
                    setConfirmBulkDelete(false);
                  }}
                  className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    selectionMode
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {selectionMode ? 'Listo' : 'Seleccionar'}
                </button>
              ) : null}
            </div>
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
                    <p className="text-xs text-slate-400">Sin eventos</p>
                  ) : (
                    <ul className="space-y-2">
                      {dayEvents.map((event) => {
                        const cal = calendarMap.get(event.calendar_id);
                        const isWorkEvent = Boolean(event.organization_id || cal?.category === 'work');
                        const color = cal?.color ?? (isWorkEvent ? '#1E3A8A' : '#059669');
                        const startLabel = formatTimeInZone(event.start_time, timeZone);
                        const endLabel = formatTimeInZone(event.end_time, timeZone);
                        const checked = selectedEventIds.has(event.id);

                        return (
                          <li key={event.id} className="flex items-stretch gap-2">
                            {selectionMode ? (
                              <label className="flex min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E2E8F0] bg-white">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleEventSelection(event.id)}
                                  aria-label={`Seleccionar ${event.title}`}
                                  className="h-5 w-5 rounded border-slate-300 text-[#0F172A]"
                                />
                              </label>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                selectionMode
                                  ? toggleEventSelection(event.id)
                                  : openEditEventModal(event)
                              }
                              className={`flex w-full items-stretch overflow-hidden rounded-xl border bg-[#F8FAFC] text-left transition hover:border-slate-300 active:scale-[0.99] ${
                                checked ? 'border-[#1E3A8A] ring-1 ring-[#1E3A8A]/25' : 'border-[#E2E8F0]'
                              }`}
                            >
                              <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                              <div className="min-w-0 flex-1 px-3 py-2.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-sm font-semibold text-[#0F172A]">
                                    {event.title}
                                  </p>
                                  {scope === 'all' ? (
                                    <span
                                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                        isWorkEvent
                                          ? 'bg-blue-50 text-[#1E3A8A]'
                                          : 'bg-emerald-50 text-emerald-700'
                                      }`}
                                    >
                                      {isWorkEvent ? 'Trabajo' : 'Personal'}
                                    </span>
                                  ) : null}
                                </div>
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
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
              {viewMode === 'day'
                ? formatFullDateHeading(selectedDate)
                : `Eventos del ${formatShortDateEs(selectedDate)}`}
            </h2>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-[#64748B]">
                {displayedEvents.length} {displayedEvents.length === 1 ? 'evento' : 'eventos'}
              </span>
              {displayedEvents.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode((prev) => !prev);
                    setSelectedEventIds(new Set());
                    setConfirmBulkDelete(false);
                  }}
                  className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    selectionMode
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {selectionMode ? 'Listo' : 'Seleccionar'}
                </button>
              ) : null}
            </div>
          </div>

          {displayedEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] bg-white px-4 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-medium text-[#0F172A]">No hay eventos visibles</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Pulsa &ldquo;Importar&rdquo; o crea un nuevo evento arriba.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {displayedEvents.map(({ event }) => {
                const cal = calendarMap.get(event.calendar_id);
                const isWorkEvent = Boolean(event.organization_id || cal?.category === 'work');
                const color = cal?.color ?? (isWorkEvent ? '#1E3A8A' : '#059669');
                const startLabel = formatTimeInZone(event.start_time, timeZone);
                const endLabel = formatTimeInZone(event.end_time, timeZone);
                const checked = selectedEventIds.has(event.id);

                return (
                  <li key={event.id} className="flex items-stretch gap-2">
                    {selectionMode ? (
                      <label className="flex min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E2E8F0] bg-white">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleEventSelection(event.id)}
                          aria-label={`Seleccionar ${event.title}`}
                          className="h-5 w-5 rounded border-slate-300 text-[#0F172A]"
                        />
                      </label>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        selectionMode
                          ? toggleEventSelection(event.id)
                          : openEditEventModal(event)
                      }
                      className={`flex w-full items-stretch overflow-hidden rounded-xl border bg-white text-left shadow-xs transition hover:border-slate-300 active:scale-[0.99] ${
                        checked ? 'border-[#1E3A8A] ring-1 ring-[#1E3A8A]/25' : 'border-[#E2E8F0]'
                      }`}
                    >
                      <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                      <div className="flex flex-1 items-center justify-between gap-3 px-4 py-3.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-[#0F172A]">
                              {event.title}
                            </p>
                            {scope === 'all' ? (
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  isWorkEvent
                                    ? 'bg-blue-50 text-[#1E3A8A]'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {isWorkEvent ? 'Trabajo' : 'Personal'}
                              </span>
                            ) : null}
                          </div>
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
                  onChange={(e) => {
                    setCalendarId(e.target.value);
                    setModalEmployeeId(null);
                  }}
                  required={!(activeOrgId && modalEmployeeId && orgCalendars.length === 0)}
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
                >
                  {activeOrgId && modalEmployeeId && orgCalendars.length === 0 ? (
                    <option value="">
                      Se creará calendario de equipo para{' '}
                      {employees.find((emp) => emp.id === modalEmployeeId)?.full_name ?? 'el empleado'}
                    </option>
                  ) : null}
                  {selectableModalCalendars.map((cal) => (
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
              {!editingCalendar.organization_id ? (
                <div>
                  <label htmlFor="edit-cal-category" className="mb-1 block text-xs font-semibold text-[#64748B]">
                    Apartado / Tipo
                  </label>
                  <select
                    id="edit-cal-category"
                    value={calCategory}
                    onChange={(e) => setCalCategory(e.target.value as 'work' | 'other')}
                    className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                  >
                    <option value="work">Trabajo</option>
                    <option value="other">Personal</option>
                  </select>
                </div>
              ) : null}
              {calFeedback ? (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    calFeedback.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {calFeedback.text}
                </div>
              ) : null}
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                {!confirmEmptyCal ? (
                  <button
                    type="button"
                    disabled={emptyingCal || savingCalendar || deletingCalendar || editingCalendarEventCount === 0}
                    onClick={() => {
                      setConfirmDeleteCal(false);
                      setConfirmEmptyCal(true);
                    }}
                    className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Vaciar eventos ({editingCalendarEventCount})
                  </button>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-amber-950">
                      ¿Borrar los {editingCalendarEventCount} eventos de este calendario?
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={emptyingCal}
                        onClick={() => handleEmptyCalendar(editingCalendar)}
                        className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {emptyingCal ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Confirmar vaciado
                      </button>
                      <button
                        type="button"
                        disabled={emptyingCal}
                        onClick={() => setConfirmEmptyCal(false)}
                        className="min-h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#64748B]"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {confirmDeleteCal ? (
                <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                  <p className="text-xs font-medium text-rose-950">
                    ¿Eliminar definitivamente «{editingCalendar.name}» y sus{' '}
                    {editingCalendarEventCount} eventos?
                  </p>
                  {editingCalendarLinkedEmployee ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-rose-950 select-none">
                      <input
                        type="checkbox"
                        checked={deactivateLinkedEmployee}
                        onChange={(e) => setDeactivateLinkedEmployee(e.target.checked)}
                        className="h-4 w-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
                      />
                      <span>
                        Dar de baja también la ficha de {editingCalendarLinkedEmployee.full_name} en el cuadrante
                      </span>
                    </label>
                  ) : null}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deletingCalendar}
                      onClick={() => handleDeleteCalendar(editingCalendar)}
                      className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      {deletingCalendar ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      Confirmar eliminación
                    </button>
                    <button
                      type="button"
                      disabled={deletingCalendar}
                      onClick={() => setConfirmDeleteCal(false)}
                      className="min-h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#64748B]"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : null}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingCalendar || emptyingCal || deletingCalendar || confirmDeleteCal}
                  onClick={() => {
                    setConfirmEmptyCal(false);
                    setConfirmDeleteCal(true);
                  }}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Eliminar
                </button>
                <button
                  type="submit"
                  disabled={savingCalendar || emptyingCal || deletingCalendar || !calName.trim()}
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

      {/* Modal para crear calendario personal */}
      {personalModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F172A]">
                {personalCalCategory === 'work' ? 'Nuevo calendario de trabajo' : 'Nuevo calendario personal'}
              </h2>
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
                  category: personalCalCategory,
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
                <label htmlFor="personal-cal-category" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  Tipo
                </label>
                <select
                  id="personal-cal-category"
                  value={personalCalCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as 'work' | 'other';
                    setPersonalCalCategory(nextCat);
                    setPersonalCalColor(nextCat === 'work' ? '#1E3A8A' : '#059669');
                  }}
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                >
                  <option value="work">Trabajo</option>
                  <option value="other">Personal</option>
                </select>
              </div>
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
        defaultScope={importScope}
        rosterName={rosterName}
        managedOrganizations={organizations.filter(
          (o) =>
            o.mode === 'coworker_group' || o.role === 'owner' || o.role === 'manager',
        )}
      />
    </section>
  );
}
