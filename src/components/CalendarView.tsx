'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  Loader2,
  MoreHorizontal,
  Paintbrush,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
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
import { createClient } from '@/lib/supabase/client';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { WeeklyScheduleMatrix } from '@/components/WeeklyScheduleMatrix';
import { CalendarEventModal } from '@/components/calendar/CalendarEventModal';
import { CalendarMonthGrid } from '@/components/calendar/CalendarMonthGrid';
import { CalendarAgendaViews } from '@/components/calendar/CalendarAgendaViews';
import { CalendarManageModals } from '@/components/calendar/CalendarManageModals';
import type { Database } from '@/types/database';
import type {
  DepartmentRow,
  EmployeeRow,
  OrganizationWithRole,
} from '@/lib/services/organizationService';
import {
  formatMonthYearEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import { normalizeRosterKey } from '@/lib/rosterMatching';
import {
  buildBulkMovePayload,
  buildDuplicatePreviousWeekPlan,
  buildUnmatchedLinkPlan,
  classifyCalendarScopes,
  isOwnMatrixEmployee,
  resolveEventEmployeeId,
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
}: CalendarViewProps) {
  const router = useRouter();
  const [shiftSwaps, setShiftSwaps] = useState<ShiftSwapRequestRow[]>(initialShiftSwaps);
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
  const [promotingOwnWork, setPromotingOwnWork] = useState(false);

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
  const isCoworkerGroup = useMemo(
    () => Boolean(activeOrgId && organizations.find((o) => o.id === activeOrgId)?.mode === 'coworker_group'),
    [organizations, activeOrgId],
  );
  const visibleScopeWorkCalendars = useMemo(() => {
    const seen = new Set<string>();
    const result: CalendarRow[] = [];
    for (const cal of [...orgCalendars, ...ownWorkCalendars]) {
      if (seen.has(cal.id)) continue;
      seen.add(cal.id);
      result.push(cal);
    }
    return result;
  }, [orgCalendars, ownWorkCalendars]);
  const currentScopeCalendars = useMemo(() => {
    if (scope === 'personal') return ownPersonalCalendars;
    if (scope === 'org') return visibleScopeWorkCalendars;
    return [...visibleScopeWorkCalendars, ...ownPersonalCalendars];
  }, [scope, ownPersonalCalendars, visibleScopeWorkCalendars]);
  const selectableModalCalendars = useMemo(() => {
    if (scope === 'personal') return ownPersonalCalendars;
    if (scope === 'org') return canManage ? workCalendars : ownWorkCalendars;
    return canManage
      ? [...workCalendars, ...ownPersonalCalendars]
      : [...ownWorkCalendars, ...ownPersonalCalendars];
  }, [scope, canManage, workCalendars, ownWorkCalendars, ownPersonalCalendars]);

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
  const bulkMoveTargetCalendars = useMemo(
    () => (canManage ? [...workCalendars, ...ownPersonalCalendars] : [...ownWorkCalendars, ...ownPersonalCalendars]),
    [canManage, workCalendars, ownWorkCalendars, ownPersonalCalendars],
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
      if (calendarMap.has(ev.calendar_id) && !visibleCalendarIds.has(ev.calendar_id)) {
        return false;
      }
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
    calendarMap,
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

  const ownWeekWorkEvents = useMemo(() => {
    const weekStartDate = weekDates[0];
    const weekEndDate = weekDates[6];
    const ownEmpIds = new Set(
      employees
        .filter((emp) => isOwnMatrixEmployee({ employee: emp, userId, rosterName }))
        .map((emp) => emp.id),
    );
    return events.filter((ev) => {
      if (ownPersonalCalIds.has(ev.calendar_id)) return false;
      const startMs = Date.parse(ev.start_time);
      if (!Number.isFinite(startMs)) return false;
      const dateStr = getLocalDateParts(new Date(startMs), timeZone).dateStr;
      if (dateStr < weekStartDate || dateStr > weekEndDate) return false;

      if (!ev.organization_id) {
        return ownWorkCalIds.has(ev.calendar_id);
      }
      if (!activeOrgId || ev.organization_id !== activeOrgId) return false;
      const resolvedEmpId = resolveEventEmployeeId({
        event: ev,
        employees,
        calendars: orgCalendars,
        ownWorkCalendarIds: ownWorkCalIds,
      });
      return Boolean(resolvedEmpId && ownEmpIds.has(resolvedEmpId));
    });
  }, [
    weekDates,
    events,
    employees,
    userId,
    rosterName,
    ownPersonalCalIds,
    ownWorkCalIds,
    activeOrgId,
    orgCalendars,
    timeZone,
  ]);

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

  function setAllCalendarsVisible(visible: boolean) {
    const scopeIds = currentScopeCalendars.map((c) => c.id);
    setVisibleCalendarIds((prev) => {
      const next = new Set(prev);
      for (const id of scopeIds) {
        if (visible) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });

    const updatableIds = currentScopeCalendars
      .filter((c) => c.user_id === userId || canManage || isCoworkerGroup)
      .map((c) => c.id);
    if (updatableIds.length === 0) return;

    const supabase = createClient();
    void supabase
      .from('calendars')
      .update({ is_visible: visible })
      .in('id', updatableIds);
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
          {((viewMode === 'week' || viewMode === 'matrix') && canDuplicatePreviousWeek) ||
          canCopyOwnWeekSchedule ? (
            <div className="relative mr-1">
              <button
                type="button"
                aria-label="Más acciones"
                aria-expanded={moreActionsOpen}
                onClick={() => setMoreActionsOpen((prev) => !prev)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#0F172A] shadow-xs transition hover:bg-[#F8FAFC] active:scale-[0.96]"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {moreActionsOpen ? (
                <div className="absolute right-0 z-50 mt-1.5 w-56 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-lg">
                  {(viewMode === 'week' || viewMode === 'matrix') && canDuplicatePreviousWeek ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreActionsOpen(false);
                        setDuplicateError(null);
                        setDuplicateModalOpen(true);
                      }}
                      className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <CopyPlus className="h-3.5 w-3.5 text-[#1E3A8A]" />
                      <span>Duplicar semana anterior</span>
                    </button>
                  ) : null}
                  {canCopyOwnWeekSchedule ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreActionsOpen(false);
                        handleCopyWeekSchedule();
                      }}
                      className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <Copy className="h-3.5 w-3.5 text-[#1E3A8A]" />
                      <span>{shareFeedback?.type === 'success' ? shareFeedback.text : 'Copiar mi horario'}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {(() => {
            const scopeCals =
              scope === 'all'
                ? [...visibleScopeWorkCalendars, ...ownPersonalCalendars]
                : scope === 'org'
                  ? visibleScopeWorkCalendars
                  : ownPersonalCalendars;
            const hiddenCount = scopeCals.filter((c) => !visibleCalendarIds.has(c.id)).length;
            const activeFiltersCount =
              (selectedDeptId !== 'all' ? 1 : 0) +
              (selectedEmployeeId !== 'all' ? 1 : 0) +
              (employeeSearch.trim().length > 0 ? 1 : 0) +
              (hiddenCount > 0 ? 1 : 0);
            return (
              <button
                type="button"
                onClick={() => setFiltersSheetOpen(true)}
                className="mr-1 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] shadow-xs transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#1E3A8A]" />
                <span>Filtros</span>
                {activeFiltersCount > 0 ? (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#1E3A8A] px-1.5 text-[10px] font-bold tabular-nums text-white">
                    {activeFiltersCount}
                  </span>
                ) : null}
              </button>
            );
          })()}
          {viewMode === 'month' && editablePaintCalendars.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setPaintFeedback(null);
                setPaintMode((prev) => {
                  const next = !prev;
                  if (!next) setPaintedDates(new Set());
                  return next;
                });
              }}
              aria-pressed={paintMode}
              className={`mr-1 inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold shadow-xs transition active:scale-[0.98] ${
                paintMode
                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                  : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
              }`}
            >
              <Paintbrush className={`h-3.5 w-3.5 ${paintMode ? 'text-white' : 'text-[#1E3A8A]'}`} />
              <span>{paintMode ? 'Salir de pintar' : 'Pintar mes'}</span>
            </button>
          ) : null}
          {shareFeedback?.type === 'error' ? (
            <span role="status" className="mr-2 text-xs font-medium text-amber-800">
              {shareFeedback.text}
            </span>
          ) : null}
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

      {/* Filtros: Empresa/Todo (compactos) vs Personal (privado) en bottom sheet z-50 */}
      {filtersSheetOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Filtros de calendario"
        >
          <div className="max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 shadow-xl sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0F172A]">Filtros y calendarios</h2>
              <button
                type="button"
                onClick={() => setFiltersSheetOpen(false)}
                aria-label="Cerrar filtros"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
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

          {scope === 'org' && visibleScopeWorkCalendars.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAllCalendarsVisible(true)}
                className="min-h-10 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-xs font-semibold text-[#0F172A] transition active:scale-[0.98] hover:bg-slate-100"
              >
                Todos
              </button>
              <button
                type="button"
                onClick={() => setAllCalendarsVisible(false)}
                className="min-h-10 rounded-full border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#64748B] transition active:scale-[0.98] hover:bg-[#F8FAFC]"
              >
                Ninguno
              </button>
              {visibleScopeWorkCalendars.map((cal) => {
                const active = visibleCalendarIds.has(cal.id);
                const canEditCal = cal.user_id === userId || canManage;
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
                    {canEditCal ? (
                      <button
                        type="button"
                        aria-label={`Editar ${cal.name}`}
                        onClick={() => openEditCalendarModal(cal)}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
              {canManage && activeOrgId && ownWorkCalendars.length > 0 ? (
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

          {scope === 'all' && (visibleScopeWorkCalendars.length > 0 || ownPersonalCalendars.length > 0) ? (
            <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
                  Calendarios visibles
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAllCalendarsVisible(true)}
                    className="min-h-8 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#0F172A] transition active:scale-[0.98] hover:bg-slate-100"
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllCalendarsVisible(false)}
                    className="min-h-8 rounded-full border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#64748B] transition active:scale-[0.98] hover:bg-[#F8FAFC]"
                  >
                    Ninguno
                  </button>
                </div>
              </div>

              {visibleScopeWorkCalendars.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-blue-50 px-2 py-1 text-[10px] font-bold tracking-wide text-[#1E3A8A] uppercase">
                    Trabajo
                  </span>
                  {visibleScopeWorkCalendars.map((cal) => {
                    const active = visibleCalendarIds.has(cal.id);
                    const canEditCal = cal.user_id === userId || canManage;
                    return (
                      <div key={cal.id} className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => toggleCalendar(cal.id)}
                          aria-pressed={active}
                          className={`inline-flex min-h-9 select-none items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all duration-150 active:scale-[0.98] ${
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
                        {canEditCal ? (
                          <button
                            type="button"
                            aria-label={`Editar ${cal.name}`}
                            onClick={() => openEditCalendarModal(cal)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {ownPersonalCalendars.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-bold tracking-wide text-emerald-700 uppercase">
                    Personal
                  </span>
                  {ownPersonalCalendars.map((cal) => {
                    const active = visibleCalendarIds.has(cal.id);
                    return (
                      <div key={cal.id} className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => toggleCalendar(cal.id)}
                          aria-pressed={active}
                          className={`inline-flex min-h-9 select-none items-center gap-2 rounded-full border px-3 text-xs font-medium transition-all duration-150 active:scale-[0.98] ${
                            active
                              ? 'border-emerald-700 bg-emerald-700 text-white'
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
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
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
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setFiltersSheetOpen(false)}
                className="min-h-10 rounded-xl bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Aplicar
              </button>
            </div>
          </div>
        </div>
      ) : null}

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
        <section className="mt-4 rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-sm">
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
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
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
                              className="rounded-md border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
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
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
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
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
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
          {paintFeedback ? (
            <div
              role="status"
              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                paintFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              <span>{paintFeedback.text}</span>
              <button
                type="button"
                aria-label="Cerrar aviso"
                onClick={() => setPaintFeedback(null)}
                className="rounded p-0.5 hover:bg-black/5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {paintMode && editablePaintCalendars.length > 0 ? (
            <div className="space-y-3 rounded-xl border border-[#1E3A8A]/25 bg-blue-50/40 p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#0F172A]">Modo pintar mes</p>
                  <p className="text-[11px] text-[#64748B]">
                    Elige plantilla y calendario, pulsa los días y guarda todo en un solo lote.
                  </p>
                </div>
                <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold tabular-nums text-[#1E3A8A] ring-1 ring-[#1E3A8A]/20">
                  {paintedDates.size} / {MAX_PAINT_MONTH_DAYS} días
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="paint-calendar-select"
                    className="mb-1 block text-[11px] font-semibold text-[#64748B] uppercase"
                  >
                    Calendario destino
                  </label>
                  <select
                    id="paint-calendar-select"
                    value={resolvedPaintCalendarId}
                    onChange={(e) => setPaintCalendarId(e.target.value)}
                    className="min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm text-[#0F172A] outline-none focus:border-[#1E3A8A]"
                  >
                    {editablePaintCalendars.map((cal) => (
                      <option key={cal.id} value={cal.id}>
                        {cal.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end justify-end gap-2">
                  {!templatesSchemaPending ? (
                    <button
                      type="button"
                      onClick={() => setNewTplOpen((prev) => !prev)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#1E3A8A]" />
                      Nueva plantilla
                    </button>
                  ) : null}
                </div>
              </div>

              {templatesSchemaPending ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Las plantillas propias requieren aplicar la migración 023; mientras tanto puedes usar las plantillas base.
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {availableTemplates.map((tpl) => {
                  const selected = tpl.id === activePaintTemplate?.id;
                  return (
                    <div key={tpl.id} className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition ${
                          selected
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: tpl.color }}
                        />
                        <span>{tpl.name}</span>
                        <span className={`tabular-nums ${selected ? 'text-slate-200' : 'text-[#64748B]'}`}>
                          {tpl.startTime}–{tpl.endTime}
                          {tpl.breakMinutes > 0 ? ` · ${tpl.breakMinutes}m pausa` : ''}
                        </span>
                      </button>
                      {!tpl.isPreset && !templatesSchemaPending ? (
                        <button
                          type="button"
                          aria-label={`Borrar plantilla ${tpl.name}`}
                          disabled={tplBusy}
                          onClick={() => void handleDeleteTemplate(tpl.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#64748B] hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {newTplOpen && !templatesSchemaPending ? (
                <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#E2E8F0] bg-white p-3 sm:grid-cols-6">
                  <input
                    type="text"
                    placeholder="Nombre (ej. Guardia)"
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    className="min-h-9 rounded-lg border border-[#E2E8F0] px-2.5 text-sm sm:col-span-2"
                  />
                  <input
                    type="time"
                    value={newTplStart}
                    onChange={(e) => setNewTplStart(e.target.value)}
                    className="min-h-9 rounded-lg border border-[#E2E8F0] px-2 text-sm tabular-nums"
                  />
                  <input
                    type="time"
                    value={newTplEnd}
                    onChange={(e) => setNewTplEnd(e.target.value)}
                    className="min-h-9 rounded-lg border border-[#E2E8F0] px-2 text-sm tabular-nums"
                  />
                  <input
                    type="number"
                    min={0}
                    max={240}
                    aria-label="Pausa comida (min)"
                    placeholder="Pausa (min)"
                    value={newTplBreakMinutes}
                    onChange={(e) => setNewTplBreakMinutes(e.target.value)}
                    className="min-h-9 rounded-lg border border-[#E2E8F0] px-2 text-sm tabular-nums"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      aria-label="Color de la plantilla"
                      value={newTplColor}
                      onChange={(e) => setNewTplColor(e.target.value)}
                      className="h-9 w-10 cursor-pointer rounded border border-[#E2E8F0] p-0.5"
                    />
                    <button
                      type="button"
                      disabled={tplBusy || !newTplName.trim()}
                      onClick={() => void handleCreateTemplate()}
                      className="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                    >
                      {tplBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Guardar'}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={paintBusy}
                  onClick={() => {
                    setPaintedDates(new Set());
                    setPaintMode(false);
                    setPaintFeedback(null);
                  }}
                  className="inline-flex min-h-10 items-center rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={paintBusy || paintedDates.size === 0 || !resolvedPaintCalendarId}
                  onClick={() => void handleSavePaintedShifts()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {paintBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {`Guardar ${paintedDates.size} ${paintedDates.size === 1 ? 'turno' : 'turnos'}`}
                </button>
              </div>
            </div>
          ) : null}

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

      {duplicateModalOpen && duplicatePreviewPlan ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="duplicate-week-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:pb-5">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />
            <div className="mb-4 flex items-center justify-between">
              <h2 id="duplicate-week-modal-title" className="text-base font-bold text-[#0F172A]">
                Duplicar semana anterior
              </h2>
              <button
                type="button"
                onClick={() => setDuplicateModalOpen(false)}
                aria-label="Cerrar"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mb-3 text-xs text-[#64748B]">
              Origen: <span className="font-semibold text-[#0F172A]">{duplicatePreviewPlan.sourceWeekStartDate}</span> a{' '}
              <span className="font-semibold text-[#0F172A]">{duplicatePreviewPlan.sourceWeekEndDate}</span>
              {' → '}Destino:{' '}
              <span className="font-semibold text-[#0F172A]">{duplicatePreviewPlan.targetWeekStartDate}</span>
            </p>

            {duplicatePreviewPlan.sourceOutsideLoadedRange ? (
              <div className="mb-4 space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p>
                  La semana anterior está fuera del mes cargado. Navega al mes anterior para verla y duplicarla completa.
                </p>
                <button
                  type="button"
                  onClick={handleGoToPreviousMonth}
                  className="inline-flex min-h-9 items-center rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
                >
                  Ir al mes anterior
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <p className="text-[#64748B]">A copiar</p>
                    <p className="text-lg font-bold tabular-nums text-[#0F172A]">
                      {duplicatePreviewPlan.toInsert.length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <p className="text-[#64748B]">Duplicados omitidos</p>
                    <p className="text-lg font-bold tabular-nums text-[#0F172A]">
                      {duplicatePreviewPlan.skippedDuplicatesCount}
                    </p>
                  </div>
                </div>

                {duplicatePreviewPlan.truncatedByLimitCount > 0 ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Se alcanzó el límite de 100 eventos; {duplicatePreviewPlan.truncatedByLimitCount} quedaron fuera de este lote.
                  </p>
                ) : null}

                {duplicatePreviewPlan.toInsert.length > 0 ? (
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-[#E2E8F0] p-2.5 text-xs">
                    {duplicatePreviewPlan.toInsert.slice(0, 8).map((item, idx) => {
                      const d = getLocalDateParts(new Date(item.start_time), timeZone).dateStr;
                      const startLbl = formatTimeInZone(item.start_time, timeZone);
                      const endLbl = formatTimeInZone(item.end_time, timeZone);
                      return (
                        <li
                          key={`${item.calendar_id}-${item.start_time}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-md bg-[#F8FAFC] px-2 py-1.5"
                        >
                          <span className="truncate font-medium text-[#0F172A]">{item.title}</span>
                          <span className="shrink-0 tabular-nums text-[#64748B]">
                            {d} · {startLbl}–{endLbl}
                          </span>
                        </li>
                      );
                    })}
                    {duplicatePreviewPlan.toInsert.length > 8 ? (
                      <li className="pt-1 text-center text-[11px] text-[#64748B]">
                        y {duplicatePreviewPlan.toInsert.length - 8} eventos más…
                      </li>
                    ) : null}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs text-[#64748B]">
                    No hay eventos nuevos para copiar en esta semana.
                  </p>
                )}
              </div>
            )}

            {duplicateError ? (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              >
                {duplicateError}
              </div>
            ) : null}

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDuplicateModalOpen(false)}
                disabled={duplicatingWeek}
                className="inline-flex min-h-10 items-center rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDuplicateWeek()}
                disabled={
                  duplicatingWeek ||
                  duplicatePreviewPlan.sourceOutsideLoadedRange ||
                  duplicatePreviewPlan.toInsert.length === 0
                }
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
              >
                {duplicatingWeek ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Confirmar duplicación
              </button>
            </div>
          </div>
        </div>
      ) : null}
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
    </section>
  );
}
