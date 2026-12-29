import type { ShiftType } from '@/types/database';
import { normalizeRosterKey } from '@/lib/rosterMatching';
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
import type {
  RosterCalendarCandidate,
  RosterEmployeeCandidate,
  ScheduleEventItem,
} from './rosterResolution';
import { resolveEventEmployeeId } from './rosterResolution';
import { isOvernightShiftInZone } from './restCompliance';

function dateTimePartsToUtcEpochMinutes(dateStr: string, timeStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d, hh, mm, 0, 0) / 60_000);
}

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

