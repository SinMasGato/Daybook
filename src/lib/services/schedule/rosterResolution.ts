import { z } from 'zod';
import type { ShiftType } from '@/types/database';
import type { EmployeeRow } from '@/lib/services/organizationService';
import { matchesRosterWord, normalizeRosterKey } from '@/lib/rosterMatching';
import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';

export interface ScheduleEventItem {
  id: string;
  calendar_id: string | null;
  organization_id?: string | null;
  employee_id?: string | null;
  department_id?: string | null;
  title: string;
  start_time: string;
  end_time: string;
  break_minutes?: number | null;
  shift_type?: ShiftType | null;
  split_group_id?: string | null;
}

export interface RosterEmployeeCandidate {
  id: string;
  full_name: string;
  organization_id?: string | null;
  department_id?: string | null;
  legacy_calendar_id?: string | null;
  is_active?: boolean;
}

export interface RosterCalendarCandidate {
  id: string;
  name: string;
  organization_id?: string | null;
  color?: string;
}

/**
 * Encuentra eventos de trabajo dentro de la semana (`weekStartDate` .. +6 días)
 * que no pudieron vincularse a ningún empleado activo del cuadrante.
 */
export function findUnmatchedWorkEventsInWeek(params: {
  events: ScheduleEventItem[];
  employees: RosterEmployeeCandidate[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
  weekStartDate: string;
  timeZone: string;
}): ScheduleEventItem[] {
  const { events, employees, calendars, ownWorkCalendarIds, weekStartDate, timeZone } = params;
  const weekDateSet = new Set(
    Array.from({ length: 7 }, (_, i) => addDaysToIsoDate(weekStartDate, i)),
  );

  const unmatched: ScheduleEventItem[] = [];
  for (const ev of events) {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    const localDate = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    if (!weekDateSet.has(localDate)) {
      continue;
    }

    const isWorkEvent =
      ev.organization_id !== null ||
      (ev.calendar_id !== null && Boolean(ownWorkCalendarIds?.has(ev.calendar_id)));
    if (!isWorkEvent) {
      continue;
    }

    const resolvedId = resolveEventEmployeeId({
      event: ev,
      employees,
      calendars,
      ownWorkCalendarIds,
    });
    if (!resolvedId) {
      unmatched.push(ev);
    }
  }

  unmatched.sort((a, b) => {
    const diff = new Date(a.start_time).getTime() - new Date(b.start_time).getTime();
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  return unmatched;
}

/**
 * Determina si una fila del cuadrante semanal corresponde al usuario actual,
 * comprobando `user_id` o coincidencia por `rosterName`.
 */
export function isOwnMatrixEmployee(params: {
  employee: Pick<EmployeeRow, 'user_id' | 'full_name'>;
  userId?: string | null;
  rosterName?: string | null;
}): boolean {
  if (params.userId && params.employee.user_id && params.employee.user_id === params.userId) {
    return true;
  }
  if (params.rosterName && matchesRosterWord(params.employee.full_name, params.rosterName)) {
    return true;
  }
  return false;
}

/**
 * Resuelve el empleado correspondiente a un evento del cuadrante aplicando
 * aislamiento multi-tenant estricto y fail-closed ante ambigüedad:
 * 1) `event.employee_id` en `scopedEmployees`
 * 2) `emp.legacy_calendar_id === event.calendar_id` (único)
 * 3) `normalizeRosterKey(cal.name) === normalizeRosterKey(emp.full_name)` (único)
 * 4) `matchesRosterWord(event.title, emp.full_name)` (único)
 */
export function resolveEventEmployee<T extends RosterEmployeeCandidate>(params: {
  event: Pick<ScheduleEventItem, 'calendar_id' | 'employee_id' | 'title' | 'organization_id'>;
  employees: T[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
}): T | null {
  const { event, employees, calendars = [], ownWorkCalendarIds } = params;

  if (event.organization_id === null) {
    if (!ownWorkCalendarIds || !event.calendar_id || !ownWorkCalendarIds.has(event.calendar_id)) {
      return null;
    }

    const activeEmployees = employees.filter((emp) => emp.is_active !== false);

    // (1) Coincidencia exacta única por nombre del calendario propio de trabajo (fail-closed si >1)
    const cal = calendars.find((c) => c.id === event.calendar_id);
    if (cal) {
      const calKey = normalizeRosterKey(cal.name);
      if (calKey) {
        const nameMatches = activeEmployees.filter(
          (emp) => normalizeRosterKey(emp.full_name) === calKey,
        );
        if (nameMatches.length === 1) {
          return nameMatches[0];
        }
        if (nameMatches.length > 1) {
          return null;
        }
      }
    }

    // (2) Coincidencia única por palabra exacta en el título del evento (fail-closed si >1)
    if (event.title) {
      const titleMatches = activeEmployees.filter((emp) =>
        matchesRosterWord(event.title, emp.full_name),
      );
      if (titleMatches.length === 1) {
        return titleMatches[0];
      }
    }

    return null;
  }

  const scopedEmployees =
    typeof event.organization_id === 'string'
      ? employees.filter(
          (emp) =>
            emp.is_active !== false &&
            (!emp.organization_id || emp.organization_id === event.organization_id),
        )
      : employees.filter((emp) => emp.is_active !== false);

  const scopedCalendars =
    typeof event.organization_id === 'string'
      ? calendars.filter((cal) => cal.organization_id === event.organization_id)
      : calendars.filter((cal) => cal.organization_id !== null);

  // 1) Asignación explícita por employee_id
  if (event.employee_id) {
    return scopedEmployees.find((emp) => emp.id === event.employee_id) ?? null;
  }

  // 2) Calendario legado vinculado al empleado (fail-closed si hay >1 coincidencia)
  if (event.calendar_id) {
    const legacyMatches = scopedEmployees.filter(
      (emp) => emp.legacy_calendar_id === event.calendar_id,
    );
    if (legacyMatches.length === 1) {
      return legacyMatches[0];
    }
    if (legacyMatches.length > 1) {
      return null;
    }

    // 3) Coincidencia por nombre del calendario de la organización (fail-closed si hay >1)
    const cal = scopedCalendars.find((c) => c.id === event.calendar_id);
    if (cal) {
      const calKey = normalizeRosterKey(cal.name);
      if (calKey) {
        const nameMatches = scopedEmployees.filter(
          (emp) => normalizeRosterKey(emp.full_name) === calKey,
        );
        if (nameMatches.length === 1) {
          return nameMatches[0];
        }
        if (nameMatches.length > 1) {
          return null;
        }
      }
    }
  }

  // 4) Coincidencia por palabra completa en el título del evento (fail-closed si hay >1)
  if (event.title) {
    const titleMatches = scopedEmployees.filter((emp) =>
      matchesRosterWord(event.title, emp.full_name),
    );
    if (titleMatches.length === 1) {
      return titleMatches[0];
    }
  }

  return null;
}

/**
 * Devuelve únicamente el identificador del empleado resuelto para el evento.
 */
export function resolveEventEmployeeId<T extends RosterEmployeeCandidate>(params: {
  event: Pick<ScheduleEventItem, 'calendar_id' | 'employee_id' | 'title' | 'organization_id'>;
  employees: T[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
}): string | null {
  return resolveEventEmployee(params)?.id ?? null;
}


export function matchRosterEmployee<
  T extends Pick<EmployeeRow, 'id' | 'full_name' | 'legacy_calendar_id' | 'department_id'>,
>(personName: string, employees: T[], myRosterName?: string | null): T | null {
  const needle = normalizeRosterKey(personName);
  if (!needle) return null;

  const exact = employees.find((emp) => normalizeRosterKey(emp.full_name) === needle);
  if (exact) return exact;

  // Si coincide con el alias configurado en user_settings.roster_name, busca al empleado con ese alias o nombre.
  const myKey = myRosterName ? normalizeRosterKey(myRosterName) : '';
  if (myKey && (needle === myKey || needle.includes(myKey) || myKey.includes(needle))) {
    const aliasMatch = employees.find((emp) => {
      const empKey = normalizeRosterKey(emp.full_name);
      return empKey === myKey || empKey.includes(myKey) || myKey.includes(empKey);
    });
    if (aliasMatch) return aliasMatch;
  }

  const tokenMatch = employees.find((emp) => {
    const empKey = normalizeRosterKey(emp.full_name);
    return empKey.includes(needle) || needle.includes(empKey);
  });
  return tokenMatch ?? null;
}


export interface ClassifiedCalendarScopes<T> {
  ownWorkCalendars: T[];
  ownPersonalCalendars: T[];
  orgCalendars: T[];
  workCalendars: T[];
  personalCalendars: T[];
}

/**
 * Separa estrictamente los calendarios de organización, trabajo propio y personal propio.
 * Evita mezclar calendarios propios con category='work' dentro de Personal.
 */
export function classifyCalendarScopes<
  T extends { organization_id?: string | null; user_id: string; category: string },
>(
  calendars: T[],
  userId: string,
  activeOrgId: string | null,
): ClassifiedCalendarScopes<T> {
  const ownWorkCalendars = calendars.filter(
    (c) => !c.organization_id && c.user_id === userId && c.category === 'work',
  );
  const ownPersonalCalendars = calendars.filter(
    (c) => !c.organization_id && c.user_id === userId && c.category !== 'work',
  );
  const orgCalendars = activeOrgId
    ? calendars.filter((c) => c.organization_id === activeOrgId)
    : [];

  return {
    ownWorkCalendars,
    ownPersonalCalendars,
    orgCalendars,
    workCalendars: [...orgCalendars, ...ownWorkCalendars],
    personalCalendars: ownPersonalCalendars,
  };
}

export type BulkMovePayload =
  | {
      calendar_id: string;
      organization_id: null;
      employee_id: null;
      department_id: null;
      split_group_id: null;
    }
  | {
      calendar_id: string;
      organization_id: string;
    };

/**
 * Construye el payload seguro para mover eventos en lote a otro calendario.
 * Al pasar a un calendario propio (sin organization_id), limpia los vínculos de empresa.
 */
export function buildBulkMovePayload(targetCalendar: {
  id: string;
  organization_id?: string | null;
}): BulkMovePayload {
  if (!targetCalendar.organization_id) {
    return {
      calendar_id: targetCalendar.id,
      organization_id: null,
      employee_id: null,
      department_id: null,
      split_group_id: null,
    };
  }
  return {
    calendar_id: targetCalendar.id,
    organization_id: targetCalendar.organization_id,
  };
}

/**
 * Determina si un turno cruza la medianoche en la zona horaria indicada.
 */

export const linkUnmatchedWorkEventsSchema = z.object({
  organizationId: z.string().uuid(),
  employeeId: z.string().uuid(),
  eventIds: z.array(z.string().uuid()).min(1).max(200),
  linkLegacyCalendar: z.boolean().optional().default(true),
});

export type LinkUnmatchedWorkEventsInput = z.infer<typeof linkUnmatchedWorkEventsSchema>;

export interface UnmatchedLinkPlan {
  validEventIds: string[];
  employeeId: string;
  departmentId: string | null;
  legacyCalendarIdToAssign: string | null;
}

/**
 * Construye un plan seguro para vincular eventos de trabajo desvinculados
 * a un empleado activo dentro de la misma organización.
 */
export function buildUnmatchedLinkPlan(params: {
  organizationId: string;
  employeeId: string;
  eventIds: string[];
  events: ScheduleEventItem[];
  employees: RosterEmployeeCandidate[];
  calendars?: RosterCalendarCandidate[];
  linkLegacyCalendar?: boolean;
}): { ok: true; data: UnmatchedLinkPlan } | { ok: false; error: string } {
  const parsed = linkUnmatchedWorkEventsSchema.safeParse({
    organizationId: params.organizationId,
    employeeId: params.employeeId,
    eventIds: params.eventIds,
    linkLegacyCalendar: params.linkLegacyCalendar,
  });
  if (!parsed.success) {
    return { ok: false, error: 'Datos de vinculación inválidos.' };
  }

  const { organizationId, employeeId, eventIds, linkLegacyCalendar } = parsed.data;
  const targetEmployee = params.employees.find(
    (emp) =>
      emp.id === employeeId &&
      emp.is_active !== false &&
      emp.organization_id === organizationId,
  );
  if (!targetEmployee) {
    return { ok: false, error: 'El empleado seleccionado no está activo en esta organización.' };
  }

  const requestedIds = new Set(eventIds);
  const matchedEvents = params.events.filter(
    (ev) => requestedIds.has(ev.id) && ev.organization_id === organizationId,
  );
  if (matchedEvents.length === 0) {
    return { ok: false, error: 'No se encontraron eventos de organización válidos para vincular.' };
  }

  let legacyCalendarIdToAssign: string | null = null;
  if (linkLegacyCalendar && targetEmployee.legacy_calendar_id == null) {
    const calendarIds = new Set(
      matchedEvents
        .map((ev) => ev.calendar_id)
        .filter((cid): cid is string => typeof cid === 'string' && cid.length > 0),
    );
    if (calendarIds.size === 1) {
      const [sourceCalendarId] = Array.from(calendarIds);
      const belongsToOrg = (params.calendars ?? []).some(
        (cal) => cal.id === sourceCalendarId && cal.organization_id === organizationId,
      );
      const usedByOtherEmployee = params.employees.some(
        (emp) => emp.id !== targetEmployee.id && emp.legacy_calendar_id === sourceCalendarId,
      );
      if (belongsToOrg && !usedByOtherEmployee) {
        legacyCalendarIdToAssign = sourceCalendarId;
      }
    }
  }

  return {
    ok: true,
    data: {
      validEventIds: matchedEvents.map((ev) => ev.id),
      employeeId: targetEmployee.id,
      departmentId: targetEmployee.department_id ?? null,
      legacyCalendarIdToAssign,
    },
  };
}

