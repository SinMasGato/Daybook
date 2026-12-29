import { z } from 'zod';
import type { ShiftType } from '@/types/database';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import { matchesRosterWord, normalizeRosterKey } from '@/lib/rosterMatching';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import {
  MAX_DUPLICATE_WEEK_EVENTS,
  eventFormSchema,
  weeklyRecurrenceSchema,
  type EventFormInput,
} from '@/lib/validation/calendar';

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

/**
 * Calcula los minutos netos de un turno restando la pausa de comida (`breakMinutes`),
 * acotados a un mínimo de 0.
 */
export function computeNetShiftMinutes(
  startIso: string,
  endIso: string,
  breakMinutes?: number | null,
): number {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  const gross = Math.round((endMs - startMs) / 60_000);
  const safeBreak =
    typeof breakMinutes === 'number' && Number.isFinite(breakMinutes) && breakMinutes > 0
      ? Math.min(240, Math.trunc(breakMinutes))
      : 0;
  return Math.max(0, gross - safeBreak);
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

export interface DayShiftBlock {
  employeeId: string;
  localDate: string;
  segments: ScheduleEventItem[];
  workdayStartMs: number;
  workdayEndMs: number;
  totalMinutes: number;
  grossMinutes?: number;
  breakMinutes?: number;
  nightMinutes: number;
  isSplit: boolean;
  isNight: boolean;
  matrixCode: string;
  displayLabel: string;
}

export const MIN_REST_MINUTES = 720;
export const ALLOWED_MIN_REST_HOURS = [11, 12, 14] as const;
export type MinRestHours = (typeof ALLOWED_MIN_REST_HOURS)[number];

export interface RestViolationAlert {
  employeeId: string;
  previousDate: string;
  nextDate: string;
  restMinutes: number;
  deficitMinutes: number;
  severity: 'warning' | 'critical';
  minRestHours?: number;
}

export interface WeeklyHoursAlert {
  employeeId: string;
  weekStartDate: string;
  totalMinutes: number;
  excessMinutes: number;
}

export interface WeeklyMatrixRow {
  employee: EmployeeRow;
  department: DepartmentRow | null;
  days: Record<string, DayShiftBlock | null>;
  totalMinutes: number;
  restAlerts: RestViolationAlert[];
  weeklyAlert: WeeklyHoursAlert | null;
}

const hourMinuteFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getHourMinuteFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = hourMinuteFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    hourMinuteFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getLocalHourAndMinute(ms: number, timeZone: string): { hour: number; minute: number } {
  const raw = getHourMinuteFormatter(timeZone).format(new Date(ms));
  const normalized = raw.startsWith('24:') ? `00:${raw.slice(3)}` : raw;
  const [hourStr, minuteStr] = normalized.split(':');
  return {
    hour: Number(hourStr ?? 0),
    minute: Number(minuteStr ?? 0),
  };
}

function isNightHour(hour: number, nightStartHour: number, nightEndHour: number): boolean {
  if (nightStartHour === nightEndHour) return false;
  if (nightStartHour > nightEndHour) {
    return hour >= nightStartHour || hour < nightEndHour;
  }
  return hour >= nightStartHour && hour < nightEndHour;
}

/**
 * Calcula los minutos reales que caen dentro de la franja nocturna [nightStartHour, nightEndHour)
 * en epoch ms reales (seguro ante cambios de hora DST).
 */
export function calculateNightMinutes(
  startIso: string,
  endIso: string,
  timeZone = 'Europe/Madrid',
  nightStartHour = 22,
  nightEndHour = 6,
): number {
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }

  const totalMinutes = Math.floor((endMs - startMs) / 60000);
  if (totalMinutes <= 0) return 0;

  let nightMinutes = 0;
  for (let i = 0; i < totalMinutes; i += 1) {
    const sampleMs = startMs + i * 60000;
    const { hour } = getLocalHourAndMinute(sampleMs, timeZone);
    if (isNightHour(hour, nightStartHour, nightEndHour)) {
      nightMinutes += 1;
    }
  }

  return nightMinutes;
}

function formatCompactHour(timeStr: string): string {
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr ?? 0);
  if (mStr === '00') {
    return String(h);
  }
  return `${h}:${mStr}`;
}

/**
 * Agrupa los eventos de turno por (empleado, fecha local).
 * Soporta turnos simples, turnos partidos y turnos nocturnos.
 */
