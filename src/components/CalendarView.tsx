'use client';

import { useEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react';
import { UndoToast } from '@/components/ui/UndoToast';
import { detectHorizontalSwipe } from '@/lib/touchGestures';
import {
  findWorkedShiftsOnHolidays,
  getSpainHolidaysForYear,
  readStoredHolidayRegion,
} from '@/lib/holidays/spainHolidays';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Upload,
} from 'lucide-react';
import {
  cancelShiftSwapRequest,
  createShiftSwapRequest,
  getShiftSwapStatusLabel,
  hasActiveSwapForEvent,
  resolveSwapTargetCandidates,
  respondShiftSwapRequest,
  evaluateSwapAcceptRestImpact,
  type ShiftSwapRequestRow,
  type SwapRestImpactResult,
} from '@/lib/services/shiftSwapService';
import { ShiftSwapRestConfirmModal } from '@/components/calendar/ShiftSwapRestConfirmModal';
import { CalendarDuplicateWeekModal } from '@/components/calendar/CalendarDuplicateWeekModal';
import { CalendarShiftTemplatesBar } from '@/components/calendar/CalendarShiftTemplatesBar';
import { createClient } from '@/lib/supabase/client';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { WeeklyScheduleMatrix } from '@/components/WeeklyScheduleMatrix';
import { CalendarEventModal } from '@/components/calendar/CalendarEventModal';
import { CalendarMonthGrid } from '@/components/calendar/CalendarMonthGrid';
import { CalendarAgendaViews } from '@/components/calendar/CalendarAgendaViews';
import { CalendarManageModals } from '@/components/calendar/CalendarManageModals';
import { useCalendarDataSync } from '@/components/calendar/useCalendarDataSync';
import { CalendarToolbarAndFilters } from '@/components/calendar/CalendarToolbarAndFilters';
import type { Database } from '@/types/database';
import type {
  DepartmentRow,
  EmployeeRow,
  OrganizationWithRole,
} from '@/lib/services/organizationService';
import {
  formatMonthYearEs,
  getLocalDateParts,
} from '@/lib/time';
import { normalizeRosterKey } from '@/lib/rosterMatching';
import {
  buildBulkMovePayload,
  buildDuplicatePreviousWeekPlan,
  buildUnmatchedLinkPlan,
  classifyCalendarScopes,
} from '@/lib/services/scheduleService';
import { buildWeekShareText } from '@/lib/export/weekShareText';
import {
  buildShiftPayloadsFromTemplate,
  createUserShiftTemplate,
  DEFAULT_SHIFT_TEMPLATE_PRESETS,
  deleteUserShiftTemplate,
  type ShiftTemplateItem,
} from '@/lib/services/shiftTemplateService';
import { MAX_PAINT_MONTH_DAYS } from '@/lib/validation/shiftTemplates';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Omit<Database['public']['Tables']['events']['Row'], 'created_at' | 'external_shift_id'> & {
  created_at?: string;
  external_shift_id?: string | null;
};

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
  initialShiftTemplates?: ShiftTemplateItem[];
  shiftTemplatesSchemaPending?: boolean;
  swapTargetEmployees?: EmployeeRow[];
  initialShiftSwaps?: ShiftSwapRequestRow[];
  shiftSwapsSchemaPending?: boolean;
  editorNameByUserId?: Record<string, string>;
  contractHoursByUserId?: Record<string, number>;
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
  initialShiftTemplates = [],
  shiftTemplatesSchemaPending = false,
  swapTargetEmployees,
  initialShiftSwaps = [],
  shiftSwapsSchemaPending = false,
  editorNameByUserId,
  contractHoursByUserId,
}: CalendarViewProps) {
  const router = useRouter();
  const [shiftSwaps, setShiftSwaps] = useState<ShiftSwapRequestRow[]>(initialShiftSwaps);
  const [undoDeletedEvent, setUndoDeletedEvent] = useState<EventRow | null>(null);
  const [undoEventBusy, setUndoEventBusy] = useState(false);
  const undoEventTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndoEvent = () => {
    if (undoEventTimerRef.current) {
      clearTimeout(undoEventTimerRef.current);
      undoEventTimerRef.current = null;
    }
    setUndoDeletedEvent(null);
  };

  useEffect(() => {
    return () => {
      if (undoEventTimerRef.current) clearTimeout(undoEventTimerRef.current);
    };
  }, []);

  const handleEventDeleted = (deletedEvent: EventRow) => {
    clearUndoEvent();
    setUndoDeletedEvent(deletedEvent);
    undoEventTimerRef.current = setTimeout(() => {
      setUndoDeletedEvent(null);
      undoEventTimerRef.current = null;
    }, 5000);
  };

  const handleUndoDeleteEvent = async () => {
    if (!undoDeletedEvent || undoEventBusy) return;
    setUndoEventBusy(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('events').insert({
        user_id: undoDeletedEvent.user_id,
        calendar_id: undoDeletedEvent.calendar_id,
        organization_id: undoDeletedEvent.organization_id ?? null,
        employee_id: undoDeletedEvent.employee_id ?? null,
        department_id: undoDeletedEvent.department_id ?? null,
        shift_type: undoDeletedEvent.shift_type ?? 'regular',
        split_group_id: undoDeletedEvent.split_group_id ?? null,
        title: undoDeletedEvent.title,
        notes: undoDeletedEvent.notes ?? null,
        start_time: undoDeletedEvent.start_time,
        end_time: undoDeletedEvent.end_time,
        break_minutes: undoDeletedEvent.break_minutes ?? 0,
      });
      if (!error) {
        clearUndoEvent();
        router.refresh();
      }
    } finally {
      setUndoEventBusy(false);
    }
  };
  const [swapModal, setSwapModal] = useState<{
    eventId: string;
    dateStr: string;
    label: string;
  } | null>(null);
  const [swapTargetUserId, setSwapTargetUserId] = useState<string>('');
  const [swapTargetEventId, setSwapTargetEventId] = useState<string>('');
  const [swapNote, setSwapNote] = useState<string>('');
  const [swapBusy, setSwapBusy] = useState(false);
  const [pendingRestSwapConfirm, setPendingRestSwapConfirm] = useState<{
    swapId: string;
    impact: SwapRestImpactResult;
  } | null>(null);
  const [swapFeedback, setSwapFeedback] = useState<string | null>(null);

  const swapCandidates = useMemo(
    () =>
      resolveSwapTargetCandidates({
        employees: swapTargetEmployees ?? employees,
        currentUserId: userId,
      }),
    [swapTargetEmployees, employees, userId],
  );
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
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);

  const [createCalOpen, setCreateCalOpen] = useState(
    () =>
      openNewOnLoad &&
      resolvedInitialScope === 'personal' &&
      initialScopes.ownPersonalCalendars.length === 0,
  );
  const [createCalCategory, setCreateCalCategory] = useState<'work' | 'other'>(
    resolvedInitialScope === 'org' ? 'work' : 'other',
  );

  const [importOpen, setImportOpen] = useState(false);
  const [importScope, setImportScope] = useState<'all' | 'org' | 'personal'>(resolvedInitialScope);
  const [anchorDate, setAnchorDate] = useState(defaultAnchor);
  const [selectedDate, setSelectedDate] = useState(defaultAnchor);
  const [visibleCalendarIds, setVisibleCalendarIds] = useState<Set<string>>(
    () => new Set(calendars.filter((c) => c.is_visible).map((c) => c.id)),
  );

  const draftSeqRef = useRef(0);
  const [eventModal, setEventModal] = useState<{
    open: boolean;
    editingEvent: EventRow | null;
    defaultDate: string;
    initialCalendarId: string;
    initialEmployeeId: string | null;
    initialTitle: string;
    draftKey: string;
  }>(() => ({
    open: openNewOnLoad && initialScopeCalendars.length > 0,
    editingEvent: null,
    defaultDate: todayStr,
    initialCalendarId: initialScopeCalendars[0]?.id ?? '',
    initialEmployeeId: null,
    initialTitle: '',
    draftKey: 'initial',
  }));

  const [editingCalendar, setEditingCalendar] = useState<CalendarRow | null>(null);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedEventIds, setSelectedEventIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkTargetCalendarId, setBulkTargetCalendarId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [shareFeedback, setShareFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [duplicatingWeek, setDuplicatingWeek] = useState(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);

  const [shiftTemplates, setShiftTemplates] = useState<ShiftTemplateItem[]>(initialShiftTemplates);
  const [templatesSchemaPending, setTemplatesSchemaPending] = useState(shiftTemplatesSchemaPending);
  const [paintMode, setPaintMode] = useState(false);
  const [paintedDates, setPaintedDates] = useState<Set<string>>(() => new Set());
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    initialShiftTemplates[0]?.id ?? DEFAULT_SHIFT_TEMPLATE_PRESETS[0].id,
  );
  const [paintCalendarId, setPaintCalendarId] = useState<string>('');
  const [paintBusy, setPaintBusy] = useState(false);
  const [paintFeedback, setPaintFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [newTplOpen, setNewTplOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplStart, setNewTplStart] = useState('08:00');
  const [newTplEnd, setNewTplEnd] = useState('16:00');
  const [newTplBreakMinutes, setNewTplBreakMinutes] = useState('0');
  const [newTplColor, setNewTplColor] = useState('#1E3A8A');
  const [tplBusy, setTplBusy] = useState(false);

  function openCreateCalendarModal(defaultCategory: 'work' | 'other') {
    setCreateCalCategory(defaultCategory);
    setCreateCalOpen(true);
  }

  function openEditCalendarModal(cal: CalendarRow) {
    setEditingCalendar(cal);
  }

  const {
    calendarMap,
    ownWorkCalendars,
    ownPersonalCalendars,
    orgCalendars,
    workCalendars,
    ownWorkCalIds,
    ownPersonalCalIds,
    isCoworkerGroup,
    visibleScopeWorkCalendars,
    selectableModalCalendars,
    bulkMoveTargetCalendars,
    filteredOrgEmployees,
    scopedEmployeesForMatrix,
    filteredEvents,
    eventsByDate,
    weekDates,
    ownWeekWorkEvents,
  } = useCalendarDataSync({
    calendars,
    events,
    employees,
    organizations,
    userId,
    rosterName,
    activeOrgId,
    scope,
    canManage,
    visibleCalendarIds,
    selectedDeptId,
    selectedEmployeeId,
    employeeSearch,
    anchorDate,
    timeZone,
  });

  const editablePaintCalendars = useMemo(() => {
    const base =
      scope === 'personal'
        ? ownPersonalCalendars
        : scope === 'org'
          ? canManage || isCoworkerGroup
            ? workCalendars
            : ownWorkCalendars
          : canManage || isCoworkerGroup
            ? [...workCalendars, ...ownPersonalCalendars]
            : [...ownWorkCalendars, ...ownPersonalCalendars];
    if (employeeOnly && !canManage && !isCoworkerGroup) {
      return base.filter((cal) => !cal.organization_id && cal.user_id === userId);
    }
    return base;
  }, [
    scope,
    ownPersonalCalendars,
    canManage,
    isCoworkerGroup,
    workCalendars,
    ownWorkCalendars,
    employeeOnly,
    userId,
  ]);

  const availableTemplates = useMemo(
    () => [...shiftTemplates, ...DEFAULT_SHIFT_TEMPLATE_PRESETS],
    [shiftTemplates],
  );
  const activePaintTemplate =
    availableTemplates.find((tpl) => tpl.id === selectedTemplateId) ?? availableTemplates[0];
  const resolvedPaintCalendarId = editablePaintCalendars.some((c) => c.id === paintCalendarId)
    ? paintCalendarId
    : (editablePaintCalendars[0]?.id ?? '');

  function handleTogglePaintDate(dateStr: string) {
    setPaintFeedback(null);
    setPaintedDates((prev) => {
      const next = new Set(prev);
      if (next.has(dateStr)) {
        next.delete(dateStr);
      } else {
        if (next.size >= MAX_PAINT_MONTH_DAYS) {
          setPaintFeedback({
            type: 'error',
            text: `Máximo ${MAX_PAINT_MONTH_DAYS} días por lote de pintado.`,
          });
          return prev;
        }
        next.add(dateStr);
      }
      return next;
    });
  }

  async function handleSavePaintedShifts() {
    const targetCalendar = editablePaintCalendars.find((c) => c.id === resolvedPaintCalendarId);
    if (!targetCalendar || !activePaintTemplate || paintedDates.size === 0) return;

    setPaintBusy(true);
    setPaintFeedback(null);
    try {
      const result = buildShiftPayloadsFromTemplate({
        userId,
        calendar: targetCalendar,
        template: {
          name: activePaintTemplate.name,
          startTime: activePaintTemplate.startTime,
          endTime: activePaintTemplate.endTime,
          color: activePaintTemplate.color,
          sortOrder: activePaintTemplate.sortOrder,
        },
        dates: Array.from(paintedDates),
        existingEvents: events,
        timeZone,
      });

      if (!result.ok) {
        setPaintFeedback({ type: 'error', text: result.error });
        return;
      }

      if (result.payloads.length === 0) {
        setPaintFeedback({
          type: 'success',
          text:
            result.skippedDuplicatesCount > 0
              ? `No había turnos nuevos (${result.skippedDuplicatesCount} duplicados omitidos).`
              : 'No hay turnos nuevos para guardar.',
        });
        setPaintedDates(new Set());
        setPaintMode(false);
        return;
      }

      const supabase = createClient();
      let { error } = await supabase.from('events').insert(result.payloads);
      if (error && isMissingSchemaError(error)) {
        const legacyPayloads = result.payloads.map((item) => {
          const rest = { ...item };
          delete (rest as { break_minutes?: number }).break_minutes;
          return rest;
        });
        ({ error } = await supabase.from('events').insert(legacyPayloads));
      }
      if (error) {
        setPaintFeedback({
          type: 'error',
          text: 'No se pudieron guardar los turnos pintados. Revisa permisos e inténtalo de nuevo.',
        });
        return;
      }

      setPaintedDates(new Set());
      setPaintMode(false);
      setPaintFeedback({
        type: 'success',
        text: `${result.payloads.length} ${result.payloads.length === 1 ? 'turno guardado' : 'turnos guardados'}${result.skippedDuplicatesCount > 0 ? ` (${result.skippedDuplicatesCount} duplicados omitidos)` : ''}.`,
      });
      router.refresh();
    } catch {
      setPaintFeedback({
        type: 'error',
        text: 'Error de conexión al guardar los turnos pintados.',
      });
    } finally {
      setPaintBusy(false);
    }
  }

  async function handleCreateTemplate() {
    setTplBusy(true);
    setPaintFeedback(null);
    try {
      const supabase = createClient();
      const result = await createUserShiftTemplate(supabase, userId, {
        name: newTplName,
        startTime: newTplStart,
        endTime: newTplEnd,
        breakMinutes: Number(newTplBreakMinutes) || 0,
        color: newTplColor,
        sortOrder: shiftTemplates.length,
      });
      if (result.schemaPending) {
        setTemplatesSchemaPending(true);
      }
      if (result.error || !result.template) {
        setPaintFeedback({
          type: 'error',
          text: result.error ?? 'No se pudo crear la plantilla.',
        });
        return;
      }
      setShiftTemplates((prev) => [...prev, result.template!]);
      setSelectedTemplateId(result.template.id);
      setNewTplName('');
      setNewTplBreakMinutes('0');
      setNewTplOpen(false);
      setPaintFeedback({ type: 'success', text: `Plantilla «${result.template.name}» guardada.` });
    } catch {
      setPaintFeedback({ type: 'error', text: 'Error de conexión al crear la plantilla.' });
    } finally {
      setTplBusy(false);
    }
  }

  async function handleDeleteTemplate(templateId: string) {
    setTplBusy(true);
    setPaintFeedback(null);
    try {
      const supabase = createClient();
      const result = await deleteUserShiftTemplate(supabase, userId, templateId);
      if (result.schemaPending) {
        setTemplatesSchemaPending(true);
      }
      if (!result.ok) {
        setPaintFeedback({ type: 'error', text: result.error ?? 'No se pudo eliminar la plantilla.' });
        return;
      }
      setShiftTemplates((prev) => prev.filter((t) => t.id !== templateId));
      if (selectedTemplateId === templateId) {
        setSelectedTemplateId(DEFAULT_SHIFT_TEMPLATE_PRESETS[0].id);
      }
    } catch {
      setPaintFeedback({ type: 'error', text: 'Error de conexión al eliminar la plantilla.' });
    } finally {
      setTplBusy(false);
    }
  }
  const canCopyOwnWeekSchedule =
    scope !== 'personal' &&
    (viewMode === 'matrix' || viewMode === 'week') &&
    (ownWeekWorkEvents.length > 0 || (viewMode === 'matrix' && hasOrg));

  const canDuplicatePreviousWeek = useMemo(() => {
    if (scope === 'org' && employeeOnly && !canManage && !isCoworkerGroup) {
      return false;
    }
    return calendars.some((cal) => {
      if (cal.organization_id) {
        if (scope === 'personal') return false;
        if (activeOrgId && cal.organization_id !== activeOrgId) return false;
        return canManage || isCoworkerGroup || cal.user_id === userId;
      }
      if (scope === 'org') return false;
      return cal.user_id === userId;
    });
  }, [activeOrgId, calendars, canManage, employeeOnly, isCoworkerGroup, scope, userId]);

  const duplicatePreviewPlan = useMemo(() => {
    if (!duplicateModalOpen) return null;
    return buildDuplicatePreviousWeekPlan({
      events,
      calendars,
      targetWeekStartDate: weekDates[0],
      timeZone,
      scope,
      activeOrgId,
      userId,
      canManage,
      isCoworkerGroup,
      loadedRange,
    });
  }, [
    activeOrgId,
    calendars,
    canManage,
    duplicateModalOpen,
    events,
    isCoworkerGroup,
    loadedRange,
    scope,
    timeZone,
    userId,
    weekDates,
  ]);

  async function handleConfirmDuplicateWeek() {
    if (!duplicatePreviewPlan || duplicatePreviewPlan.sourceOutsideLoadedRange) return;
    if (duplicatePreviewPlan.toInsert.length === 0) return;

    setDuplicateError(null);
    setDuplicatingWeek(true);
    try {
      const supabase = createClient();
      let { error } = await supabase.from('events').insert(duplicatePreviewPlan.toInsert);
      if (error && isMissingSchemaError(error)) {
        const legacyToInsert = duplicatePreviewPlan.toInsert.map((item) => {
          const rest = { ...item };
          delete (rest as { break_minutes?: number }).break_minutes;
          return rest;
        });
        ({ error } = await supabase.from('events').insert(legacyToInsert));
      }
      if (error) {
        setDuplicateError('No se pudo duplicar la semana anterior. Inténtalo de nuevo.');
        setDuplicatingWeek(false);
        return;
      }
      setDuplicateModalOpen(false);
      router.refresh();
    } catch {
      setDuplicateError('Error de conexión al duplicar la semana anterior.');
    } finally {
      setDuplicatingWeek(false);
    }
  }

  function handleGoToPreviousMonth() {
    const baseMonth = initialMonth ?? anchorDate.slice(0, 7);
    const [y, m] = baseMonth.split('-').map(Number);
    const prevDate = new Date(Date.UTC(y, m - 2, 1));
    const prevMonth = prevDate.toISOString().slice(0, 7);
    setDuplicateModalOpen(false);
    router.push(`/calendar?month=${prevMonth}`);
  }

  async function handleCopyWeekSchedule() {
    const activeOrgName = activeOrgId
      ? (organizations.find((o) => o.id === activeOrgId)?.name ?? null)
      : null;
    const result = buildWeekShareText({
      weekStartDate: weekDates[0],
      timeZone,
      events: ownWeekWorkEvents.map((ev) => ({
        start_time: ev.start_time,
        end_time: ev.end_time,
        organization_id: ev.organization_id,
      })),
      organizationName: activeOrgName,
    });

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard_unavailable');
      }
      await navigator.clipboard.writeText(result.text);
      setShareFeedback({ type: 'success', text: 'Horario copiado' });
      setTimeout(() => setShareFeedback(null), 3000);
    } catch {
      setShareFeedback({
        type: 'error',
        text: 'No se pudo copiar automáticamente en este navegador.',
      });
      setTimeout(() => setShareFeedback(null), 5000);
    }
  }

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

    const cal = calendars.find((c) => c.id === id);
    if (!cal || !(cal.user_id === userId || canManage || isCoworkerGroup)) return;

    const supabase = createClient();
    void supabase
      .from('calendars')
      .update({ is_visible: nextVisible })
      .eq('id', id);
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

  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  function handleCalendarTouchStart(event: ReactTouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1) {
      swipeStartRef.current = null;
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target?.closest('.overflow-x-auto, input, select, textarea, button, [role="dialog"]')
    ) {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = {
      x: event.touches[0].clientX,
      y: event.touches[0].clientY,
    };
  }

  function handleCalendarTouchEnd(event: ReactTouchEvent<HTMLDivElement>) {
    if (!swipeStartRef.current || event.changedTouches.length !== 1) return;
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    const touch = event.changedTouches[0];
    const dir = detectHorizontalSwipe({
      startX: start.x,
      startY: start.y,
      endX: touch.clientX,
      endY: touch.clientY,
    });
    if (dir) {
      shiftRange(dir === 'prev' ? -1 : 1);
    }
  }

  function openNewEventModal(
    defaultDate = selectedDate,
    overrides?: {
      calendarId?: string;
      employeeId?: string | null;
      title?: string;
    },
  ) {
    const defaultCalId =
      overrides?.calendarId !== undefined
        ? overrides.calendarId
        : scope === 'personal'
          ? (ownPersonalCalendars[0]?.id ?? '')
          : scope === 'org'
            ? canManage
              ? (orgCalendars[0]?.id ?? ownWorkCalendars[0]?.id ?? '')
              : (ownWorkCalendars[0]?.id ?? '')
            : canManage
              ? (orgCalendars[0]?.id ?? ownWorkCalendars[0]?.id ?? ownPersonalCalendars[0]?.id ?? '')
              : (ownWorkCalendars[0]?.id ?? ownPersonalCalendars[0]?.id ?? '');

    draftSeqRef.current += 1;
    setEventModal({
      open: true,
      editingEvent: null,
      defaultDate,
      initialCalendarId: defaultCalId,
      initialEmployeeId: overrides?.employeeId ?? null,
      initialTitle: overrides?.title ?? '',
      draftKey: `new-${draftSeqRef.current}`,
    });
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


  function openEditEventModal(event: EventRow) {
    draftSeqRef.current += 1;
    setEventModal({
      open: true,
      editingEvent: event,
      defaultDate: selectedDate,
      initialCalendarId: event.calendar_id,
      initialEmployeeId: event.employee_id ?? null,
      initialTitle: event.title,
      draftKey: `edit-${event.id}-${draftSeqRef.current}`,
    });
  }

  const displayedEvents =
    viewMode === 'week'
      ? weekDates.flatMap((dateStr) =>
          (eventsByDate.get(dateStr) ?? []).map((event) => ({ dateStr, event })),
        )
      : (eventsByDate.get(selectedDate) ?? []).map((event) => ({ dateStr: selectedDate, event }));

  const visibleHolidayWorkMatches = useMemo(() => {
    const region = readStoredHolidayRegion();
    const anchorYear = Number(anchorDate.slice(0, 4)) || new Date().getFullYear();
    const holidays = getSpainHolidaysForYear(anchorYear, region);
    const ownWorkEvents = filteredEvents.filter((ev) => ownWorkCalIds.has(ev.calendar_id));
    return findWorkedShiftsOnHolidays({
      events: ownWorkEvents,
      holidays,
      timeZone,
      alreadyRecordedHolidayDates: new Set(),
    });
  }, [anchorDate, filteredEvents, ownWorkCalIds, timeZone]);

  return (
    <section
      className="space-y-4"
      onTouchStart={handleCalendarTouchStart}
      onTouchEnd={handleCalendarTouchEnd}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-brand-primary uppercase">
            Planificación
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Calendario</h1>
          <p className="text-xs text-ink-subtle">Zona horaria: {timeZone}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-border-subtle bg-surface-muted p-0.5">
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
                scope === 'all' ? 'bg-surface-card text-ink shadow-xs' : 'text-ink-subtle'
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
                scope === 'org' ? 'bg-blue-50 text-brand-primary shadow-xs' : 'text-ink-subtle'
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
                scope === 'personal' ? 'bg-emerald-50 text-emerald-700 shadow-xs' : 'text-ink-subtle'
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
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
              >
                <Upload className="h-4 w-4 text-brand-primary" />
                Importar
              </button>
              <button
                type="button"
                onClick={() => openCreateCalendarModal('work')}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
              >
                <Plus className="h-4 w-4 text-brand-primary" />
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
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
              >
                <Upload className="h-4 w-4 text-emerald-700" />
                Importar
              </button>
              <button
                type="button"
                onClick={() => openCreateCalendarModal('other')}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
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
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
              >
                <Upload className="h-4 w-4 text-ink-subtle" />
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

      {visibleHolidayWorkMatches.length > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>
            Tienes {visibleHolidayWorkMatches.length}{' '}
            {visibleHolidayWorkMatches.length === 1
              ? 'turno laboral en festivo'
              : 'turnos laborales en festivo'}{' '}
            en este periodo ({visibleHolidayWorkMatches[0].dateStr} ·{' '}
            {visibleHolidayWorkMatches[0].holidayName}
            {visibleHolidayWorkMatches.length > 1
              ? ` y ${visibleHolidayWorkMatches.length - 1} más`
              : ''}
            ).
          </span>
          <a
            href="/overtime"
            className="font-semibold underline underline-offset-2 hover:opacity-80"
          >
            Gestionar en Horas extras
          </a>
        </div>
      ) : null}

      <CalendarToolbarAndFilters
        scope={scope}
        hasOrg={hasOrg}
        employeeOnly={employeeOnly}
        canManage={canManage}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        canDuplicatePreviousWeek={canDuplicatePreviousWeek}
        canCopyOwnWeekSchedule={canCopyOwnWeekSchedule}
        moreActionsOpen={moreActionsOpen}
        onToggleMoreActions={() => setMoreActionsOpen((prev) => !prev)}
        onCloseMoreActions={() => setMoreActionsOpen(false)}
        onOpenDuplicateModal={() => {
          setDuplicateError(null);
          setDuplicateModalOpen(true);
        }}
        onCopyWeekSchedule={handleCopyWeekSchedule}
        shareFeedback={shareFeedback}
        visibleScopeWorkCalendars={visibleScopeWorkCalendars}
        ownPersonalCalendars={ownPersonalCalendars}
        orgCalendars={orgCalendars}
        ownWorkCalendars={ownWorkCalendars}
        visibleCalendarIds={visibleCalendarIds}
        selectedDeptId={selectedDeptId}
        onSelectedDeptIdChange={setSelectedDeptId}
        selectedEmployeeId={selectedEmployeeId}
        onSelectedEmployeeIdChange={setSelectedEmployeeId}
        employeeSearch={employeeSearch}
        onEmployeeSearchChange={setEmployeeSearch}
        filtersSheetOpen={filtersSheetOpen}
        onOpenFiltersSheet={() => setFiltersSheetOpen(true)}
        onCloseFiltersSheet={() => setFiltersSheetOpen(false)}
        editablePaintCalendarsCount={editablePaintCalendars.length}
        paintMode={paintMode}
        onTogglePaintMode={() => {
          setPaintFeedback(null);
          setPaintMode((prev) => {
            const next = !prev;
            if (!next) setPaintedDates(new Set());
            return next;
          });
        }}
        onShiftRange={shiftRange}
        onGoToToday={() => {
          setAnchorDate(todayStr);
          setSelectedDate(todayStr);
          if (initialMonth && todayStr.slice(0, 7) !== initialMonth) {
            router.push('/calendar');
          }
        }}
        departments={departments}
        filteredOrgEmployees={filteredOrgEmployees}
        onToggleCalendarVisibility={toggleCalendar}
        onOpenCreateCalendarModal={openCreateCalendarModal}
        onOpenEditCalendarModal={openEditCalendarModal}
      />

      {/* Cuadrante semanal B2B */}
      {scope !== 'personal' && viewMode === 'matrix' ? (
        <WeeklyScheduleMatrix
          employees={scopedEmployeesForMatrix}
          departments={departments}
          events={filteredEvents}
          calendars={visibleScopeWorkCalendars}
          ownWorkCalendarIds={ownWorkCalIds}
          personalEvents={
            scope === 'all'
              ? filteredEvents.filter(
                  (ev) => !ev.organization_id && ownPersonalCalIds.has(ev.calendar_id),
                )
              : []
          }
          personalCalendars={
            scope === 'all'
              ? ownPersonalCalendars.map((c) => ({ id: c.id, name: c.name, color: c.color }))
              : []
          }
          weekStartDate={getMondayOfWeek(anchorDate)}
          timeZone={timeZone}
          canManage={canManage}
          isCoworkerGroup={organizations.find((o) => o.id === activeOrgId)?.mode === 'coworker_group'}
          contractHoursByUserId={contractHoursByUserId}
          organizationName={organizations.find((o) => o.id === activeOrgId)?.name ?? 'Equipo'}
          onLinkUnmatchedEvents={async ({ eventIds, employeeId }) => {
            if (!activeOrgId) {
              return { ok: false, error: 'No hay organización activa.' };
            }
            const planResult = buildUnmatchedLinkPlan({
              organizationId: activeOrgId,
              employeeId,
              eventIds,
              events,
              employees,
              calendars: orgCalendars,
            });
            if (!planResult.ok) {
              return { ok: false, error: planResult.error };
            }
            const plan = planResult.data;
            const supabase = createClient();
            const { error: evError } = await supabase
              .from('events')
              .update({
                employee_id: plan.employeeId,
                department_id: plan.departmentId,
              })
              .eq('organization_id', activeOrgId)
              .in('id', plan.validEventIds);

            if (evError) {
              return { ok: false, error: evError.message };
            }

            if (plan.legacyCalendarIdToAssign) {
              await supabase
                .from('employees')
                .update({ legacy_calendar_id: plan.legacyCalendarIdToAssign })
                .eq('id', plan.employeeId)
                .eq('organization_id', activeOrgId)
                .is('legacy_calendar_id', null);
            }

            router.refresh();
            return { ok: true };
          }}
          userId={userId}
          rosterName={rosterName}
          canProposeSwap={Boolean(activeOrgId && swapCandidates.length > 0 && !shiftSwapsSchemaPending)}
          onProposeSwap={({ dateStr, block }) => {
            const firstSeg = block.segments[0];
            if (!firstSeg) return;
            if (hasActiveSwapForEvent({ swaps: shiftSwaps, eventId: firstSeg.id })) {
              setSwapFeedback('Este turno ya tiene una solicitud de cambio activa.');
              return;
            }
            setSwapFeedback(null);
            setSwapTargetUserId(swapCandidates[0]?.user_id ?? '');
            setSwapTargetEventId('');
            setSwapNote('');
            setSwapModal({
              eventId: firstSeg.id,
              dateStr,
              label: block.displayLabel,
            });
          }}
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
            const matchedOrgCal =
              (employee.legacy_calendar_id
                ? orgCalendars.find((c) => c.id === employee.legacy_calendar_id)
                : undefined) ??
              orgCalendars.find(
                (c) => normalizeRosterKey(c.name) === normalizeRosterKey(employee.full_name),
              );
            const resolvedCalId = matchedOrgCal
              ? matchedOrgCal.id
              : activeOrgId
                ? (orgCalendars[0]?.id ?? '')
                : undefined;
            openNewEventModal(dateStr, {
              calendarId: resolvedCalId,
              employeeId: employee.id,
              title: `Turno ${employee.full_name}`,
            });
          }}
        />
      ) : null}

      {activeOrgId && (shiftSwapsSchemaPending || shiftSwaps.length > 0 || swapFeedback) ? (
        <section className="mt-4 rounded-xl border border-border-subtle bg-surface-card p-3.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Cambios de turno</h3>
            {swapFeedback ? (
              <span className="text-xs font-medium text-indigo-700">{swapFeedback}</span>
            ) : null}
          </div>
          {shiftSwapsSchemaPending ? (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Para activar los intercambios de turno, aplica la migración 027_shift_swaps.sql en Supabase.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {shiftSwaps
                .filter((s) => s.requester_user_id === userId || s.target_user_id === userId)
                .slice(0, 6)
                .map((swap) => {
                  const isIncoming = swap.target_user_id === userId;
                  const canRespond = isIncoming && swap.status === 'pending_peer';
                  const canCancel =
                    swap.requester_user_id === userId &&
                    (swap.status === 'pending_peer' || swap.status === 'pending_approval');
                  return (
                    <li
                      key={swap.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-800">
                          {isIncoming ? 'Solicitud recibida' : 'Solicitud enviada'}
                        </span>
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                          {getShiftSwapStatusLabel(swap.status)}
                        </span>
                        {swap.note ? (
                          <p className="mt-0.5 text-slate-600">{swap.note}</p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {canRespond ? (
                          <>
                            <button
                              type="button"
                              disabled={swapBusy}
                              onClick={async () => {
                                const receiverEmployee = employees.find(
                                  (emp) => emp.user_id === userId && emp.is_active,
                                );
                                const impact = evaluateSwapAcceptRestImpact({
                                  swap,
                                  receiverEmployeeId: receiverEmployee?.id ?? null,
                                  events,
                                  timezone: timeZone,
                                });
                                if (impact.alerts.length > 0 && impact.summary) {
                                  setPendingRestSwapConfirm({ swapId: swap.id, impact });
                                  return;
                                }
                                setSwapBusy(true);
                                const res = await respondShiftSwapRequest(createClient(), {
                                  swapId: swap.id,
                                  accept: true,
                                });
                                setSwapBusy(false);
                                if (res.ok) {
                                  setShiftSwaps((prev) =>
                                    prev.map((item) => (item.id === swap.id ? res.data : item)),
                                  );
                                  router.refresh();
                                } else {
                                  setSwapFeedback(res.error);
                                }
                              }}
                              className="rounded-md bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              Aceptar
                            </button>
                            <button
                              type="button"
                              disabled={swapBusy}
                              onClick={async () => {
                                setSwapBusy(true);
                                const res = await respondShiftSwapRequest(createClient(), {
                                  swapId: swap.id,
                                  accept: false,
                                });
                                setSwapBusy(false);
                                if (res.ok) {
                                  setShiftSwaps((prev) =>
                                    prev.map((item) => (item.id === swap.id ? res.data : item)),
                                  );
                                } else {
                                  setSwapFeedback(res.error);
                                }
                              }}
                              className="rounded-md border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-surface-muted disabled:opacity-50"
                            >
                              Rechazar
                            </button>
                          </>
                        ) : null}
                        {canCancel ? (
                          <button
                            type="button"
                            disabled={swapBusy}
                            onClick={async () => {
                              setSwapBusy(true);
                              const res = await cancelShiftSwapRequest(createClient(), {
                                swapId: swap.id,
                                userId,
                              });
                              setSwapBusy(false);
                              if (res.ok) {
                                setShiftSwaps((prev) =>
                                  prev.map((item) => (item.id === swap.id ? res.data : item)),
                                );
                              } else {
                                setSwapFeedback(res.error);
                              }
                            }}
                            className="rounded-md border border-rose-200 px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      ) : null}

      {swapModal && activeOrgId ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface-card p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Proponer cambio de turno</h3>
            <p className="mt-1 text-xs text-slate-600">
              Turno seleccionado: {swapModal.dateStr} · {swapModal.label}
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Compañera destino</label>
                <select
                  value={swapTargetUserId}
                  onChange={(e) => {
                    setSwapTargetUserId(e.target.value);
                    setSwapTargetEventId('');
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {swapCandidates.map((cand) => (
                    <option key={cand.id} value={cand.user_id}>
                      {cand.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Turno a intercambiar (opcional, si vacío es cesión directa)
                </label>
                <select
                  value={swapTargetEventId}
                  onChange={(e) => setSwapTargetEventId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Cesión directa (sin turno a cambio)</option>
                  {events
                    .filter((ev) => {
                      const targetEmp = (swapTargetEmployees ?? employees).find(
                        (emp) => emp.user_id === swapTargetUserId,
                      );
                      if (!targetEmp) return false;
                      return (
                        ev.employee_id === targetEmp.id ||
                        (targetEmp.legacy_calendar_id ? ev.calendar_id === targetEmp.legacy_calendar_id : false)
                      );
                    })
                    .slice(0, 20)
                    .map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.start_time.slice(0, 10)} · {ev.title}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Nota (opcional)</label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={swapNote}
                  onChange={(e) => setSwapNote(e.target.value)}
                  placeholder="Ej. ¿Podemos cambiar el turno de mañana?"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={swapBusy}
                onClick={() => setSwapModal(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-surface-muted"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={swapBusy || !swapTargetUserId}
                onClick={async () => {
                  setSwapBusy(true);
                  const res = await createShiftSwapRequest(createClient(), {
                    organization_id: activeOrgId,
                    requester_user_id: userId,
                    requester_event_id: swapModal.eventId,
                    target_user_id: swapTargetUserId,
                    target_event_id: swapTargetEventId || null,
                    note: swapNote || null,
                  });
                  setSwapBusy(false);
                  if (res.ok) {
                    setShiftSwaps((prev) => [res.data, ...prev]);
                    setSwapModal(null);
                    setSwapFeedback('Solicitud de cambio enviada.');
                  } else {
                    setSwapFeedback(res.error);
                  }
                }}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                Enviar solicitud
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cuadrícula compacta mensual */}
      {viewMode === 'month' ? (
        <div className="space-y-3">
          <CalendarShiftTemplatesBar
            paintFeedback={paintFeedback}
            onDismissFeedback={() => setPaintFeedback(null)}
            paintMode={paintMode}
            editablePaintCalendars={editablePaintCalendars}
            paintedDatesCount={paintedDates.size}
            resolvedPaintCalendarId={resolvedPaintCalendarId}
            onChangePaintCalendarId={setPaintCalendarId}
            templatesSchemaPending={templatesSchemaPending}
            newTplOpen={newTplOpen}
            onToggleNewTplOpen={() => setNewTplOpen((prev) => !prev)}
            availableTemplates={availableTemplates}
            activePaintTemplate={activePaintTemplate}
            onSelectTemplateId={setSelectedTemplateId}
            tplBusy={tplBusy}
            onDeleteTemplate={(id) => void handleDeleteTemplate(id)}
            newTplName={newTplName}
            onChangeNewTplName={setNewTplName}
            newTplStart={newTplStart}
            onChangeNewTplStart={setNewTplStart}
            newTplEnd={newTplEnd}
            onChangeNewTplEnd={setNewTplEnd}
            newTplBreakMinutes={newTplBreakMinutes}
            onChangeNewTplBreakMinutes={setNewTplBreakMinutes}
            newTplColor={newTplColor}
            onChangeNewTplColor={setNewTplColor}
            onCreateTemplate={() => void handleCreateTemplate()}
            paintBusy={paintBusy}
            onCancelPaint={() => {
              setPaintedDates(new Set());
              setPaintMode(false);
              setPaintFeedback(null);
            }}
            onSavePaintedShifts={() => void handleSavePaintedShifts()}
          />

          <CalendarMonthGrid
            monthLabel={monthInfo.label}
            days={monthInfo.days}
            selectedDate={selectedDate}
            todayStr={todayStr}
            eventsByDate={eventsByDate}
            calendarMap={calendarMap}
            onSelectDate={setSelectedDate}
            paintMode={paintMode && editablePaintCalendars.length > 0}
            paintedDates={paintedDates}
            paintAccentColor={activePaintTemplate?.color ?? '#1E3A8A'}
            onTogglePaintDate={handleTogglePaintDate}
          />
        </div>
      ) : null}

      <CalendarAgendaViews
        viewMode={viewMode}
        scope={scope}
        timeZone={timeZone}
        todayStr={todayStr}
        selectedDate={selectedDate}
        weekDates={weekDates}
        eventsByDate={eventsByDate}
        calendarMap={calendarMap}
        employees={employees}
        calendars={orgCalendars}
        ownWorkCalendarIds={ownWorkCalIds}
        displayedEvents={displayedEvents}
        canManage={canManage}
        employeeOnly={employeeOnly}
        selectionMode={selectionMode}
        onToggleSelectionMode={() => {
          setSelectionMode((prev) => !prev);
          setSelectedEventIds(new Set());
          setConfirmBulkDelete(false);
        }}
        selectedEventIds={selectedEventIds}
        onToggleEventSelection={toggleEventSelection}
        onSelectAllVisible={() => setSelectedEventIds(new Set(displayedEvents.map((d) => d.event.id)))}
        onClearSelection={() => setSelectedEventIds(new Set())}
        bulkTargetCalendarId={bulkTargetCalendarId}
        onChangeBulkTargetCalendarId={setBulkTargetCalendarId}
        bulkMoveTargetCalendars={bulkMoveTargetCalendars}
        bulkBusy={bulkBusy}
        confirmBulkDelete={confirmBulkDelete}
        onRequestBulkDelete={() => setConfirmBulkDelete(true)}
        onCancelBulkDelete={() => setConfirmBulkDelete(false)}
        onBulkMove={() => void handleBulkMove()}
        onBulkDelete={() => void handleBulkDelete()}
        bulkFeedback={bulkFeedback}
        onDismissBulkFeedback={() => setBulkFeedback(null)}
        onSelectEvent={(ev) => openEditEventModal(ev)}
        onCreateForDate={(dateStr) => openNewEventModal(dateStr)}
      />

      {/* Modales de turno y gestión de calendarios */}
      <CalendarEventModal
        open={eventModal.open}
        onClose={() => setEventModal((prev) => ({ ...prev, open: false }))}
        userId={userId}
        timeZone={timeZone}
        activeOrgId={activeOrgId}
        calendars={calendars}
        orgCalendars={orgCalendars}
        selectableCalendars={selectableModalCalendars}
        employees={employees}
        editingEvent={eventModal.editingEvent}
        defaultDate={eventModal.defaultDate}
        initialCalendarId={eventModal.initialCalendarId}
        initialEmployeeId={eventModal.initialEmployeeId}
        initialTitle={eventModal.initialTitle}
        draftKey={eventModal.draftKey}
        editorNameByUserId={editorNameByUserId}
        onEventDeleted={handleEventDeleted}
      />

      <CalendarManageModals
        userId={userId}
        editingCalendar={editingCalendar}
        onCloseEdit={() => setEditingCalendar(null)}
        createOpen={createCalOpen}
        initialCreateCategory={createCalCategory}
        onCloseCreate={() => setCreateCalOpen(false)}
        events={events}
        employees={employees}
        organizations={organizations}
      />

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

      <CalendarDuplicateWeekModal
        open={duplicateModalOpen}
        duplicatePreviewPlan={duplicatePreviewPlan}
        timeZone={timeZone}
        duplicateError={duplicateError}
        duplicatingWeek={duplicatingWeek}
        onClose={() => setDuplicateModalOpen(false)}
        onGoToPreviousMonth={handleGoToPreviousMonth}
        onConfirm={() => void handleConfirmDuplicateWeek()}
      />
      <ShiftSwapRestConfirmModal
        open={Boolean(pendingRestSwapConfirm)}
        summary={pendingRestSwapConfirm?.impact.summary ?? ''}
        alerts={pendingRestSwapConfirm?.impact.alerts ?? []}
        busy={swapBusy}
        onCancel={() => setPendingRestSwapConfirm(null)}
        onConfirm={async () => {
          if (!pendingRestSwapConfirm) return;
          const targetSwapId = pendingRestSwapConfirm.swapId;
          setSwapBusy(true);
          const res = await respondShiftSwapRequest(createClient(), {
            swapId: targetSwapId,
            accept: true,
          });
          setSwapBusy(false);
          setPendingRestSwapConfirm(null);
          if (res.ok) {
            setShiftSwaps((prev) =>
              prev.map((item) => (item.id === targetSwapId ? res.data : item)),
            );
            router.refresh();
          } else {
            setSwapFeedback(res.error);
          }
        }}
      />
      {undoDeletedEvent ? (
        <UndoToast
          message="Turno eliminado"
          onUndo={handleUndoDeleteEvent}
          onDismiss={clearUndoEvent}
          busy={undoEventBusy}
        />
      ) : null}
    </section>
  );
}
