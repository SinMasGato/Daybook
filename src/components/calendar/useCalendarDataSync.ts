import { useMemo } from 'react';
import {
  classifyCalendarScopes,
  isOwnMatrixEmployee,
  resolveEventEmployeeId,
} from '@/lib/services/scheduleService';
import type { EmployeeRow, OrganizationWithRole } from '@/lib/services/organizationService';
import { getLocalDateParts } from '@/lib/time';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Omit<Database['public']['Tables']['events']['Row'], 'created_at'> & {
  created_at?: string;
};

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
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

interface UseCalendarDataSyncParams {
  calendars: CalendarRow[];
  events: EventRow[];
  employees: EmployeeRow[];
  organizations: OrganizationWithRole[];
  userId: string;
  rosterName: string | null;
  activeOrgId: string | null;
  scope: 'all' | 'org' | 'personal';
  canManage: boolean;
  visibleCalendarIds: Set<string>;
  selectedDeptId: string;
  selectedEmployeeId: string;
  employeeSearch: string;
  anchorDate: string;
  timeZone: string;
}

/**
 * Hook puro memoizado que sincroniza la clasificación de calendarios,
 * empleados filtrados, eventos visibles y fechas de la semana activa.
 */
export function useCalendarDataSync({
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
}: UseCalendarDataSyncParams) {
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
    () =>
      Boolean(
        activeOrgId && organizations.find((o) => o.id === activeOrgId)?.mode === 'coworker_group',
      ),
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

  const bulkMoveTargetCalendars = useMemo(
    () =>
      canManage
        ? [...workCalendars, ...ownPersonalCalendars]
        : [...ownWorkCalendars, ...ownPersonalCalendars],
    [canManage, workCalendars, ownWorkCalendars, ownPersonalCalendars],
  );

  const filteredOrgEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (selectedDeptId === 'none' && emp.department_id) return false;
      if (
        selectedDeptId !== 'all' &&
        selectedDeptId !== 'none' &&
        emp.department_id !== selectedDeptId
      ) {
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

  return {
    calendarMap,
    ownWorkCalendars,
    ownPersonalCalendars,
    orgCalendars,
    workCalendars,
    personalCalendars,
    ownWorkCalIds,
    ownPersonalCalIds,
    isCoworkerGroup,
    visibleScopeWorkCalendars,
    currentScopeCalendars,
    selectableModalCalendars,
    bulkMoveTargetCalendars,
    filteredOrgEmployees,
    scopedEmployeesForMatrix,
    filteredEvents,
    eventsByDate,
    weekDates,
    ownWeekWorkEvents,
  };
}