export function groupEmployeeDayShifts(
  events: ScheduleEventItem[],
  timeZone = 'Europe/Madrid',
): DayShiftBlock[] {
  const grouped = new Map<
    string,
    { employeeId: string; localDate: string; segments: Array<ScheduleEventItem & { startMs: number; endMs: number }> }
  >();

  for (const event of events) {
    const startMs = new Date(event.start_time).getTime();
    const endMs = new Date(event.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    const employeeId = event.employee_id ?? event.calendar_id ?? 'unassigned';
    const localDate = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    const key = `${employeeId}__${localDate}`;

    const entry = grouped.get(key) ?? { employeeId, localDate, segments: [] };
    entry.segments.push({ ...event, startMs, endMs });
    grouped.set(key, entry);
  }

  const blocks: DayShiftBlock[] = [];

  for (const entry of grouped.values()) {
    entry.segments.sort((a, b) => a.startMs - b.startMs);

    const workdayStartMs = entry.segments[0].startMs;
    const workdayEndMs = entry.segments[entry.segments.length - 1].endMs;

    let grossMinutes = 0;
    let breakMinutes = 0;
    let nightMinutes = 0;
    const segmentLabels: string[] = [];

    for (const seg of entry.segments) {
      grossMinutes += Math.floor((seg.endMs - seg.startMs) / 60000);
      const segBreak =
        typeof seg.break_minutes === 'number' &&
        Number.isFinite(seg.break_minutes) &&
        seg.break_minutes > 0
          ? Math.min(240, Math.trunc(seg.break_minutes))
          : 0;
      breakMinutes += segBreak;
      nightMinutes += calculateNightMinutes(seg.start_time, seg.end_time, timeZone);
      const startLabel = formatTimeInZone(seg.start_time, timeZone);
      const endLabel = formatTimeInZone(seg.end_time, timeZone);
      segmentLabels.push(`${startLabel}-${endLabel}`);
    }
    const totalMinutes = Math.max(0, grossMinutes - breakMinutes);

    const firstSplitGroup = entry.segments[0].split_group_id;
    const sharedSplitGroup =
      Boolean(firstSplitGroup) &&
      entry.segments.every((seg) => seg.split_group_id === firstSplitGroup);

    const isSplit =
      entry.segments.length > 1 &&
      (sharedSplitGroup ||
        entry.segments.some((seg) => seg.shift_type === 'split') ||
        entry.segments.length > 1);

    const isNight =
      entry.segments.some((seg) => seg.shift_type === 'night') || nightMinutes > 0;

    let matrixCode: string;
    if (isSplit) {
      matrixCode = 'P';
    } else if (isNight) {
      matrixCode = 'N';
    } else {
      const startStr = formatTimeInZone(entry.segments[0].start_time, timeZone);
      const endStr = formatTimeInZone(entry.segments[0].end_time, timeZone);
      matrixCode = `${formatCompactHour(startStr)}-${formatCompactHour(endStr)}`;
    }

    const durationLabel = formatDurationMinutesCompact(totalMinutes);
    const displayLabel = `${segmentLabels.join(' / ')} · ${durationLabel}`;

    blocks.push({
      employeeId: entry.employeeId,
      localDate: entry.localDate,
      segments: entry.segments,
      workdayStartMs,
      workdayEndMs,
      totalMinutes,
      grossMinutes,
      breakMinutes,
      nightMinutes,
      isSplit,
      isNight,
      matrixCode,
      displayLabel,
    });
  }

  blocks.sort((a, b) => {
    if (a.employeeId !== b.employeeId) return a.employeeId.localeCompare(b.employeeId);
    return a.workdayStartMs - b.workdayStartMs;
  });

  return blocks;
}

/**
 * Evalúa el cumplimiento del descanso mínimo entre jornadas agregadas consecutivas (por defecto 12h = 720m).
 * Las pausas intradiarias de un turno partido no generan falsos positivos.
 */
export function evaluateRestCompliance(
  blocks: DayShiftBlock[],
  minRestMinutes = 720,
): RestViolationAlert[] {
  const byEmployee = new Map<string, DayShiftBlock[]>();
  for (const block of blocks) {
    const list = byEmployee.get(block.employeeId) ?? [];
    list.push(block);
    byEmployee.set(block.employeeId, list);
  }

  const alerts: RestViolationAlert[] = [];

  for (const [employeeId, employeeBlocks] of byEmployee.entries()) {
    const sorted = [...employeeBlocks].sort((a, b) => a.workdayStartMs - b.workdayStartMs);
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const prev = sorted[i];
      const next = sorted[i + 1];
      const restMinutes = Math.floor((next.workdayStartMs - prev.workdayEndMs) / 60000);
      if (restMinutes < minRestMinutes) {
        alerts.push({
          employeeId,
          previousDate: prev.localDate,
          nextDate: next.localDate,
          restMinutes,
          deficitMinutes: minRestMinutes - restMinutes,
          severity: restMinutes < 600 ? 'critical' : 'warning',
        });
      }
    }
  }

  return alerts;
}

/**
 * Evalúa qué empleados superan el límite semanal de minutos planificados (por defecto 40h = 2400m).
 */
export function evaluateWeeklyHoursCompliance(
  blocks: DayShiftBlock[],
  weekStartDate: string,
  maxWeeklyMinutes = 2400,
): WeeklyHoursAlert[] {
  const weekEndDate = addDaysToIsoDate(weekStartDate, 6);
  const minutesByEmployee = new Map<string, number>();

  for (const block of blocks) {
    if (block.localDate < weekStartDate || block.localDate > weekEndDate) continue;
    minutesByEmployee.set(
      block.employeeId,
      (minutesByEmployee.get(block.employeeId) ?? 0) + block.totalMinutes,
    );
  }

  const alerts: WeeklyHoursAlert[] = [];
  for (const [employeeId, totalMinutes] of minutesByEmployee.entries()) {
    if (totalMinutes > maxWeeklyMinutes) {
      alerts.push({
        employeeId,
        weekStartDate,
        totalMinutes,
        excessMinutes: totalMinutes - maxWeeklyMinutes,
      });
    }
  }

  return alerts;
}

/**
 * Construye las filas de la matriz semanal agrupables por departamento.
 */
export function buildWeeklyScheduleMatrix(params: {
  employees: EmployeeRow[];
  departments: DepartmentRow[];
  events: ScheduleEventItem[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
  weekStartDate: string;
  timeZone?: string;
  minRestMinutes?: number;
}): WeeklyMatrixRow[] {
  const timeZone = params.timeZone ?? 'Europe/Madrid';
  const effectiveMinRest =
    typeof params.minRestMinutes === 'number' &&
    Number.isFinite(params.minRestMinutes) &&
    params.minRestMinutes > 0
      ? Math.trunc(params.minRestMinutes)
      : MIN_REST_MINUTES;
  const weekDates = Array.from({ length: 7 }, (_, i) =>
    addDaysToIsoDate(params.weekStartDate, i),
  );
  const weekEndDate = addDaysToIsoDate(params.weekStartDate, 6);
  const activeEmployees = params.employees.filter((emp) => emp.is_active !== false);

  const deptById = new Map<string, DepartmentRow>();
  for (const dept of params.departments) {
    deptById.set(dept.id, dept);
  }

  const normalizedEvents: ScheduleEventItem[] = [];
  for (const ev of params.events) {
    const resolvedEmpId = resolveEventEmployeeId({
      event: ev,
      employees: activeEmployees,
      calendars: params.calendars,
      ownWorkCalendarIds: params.ownWorkCalendarIds,
    });
    if (resolvedEmpId) {
      normalizedEvents.push({ ...ev, employee_id: resolvedEmpId });
    }
  }

  const blocks = groupEmployeeDayShifts(normalizedEvents, timeZone);
  const restAlertsAll = evaluateRestCompliance(blocks, effectiveMinRest);
  const weeklyAlertsAll = evaluateWeeklyHoursCompliance(blocks, params.weekStartDate);

  const restByEmp = new Map<string, RestViolationAlert[]>();
  for (const alert of restAlertsAll) {
    if (alert.nextDate < params.weekStartDate || alert.nextDate > weekEndDate) {
      continue;
    }
    const list = restByEmp.get(alert.employeeId) ?? [];
    list.push(alert);
    restByEmp.set(alert.employeeId, list);
  }

  const weeklyByEmp = new Map<string, WeeklyHoursAlert>();
  for (const alert of weeklyAlertsAll) {
    weeklyByEmp.set(alert.employeeId, alert);
  }

  const blockByEmpDate = new Map<string, DayShiftBlock>();
  for (const block of blocks) {
    blockByEmpDate.set(`${block.employeeId}__${block.localDate}`, block);
  }

  return activeEmployees.map((employee) => {
    const days: Record<string, DayShiftBlock | null> = {};
    let totalMinutes = 0;

    for (const dateStr of weekDates) {
      const block = blockByEmpDate.get(`${employee.id}__${dateStr}`) ?? null;
      days[dateStr] = block;
      if (block) {
        totalMinutes += block.totalMinutes;
      }
    }

    const department = employee.department_id
      ? (deptById.get(employee.department_id) ?? null)
      : null;

    return {
      employee,
      department,
      days,
      totalMinutes,
      restAlerts: restByEmp.get(employee.id) ?? [],
      weeklyAlert: weeklyByEmp.get(employee.id) ?? null,
    };
  });
}

/**
 * Empareja el nombre detectado en una captura del cuadrante con el empleado correspondiente,
 * ignorando tildes, mayúsculas y espacios repetidos. Prioriza coincidencia exacta y luego por palabra/subcadena.
 */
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

export interface WeeklyWorkCardSummary {
  plannedMinutesThisWeek: number;
  weeklyTargetMinutes: number;
  nextDayOffDate: string | null;
}

/**
 * Calcula las horas laborales propias de la semana actual (Lunes..Domingo en `timeZone`)
 * y el primer día libre (`YYYY-MM-DD`) dentro de los próximos 15 días [hoy..hoy+14].
 */
export function computeWeeklyWorkCardSummary(params: {
  events: Array<{
    employee_id?: string | null;
    title: string;
    start_time: string;
    end_time: string;
    break_minutes?: number | null;
    organization_id?: string | null;
  }>;
  myEmployeeIds: Set<string>;
  myRosterName?: string | null;
  now: Date;
  timeZone?: string;
  weeklyTargetMinutes?: number;
}): WeeklyWorkCardSummary {
  const timeZone = params.timeZone ?? 'Europe/Madrid';
  const weeklyTargetMinutes = params.weeklyTargetMinutes ?? 2400;
  const todayStr = getLocalDateParts(params.now, timeZone).dateStr;

  const [y, m, d] = todayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = dt.getUTCDay();
  const offsetToMonday = weekday === 0 ? -6 : 1 - weekday;
  const weekStartStr = addDaysToIsoDate(todayStr, offsetToMonday);
  const weekEndStr = addDaysToIsoDate(weekStartStr, 6);

  const normalizedAlias = params.myRosterName ? normalizeRosterKey(params.myRosterName) : '';
  const workDaysSet = new Set<string>();
  let plannedMinutesThisWeek = 0;

  for (const ev of params.events) {
    const isMyEmployee = Boolean(ev.employee_id && params.myEmployeeIds.has(ev.employee_id));
    const isMyAlias =
      !isMyEmployee &&
      Boolean(normalizedAlias) &&
      normalizeRosterKey(ev.title).includes(normalizedAlias);

    if (!isMyEmployee && !isMyAlias) continue;

    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const eventDateStr = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    workDaysSet.add(eventDateStr);

    if (eventDateStr >= weekStartStr && eventDateStr <= weekEndStr) {
      plannedMinutesThisWeek += computeNetShiftMinutes(
        ev.start_time,
        ev.end_time,
        ev.break_minutes,
      );
    }
  }

  let nextDayOffDate: string | null = null;
  for (let i = 0; i <= 14; i += 1) {
    const candidate = addDaysToIsoDate(todayStr, i);
    if (!workDaysSet.has(candidate)) {
      nextDayOffDate = candidate;
      break;
    }
  }

  return {
    plannedMinutesThisWeek,
    weeklyTargetMinutes,
    nextDayOffDate,
  };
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
export function isOvernightShiftInZone(params: {
  startIso: string;
  endIso: string;
  timeZone?: string;
}): boolean {
  const { startIso, endIso, timeZone = 'Europe/Madrid' } = params;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return false;
  }
  const startDate = getLocalDateParts(new Date(startMs), timeZone).dateStr;
  const endDate = getLocalDateParts(new Date(endMs), timeZone).dateStr;
  return endDate > startDate;
}

export interface ShiftPeriodInfo {
  label: 'Mañana' | 'Tarde' | 'Noche' | 'Partido';
  hoursText: string;
  isOvernight?: boolean;
}

export type MatrixDayComparisonKind = 'bothOff' | 'overlap' | 'diff';

export interface MatrixDayComparison {
  dateStr: string;
  kind: MatrixDayComparisonKind;
  overlapMinutes: number;
  overlapRangeLabel: string | null;
}

export interface MatrixEmployeeComparisonResult {
  ownEmployeeId: string;
  compareEmployeeId: string;
  days: Record<string, MatrixDayComparison>;
  bothOffDates: string[];
  overlapDates: string[];
  totalOverlapMinutes: number;
}

/**
 * Compara la fila propia del cuadrante contra la fila de un compañero seleccionado
 * en los 7 días de `weekDates`, detectando días libres en común y solapamientos horarios.
 */
export function compareMatrixEmployeeRows(params: {
  ownRow: WeeklyMatrixRow;
  compareRow: WeeklyMatrixRow;
  weekDates: string[];
  timeZone: string;
}): MatrixEmployeeComparisonResult {
  const { ownRow, compareRow, weekDates, timeZone } = params;
  const days: Record<string, MatrixDayComparison> = {};
  const bothOffDates: string[] = [];
  const overlapDates: string[] = [];
  let totalOverlapMinutes = 0;

  for (const dateStr of weekDates) {
    const ownBlock = ownRow.days[dateStr] ?? null;
    const compareBlock = compareRow.days[dateStr] ?? null;

    if (!ownBlock && !compareBlock) {
      days[dateStr] = {
        dateStr,
        kind: 'bothOff',
        overlapMinutes: 0,
        overlapRangeLabel: null,
      };
      bothOffDates.push(dateStr);
      continue;
    }

    if (ownBlock && compareBlock) {
      let dayOverlapMinutes = 0;
      let firstOverlapStartMs: number | null = null;
      let firstOverlapEndMs: number | null = null;

      for (const segOwn of ownBlock.segments) {
        const ownStart = Date.parse(segOwn.start_time);
        const ownEnd = Date.parse(segOwn.end_time);
        if (!Number.isFinite(ownStart) || !Number.isFinite(ownEnd) || ownEnd <= ownStart) {
          continue;
        }
        for (const segComp of compareBlock.segments) {
          const compStart = Date.parse(segComp.start_time);
          const compEnd = Date.parse(segComp.end_time);
          if (!Number.isFinite(compStart) || !Number.isFinite(compEnd) || compEnd <= compStart) {
            continue;
          }
          const interStart = Math.max(ownStart, compStart);
          const interEnd = Math.min(ownEnd, compEnd);
          if (interEnd > interStart) {
            dayOverlapMinutes += Math.round((interEnd - interStart) / 60_000);
            if (firstOverlapStartMs === null || interStart < firstOverlapStartMs) {
              firstOverlapStartMs = interStart;
              firstOverlapEndMs = interEnd;
            }
          }
        }
      }

      if (dayOverlapMinutes > 0 && firstOverlapStartMs !== null && firstOverlapEndMs !== null) {
        const startLabel = formatTimeInZone(new Date(firstOverlapStartMs).toISOString(), timeZone);
        const endLabel = formatTimeInZone(new Date(firstOverlapEndMs).toISOString(), timeZone);
        days[dateStr] = {
          dateStr,
          kind: 'overlap',
          overlapMinutes: dayOverlapMinutes,
          overlapRangeLabel: `${startLabel}–${endLabel}`,
        };
        overlapDates.push(dateStr);
        totalOverlapMinutes += dayOverlapMinutes;
        continue;
      }
    }

    days[dateStr] = {
      dateStr,
      kind: 'diff',
      overlapMinutes: 0,
      overlapRangeLabel: null,
    };
  }

  return {
    ownEmployeeId: ownRow.employee.id,
    compareEmployeeId: compareRow.employee.id,
    days,
    bothOffDates,
    overlapDates,
    totalOverlapMinutes,
  };
}

/**
 * Clasifica un bloque de turno diario en una etiqueta legible en español
 * (`Mañana`, `Tarde`, `Noche` o `Partido`) junto con su rango horario exacto.
 */
export function getShiftPeriodInfo(
  block: DayShiftBlock,
  timeZone = 'Europe/Madrid',
): ShiftPeriodInfo {
  const hoursText = block.segments
    .map(
      (seg) =>
        `${formatTimeInZone(seg.start_time, timeZone)}-${formatTimeInZone(seg.end_time, timeZone)}`,
    )
    .join(' / ');

  if (block.isSplit) {
    return { label: 'Partido', hoursText };
  }
  if (block.isNight) {
    return { label: 'Noche', hoursText };
  }

  const startTimeStr = getLocalDateParts(new Date(block.workdayStartMs), timeZone).timeStr;
  const startHour = Number(startTimeStr.split(':')[0] ?? 0);

  if (startHour < 14) {
    return { label: 'Mañana', hoursText };
  }
  if (startHour < 20) {
    return { label: 'Tarde', hoursText };
  }
  return { label: 'Noche', hoursText };
}

function dateTimePartsToUtcEpochMinutes(dateStr: string, timeStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d, hh, mm, 0, 0) / 60_000);
}

/**
 * Convierte una fecha (`YYYY-MM-DD`) y hora (`HH:MM`) en una zona IANA a ISO UTC,
 * ajustando iterativamente el offset real para preservar la hora local frente a DST.
 */
export function localDateTimeInZoneToIso(
  dateStr: string,
  timeStr: string,
  timeZone: string,
): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  let guessMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  const desiredEpochMin = dateTimePartsToUtcEpochMinutes(dateStr, timeStr);

  for (let i = 0; i < 3; i += 1) {
    const obs = getLocalDateParts(new Date(guessMs), timeZone);
    const observedEpochMin = dateTimePartsToUtcEpochMinutes(obs.dateStr, obs.timeStr);
    const diffMin = desiredEpochMin - observedEpochMin;
    if (diffMin === 0) {
      return new Date(guessMs).toISOString();
    }
    guessMs += diffMin * 60_000;
  }

  return new Date(guessMs).toISOString();
}

/**
 * Desplaza un timestamp ISO `days` días calendario en `timeZone`,
 * preservando la hora local (`HH:MM`) ante transiciones DST.
 */
export function shiftIsoByDaysInZone(
  isoString: string,
  days: number,
  timeZone: string,
): string {
  const parts = getLocalDateParts(new Date(isoString), timeZone);
  const shiftedDate = addDaysToIsoDate(parts.dateStr, days);
  return localDateTimeInZoneToIso(shiftedDate, parts.timeStr, timeZone);
}

function shiftRangeByDaysInZone(
  startIso: string,
  endIso: string,
  days: number,
  timeZone: string,
): { start_time: string; end_time: string } {
  const origDurationMs = Math.max(60_000, new Date(endIso).getTime() - new Date(startIso).getTime());
  const start_time = shiftIsoByDaysInZone(startIso, days, timeZone);
  let end_time = shiftIsoByDaysInZone(endIso, days, timeZone);
  if (new Date(end_time).getTime() <= new Date(start_time).getTime()) {
    end_time = new Date(new Date(start_time).getTime() + origDurationMs).toISOString();
  }
  return { start_time, end_time };
}

export interface DuplicateWeekCalendarCandidate {
  id: string;
  user_id: string;
  organization_id?: string | null;
}

export interface DuplicateWeekEventCandidate extends ScheduleEventItem {
  user_id?: string;
  notes?: string | null;
}

export interface DuplicateWeekInsertPayload {
  user_id: string;
  organization_id: string | null;
  calendar_id: string;
  employee_id: string | null;
  department_id: string | null;
  shift_type: ShiftType;
  split_group_id: string | null;
  title: string;
  notes: string | null;
  start_time: string;
  end_time: string;
}

export interface DuplicateWeekPreviewPlan {
  sourceWeekStartDate: string;
  sourceWeekEndDate: string;
  targetWeekStartDate: string;
  sourceOutsideLoadedRange: boolean;
  totalSourceEvents: number;
  toInsert: DuplicateWeekInsertPayload[];
  skippedDuplicatesCount: number;
  truncatedByLimitCount: number;
}

function makeDuplicateEventKey(
  calendarId: string,
  startIso: string,
  endIso: string,
  title: string,
  timeZone: string,
): string {
  const startParts = getLocalDateParts(new Date(startIso), timeZone);
  const endParts = getLocalDateParts(new Date(endIso), timeZone);
  return `${calendarId}|${startParts.dateStr}|${startParts.timeStr}|${endParts.dateStr}|${endParts.timeStr}|${title.trim().toLowerCase()}`;
}

/**
 * Construye el plan seguro para duplicar los eventos/turnos de la semana anterior
 * hacia `targetWeekStartDate`, respetando ámbito, permisos, rango cargado y DST.
 */
export function buildDuplicatePreviousWeekPlan(params: {
  events: DuplicateWeekEventCandidate[];
  calendars: DuplicateWeekCalendarCandidate[];
  targetWeekStartDate: string;
  timeZone: string;
  scope: 'all' | 'org' | 'personal';
  activeOrgId: string | null;
  userId: string;
  canManage: boolean;
  isCoworkerGroup: boolean;
  loadedRange?: { start: string; end: string };
  maxEvents?: number;
}): DuplicateWeekPreviewPlan {
  const {
    events,
    calendars,
    targetWeekStartDate,
    timeZone,
    scope,
    activeOrgId,
    userId,
    canManage,
    isCoworkerGroup,
    loadedRange,
    maxEvents,
  } = params;

  const sourceWeekStartDate = addDaysToIsoDate(targetWeekStartDate, -7);
  const sourceWeekEndDate = addDaysToIsoDate(targetWeekStartDate, -1);
  const targetWeekEndDate = addDaysToIsoDate(targetWeekStartDate, 6);

  if (loadedRange && sourceWeekStartDate < loadedRange.start) {
    return {
      sourceWeekStartDate,
      sourceWeekEndDate,
      targetWeekStartDate,
      sourceOutsideLoadedRange: true,
      totalSourceEvents: 0,
      toInsert: [],
      skippedDuplicatesCount: 0,
      truncatedByLimitCount: 0,
    };
  }

  const editableCalendars = new Map<string, DuplicateWeekCalendarCandidate>();
  for (const cal of calendars) {
    const isOrg = Boolean(cal.organization_id);
    if (isOrg) {
      if (scope === 'personal') continue;
      if (activeOrgId && cal.organization_id !== activeOrgId) continue;
      if (!canManage && !isCoworkerGroup && cal.user_id !== userId) continue;
      editableCalendars.set(cal.id, cal);
    } else {
      if (scope === 'org') continue;
      if (cal.user_id !== userId) continue;
      editableCalendars.set(cal.id, cal);
    }
  }

  const seenKeys = new Set<string>();
  const sourceEvents: DuplicateWeekEventCandidate[] = [];

  for (const ev of events) {
    if (!ev.calendar_id || !editableCalendars.has(ev.calendar_id)) continue;
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

    const startDate = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    if (startDate >= targetWeekStartDate && startDate <= targetWeekEndDate) {
      seenKeys.add(makeDuplicateEventKey(ev.calendar_id, ev.start_time, ev.end_time, ev.title, timeZone));
    } else if (startDate >= sourceWeekStartDate && startDate <= sourceWeekEndDate) {
      sourceEvents.push(ev);
    }
  }

  sourceEvents.sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

  const limit = Math.min(Math.max(1, maxEvents ?? MAX_DUPLICATE_WEEK_EVENTS), MAX_DUPLICATE_WEEK_EVENTS);
  const splitGroupMap = new Map<string, string>();
  const toInsert: DuplicateWeekInsertPayload[] = [];
  let skippedDuplicatesCount = 0;
  let truncatedByLimitCount = 0;

  for (const ev of sourceEvents) {
    const cal = editableCalendars.get(ev.calendar_id!);
    if (!cal) continue;

    const { start_time, end_time } = shiftRangeByDaysInZone(ev.start_time, ev.end_time, 7, timeZone);
    const key = makeDuplicateEventKey(cal.id, start_time, end_time, ev.title, timeZone);

    if (seenKeys.has(key)) {
      skippedDuplicatesCount += 1;
      continue;
    }

    const isPersonal = !cal.organization_id;
    let split_group_id: string | null = null;
    if (!isPersonal && ev.split_group_id) {
      const mapped = splitGroupMap.get(ev.split_group_id) ?? crypto.randomUUID();
      splitGroupMap.set(ev.split_group_id, mapped);
      split_group_id = mapped;
    }

    const parsed = eventFormSchema.safeParse({
      calendar_id: cal.id,
      employee_id: isPersonal ? null : (ev.employee_id ?? null),
      department_id: isPersonal ? null : (ev.department_id ?? null),
      title: ev.title,
      notes: ev.notes ?? undefined,
      start_time,
      end_time,
    });
    if (!parsed.success) {
      continue;
    }

    if (toInsert.length >= limit) {
      truncatedByLimitCount += 1;
      continue;
    }

    seenKeys.add(key);
    toInsert.push({
      user_id: userId,
      organization_id: isPersonal ? null : (cal.organization_id ?? null),
      calendar_id: parsed.data.calendar_id,
      employee_id: isPersonal ? null : (parsed.data.employee_id ?? null),
      department_id: isPersonal ? null : (parsed.data.department_id ?? null),
      shift_type: ev.shift_type ?? 'regular',
      split_group_id,
      title: parsed.data.title,
      notes: parsed.data.notes ?? null,
      start_time: parsed.data.start_time,
      end_time: parsed.data.end_time,
    });
  }

  return {
    sourceWeekStartDate,
    sourceWeekEndDate,
    targetWeekStartDate,
    sourceOutsideLoadedRange: false,
    totalSourceEvents: sourceEvents.length,
    toInsert,
    skippedDuplicatesCount,
    truncatedByLimitCount,
  };
}

/**
 * Genera `repeatWeeks` ocurrencias semanales de un evento personal,
 * preservando la hora local frente a cambios de hora DST.
 */
export function buildWeeklyRecurringEventPayloads(params: {
  baseEvent: EventFormInput;
  userId: string;
  repeatWeeks: number;
  timeZone: string;
}): Array<{
  user_id: string;
  organization_id: null;
  calendar_id: string;
  employee_id: null;
  department_id: null;
  shift_type: 'regular';
  title: string;
  notes: string | null;
  start_time: string;
  end_time: string;
}> {
  const weeks = weeklyRecurrenceSchema.shape.repeatWeeks.parse(params.repeatWeeks);
  const payloads: Array<{
    user_id: string;
    organization_id: null;
    calendar_id: string;
    employee_id: null;
    department_id: null;
    shift_type: 'regular';
    title: string;
    notes: string | null;
    start_time: string;
    end_time: string;
  }> = [];

  for (let k = 0; k < weeks; k += 1) {
    const { start_time, end_time } = shiftRangeByDaysInZone(
      params.baseEvent.start_time,
      params.baseEvent.end_time,
      7 * k,
      params.timeZone,
    );
    const parsed = eventFormSchema.parse({
      calendar_id: params.baseEvent.calendar_id,
      employee_id: null,
      department_id: null,
      title: params.baseEvent.title,
      notes: params.baseEvent.notes,
      start_time,
      end_time,
    });

    payloads.push({
      user_id: params.userId,
      organization_id: null,
      calendar_id: parsed.calendar_id,
      employee_id: null,
      department_id: null,
      shift_type: 'regular',
      title: parsed.title,
      notes: parsed.notes ?? null,
      start_time: parsed.start_time,
      end_time: parsed.end_time,
    });
  }

  return payloads;
}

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

export interface AgendaDisplayTitleInput {
  title: string;
  employeeName?: string | null;
  calendarName?: string | null;
  isWorkEvent: boolean;
}

/**
 * Evita títulos redundantes como "Turno Juan · Juan" en la vista agenda.
 */
export function formatAgendaDisplayTitle(input: AgendaDisplayTitleInput): string {
  const rawTitle = input.title.trim();
  const candidateName = (input.employeeName ?? input.calendarName ?? '').trim();
  if (!input.isWorkEvent || !candidateName) {
    return rawTitle || candidateName;
  }

  const normalizedCandidate = normalizeRosterKey(candidateName);
  if (!normalizedCandidate) {
    return rawTitle || candidateName;
  }

  const strippedTurno = rawTitle.replace(/^turno\s+/i, '').trim();
  if (
    normalizeRosterKey(rawTitle) === normalizedCandidate ||
    normalizeRosterKey(strippedTurno) === normalizedCandidate
  ) {
    return candidateName;
  }

  return rawTitle;
}

export interface AgendaEventGroup<TEvent extends ScheduleEventItem = ScheduleEventItem> {
  groupKey: string;
  dateStr: string;
  primaryEvent: TEvent;
  events: TEvent[];
  eventIds: string[];
  employeeName: string | null;
  displayTitle: string;
  isWorkEvent: boolean;
  totalMinutes: number;
  durationLabel: string;
  timeRangeLabel: string;
  hasOvernight: boolean;
}

/**
 * Agrupa turnos partidos del mismo empleado o calendario propio en un día de agenda.
 */
export function groupAgendaDayEvents<TEvent extends ScheduleEventItem>(params: {
  dateStr: string;
  events: TEvent[];
  employees?: RosterEmployeeCandidate[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
  calendarMap?: ReadonlyMap<string, { id: string; name: string; color?: string; category?: string }>;
  timeZone: string;
}): AgendaEventGroup<TEvent>[] {
  const {
    dateStr,
    events,
    employees = [],
    calendars = [],
    ownWorkCalendarIds,
    calendarMap,
    timeZone,
  } = params;

  const employeeById = new Map(employees.map((emp) => [emp.id, emp]));
  const sorted = [...events].sort(
    (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime(),
  );

  const grouped = new Map<string, { events: TEvent[]; employeeId: string | null; isWorkEvent: boolean }>();

  for (const ev of sorted) {
    const cal = ev.calendar_id ? calendarMap?.get(ev.calendar_id) : undefined;
    const isWorkEvent =
      ev.organization_id != null ||
      (ev.calendar_id !== null && Boolean(ownWorkCalendarIds?.has(ev.calendar_id))) ||
      cal?.category === 'work';

    const employeeId = isWorkEvent
      ? resolveEventEmployeeId({
          event: ev,
          employees,
          calendars,
        })
      : null;

    let groupKey: string;
    if (employeeId) {
      groupKey = `emp:${employeeId}`;
    } else if (isWorkEvent && ev.calendar_id && ownWorkCalendarIds?.has(ev.calendar_id)) {
      groupKey = `cal:${ev.calendar_id}`;
    } else {
      groupKey = `ev:${ev.id}`;
    }

    const existing = grouped.get(groupKey);
    if (existing) {
      existing.events.push(ev);
    } else {
      grouped.set(groupKey, { events: [ev], employeeId, isWorkEvent });
    }
  }

  const result: AgendaEventGroup<TEvent>[] = [];
  for (const [groupKey, entry] of grouped.entries()) {
    const primaryEvent = entry.events[0];
    const emp = entry.employeeId ? employeeById.get(entry.employeeId) : undefined;
    const cal = primaryEvent.calendar_id ? calendarMap?.get(primaryEvent.calendar_id) : undefined;
    const employeeName = emp?.full_name ?? null;

    let totalMinutes = 0;
    let hasOvernight = false;
    const timeRanges: string[] = [];

    for (const ev of entry.events) {
      const startMs = new Date(ev.start_time).getTime();
      const endMs = new Date(ev.end_time).getTime();
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        totalMinutes += Math.round((endMs - startMs) / 60000);
      }
      if (
        isOvernightShiftInZone({
          startIso: ev.start_time,
          endIso: ev.end_time,
          timeZone,
        })
      ) {
        hasOvernight = true;
      }
      const startStr = formatTimeInZone(ev.start_time, timeZone);
      const endStr = formatTimeInZone(ev.end_time, timeZone);
      timeRanges.push(`${startStr}–${endStr}`);
    }

    result.push({
      groupKey,
      dateStr,
      primaryEvent,
      events: entry.events,
      eventIds: entry.events.map((ev) => ev.id),
      employeeName,
      displayTitle: formatAgendaDisplayTitle({
        title: primaryEvent.title,
        employeeName,
        calendarName: cal?.name ?? null,
        isWorkEvent: entry.isWorkEvent,
      }),
      isWorkEvent: entry.isWorkEvent,
      totalMinutes,
      durationLabel: formatDurationMinutesCompact(totalMinutes),
      timeRangeLabel: timeRanges.join(' / '),
      hasOvernight,
    });
  }

  return result;
}
