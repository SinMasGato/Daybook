import type { ShiftType } from '@/types/database';
import type { EmployeeRow } from '@/lib/services/organizationService';
import { matchesRosterWord, normalizeRosterKey } from '@/lib/rosterMatching';
import {
  evaluateRestCompliance,
  groupEmployeeDayShifts,
  resolveEventEmployee,
  type RestViolationAlert,
  type RosterCalendarCandidate,
  type RosterEmployeeCandidate,
  type ScheduleEventItem,
} from '@/lib/services/scheduleService';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
  isMedicationScheduledOnDate,
} from '@/lib/time';

export interface DashboardEventItem {
  id: string;
  calendar_id: string;
  title: string;
  start_time: string;
  end_time: string;
  notes?: string | null;
}

export interface DashboardCalendarMeta {
  name: string;
  color: string;
  category: string;
}

export interface DepartmentOnDutyCount {
  department: string;
  count: number;
}

export interface OnDutySummary {
  onDutyCount: number;
  activeEventIds: string[];
  byDepartment: DepartmentOnDutyCount[];
  nextChangeTime: string | null;
  nextChangeType: 'checkout' | 'checkin' | null;
}

/**
 * Extrae el nombre visible del empleado evitando duplicidades como "Turno Soto" + "Soto".
 */
export function extractEmployeeDisplayName(title: string, calendarName?: string | null): string {
  const cleanTitle = title.trim();
  const cleanCal = (calendarName ?? '').trim();

  const strippedPrefix = cleanTitle.replace(/^(turno|servicio|jornada)\s+/i, '').trim();
  if (cleanCal && strippedPrefix.toLowerCase() === cleanCal.toLowerCase()) {
    return cleanCal;
  }

  if (cleanCal && cleanTitle.toLowerCase() === cleanCal.toLowerCase()) {
    return cleanCal;
  }

  return strippedPrefix || cleanCal || cleanTitle || 'Personal';
}

/**
 * Genera hasta 2 iniciales en mayúsculas para el avatar del empleado.
 */
export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EQ';
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
}

/**
 * Devuelve una etiqueta corporativa limpia de departamento/área sin términos informales.
 */
export function getDepartmentLabel(category: string, title?: string): string {
  const lowerTitle = (title ?? '').toLowerCase();
  if (lowerTitle.includes('cocina')) return 'Cocina';
  if (lowerTitle.includes('sala') || lowerTitle.includes('camarer')) return 'Sala';
  if (lowerTitle.includes('barra')) return 'Barra';
  if (lowerTitle.includes('recepc')) return 'Recepción';
  if (lowerTitle.includes('piso') || lowerTitle.includes('limpieza')) return 'Pisos';

  if (category === 'work') return 'Operaciones';
  if (category === 'boxing') return 'Actividad';
  return 'Equipo';
}

/**
 * Calcula en tiempo real quién está en servicio ahora mismo y la hora del próximo relevo/salida.
 */
export function computeOnDutyNow(
  events: DashboardEventItem[],
  calendarMap: Map<string, DashboardCalendarMeta>,
  nowMs: number,
  timeZone: string,
): OnDutySummary {
  const activeEvents: DashboardEventItem[] = [];
  const upcomingEvents: DashboardEventItem[] = [];
  const deptCounts = new Map<string, number>();

  for (const ev of events) {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    if (startMs <= nowMs && nowMs < endMs) {
      activeEvents.push(ev);
      const cal = calendarMap.get(ev.calendar_id);
      const dept = getDepartmentLabel(cal?.category ?? 'work', ev.title);
      deptCounts.set(dept, (deptCounts.get(dept) ?? 0) + 1);
    } else if (nowMs < startMs) {
      upcomingEvents.push(ev);
    }
  }

  let nextChangeTime: string | null = null;
  let nextChangeType: 'checkout' | 'checkin' | null = null;

  if (activeEvents.length > 0) {
    const earliestEnd = [...activeEvents].sort(
      (a, b) => new Date(a.end_time).getTime() - new Date(b.end_time).getTime(),
    )[0];
    nextChangeTime = formatTimeInZone(earliestEnd.end_time, timeZone);
    nextChangeType = 'checkout';
  } else if (upcomingEvents.length > 0) {
    const earliestStart = [...upcomingEvents].sort(
      (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime(),
    )[0];
    nextChangeTime = formatTimeInZone(earliestStart.start_time, timeZone);
    nextChangeType = 'checkin';
  }

  const byDepartment = Array.from(deptCounts.entries())
    .map(([department, count]) => ({ department, count }))
    .sort((a, b) => b.count - a.count);

  return {
    onDutyCount: activeEvents.length,
    activeEventIds: activeEvents.map((ev) => ev.id),
    byDepartment,
    nextChangeTime,
    nextChangeType,
  };
}

export interface DashboardWindowEventItem {
  id: string;
  user_id?: string | null;
  organization_id?: string | null;
  calendar_id: string;
  employee_id?: string | null;
  department_id?: string | null;
  shift_type?: ShiftType | null;
  split_group_id?: string | null;
  title: string;
  notes?: string | null;
  start_time: string;
  end_time: string;
}

export interface DashboardCalendarRef extends RosterCalendarCandidate {
  category?: string | null;
}

export interface DashboardEmployeeCandidate extends RosterEmployeeCandidate {
  user_id?: string | null;
  is_active?: boolean;
}

export interface PersonalDashboardEventsResult<
  T extends DashboardWindowEventItem = DashboardWindowEventItem,
> {
  ownEvents: T[];
  ownTodayEvents: T[];
  ownWorkEvents: T[];
  ownTodayWorkEvents: T[];
  upcomingWorkShift: T | null;
  upcomingPersonalEvents: T[];
}

/**
 * Determina si un evento de la ventana del panel pertenece al usuario actual.
 * En eventos de organización nunca hace fallback por `event.user_id === userId`.
 */
export function isOwnDashboardEvent(params: {
  event: DashboardWindowEventItem;
  userId: string;
  employees: DashboardEmployeeCandidate[];
  calendars: DashboardCalendarRef[];
  myEmployeeIds: Set<string>;
  myLegacyCalIds: Set<string>;
  rosterName?: string | null;
}): boolean {
  const { event, userId, employees, calendars, myEmployeeIds, myLegacyCalIds, rosterName } = params;

  if (!event.organization_id) {
    return event.user_id === userId;
  }

  const trimmedRosterName = rosterName?.trim() ?? '';
  const normalizedRosterName = trimmedRosterName ? normalizeRosterKey(trimmedRosterName) : '';
  const resolvedEmp = resolveEventEmployee({ event, employees, calendars });

  if (resolvedEmp !== null) {
    if (myEmployeeIds.has(resolvedEmp.id)) {
      return true;
    }
    if (
      normalizedRosterName &&
      (!resolvedEmp.user_id || resolvedEmp.user_id === userId) &&
      normalizeRosterKey(resolvedEmp.full_name) === normalizedRosterName
    ) {
      return true;
    }
    return false;
  }

  if (!event.employee_id && myLegacyCalIds.has(event.calendar_id)) {
    return true;
  }
  if (!event.employee_id && trimmedRosterName && matchesRosterWord(event.title, trimmedRosterName)) {
    return true;
  }
  return false;
}

/**
 * Resuelve los eventos propios del panel ("Mi día"): turnos de hoy, próximo turno laboral
 * y próximos temas personales privados, corrigiendo cuadrantes compartidos por `roster_name`.
 */
export function resolvePersonalDashboardEvents<
  T extends DashboardWindowEventItem = DashboardWindowEventItem,
>(params: {
  events: T[];
  userId: string;
  employees: DashboardEmployeeCandidate[];
  calendars: DashboardCalendarRef[];
  myEmployeeIds: Set<string>;
  myLegacyCalIds: Set<string>;
  rosterName?: string | null;
  todayStr: string;
  nowMs: number;
  timeZone: string;
  personalLimit?: number;
}): PersonalDashboardEventsResult<T> {
  const {
    events,
    userId,
    employees,
    calendars,
    myEmployeeIds,
    myLegacyCalIds,
    rosterName,
    todayStr,
    nowMs,
    timeZone,
    personalLimit = 4,
  } = params;

  const calendarById = new Map<string, DashboardCalendarRef>();
  for (const cal of calendars) {
    calendarById.set(cal.id, cal);
  }

  const ownEvents = events.filter((event) =>
    isOwnDashboardEvent({
      event,
      userId,
      employees,
      calendars,
      myEmployeeIds,
      myLegacyCalIds,
      rosterName,
    }),
  );

  const isWorkEvent = (ev: T) =>
    Boolean(ev.organization_id) || calendarById.get(ev.calendar_id)?.category === 'work';

  const ownTodayEvents = ownEvents.filter(
    (ev) => getLocalDateParts(new Date(ev.start_time), timeZone).dateStr === todayStr,
  );
  const ownWorkEvents = ownEvents.filter(isWorkEvent);
  const ownTodayWorkEvents = ownTodayEvents.filter(isWorkEvent);

  const upcomingWorkShift =
    ownWorkEvents
      .filter((ev) => {
        const endMs = new Date(ev.end_time).getTime();
        return Number.isFinite(endMs) && endMs >= nowMs;
      })
      .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())[0] ??
    null;

  const upcomingPersonalEvents = ownEvents
    .filter((ev) => {
      if (isWorkEvent(ev)) return false;
      const endMs = new Date(ev.end_time).getTime();
      return Number.isFinite(endMs) && endMs >= nowMs;
    })
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())
    .slice(0, personalLimit);

  return {
    ownEvents,
    ownTodayEvents,
    ownWorkEvents,
    ownTodayWorkEvents,
    upcomingWorkShift,
    upcomingPersonalEvents,
  };
}

export interface TodayMedSlotSummary {
  medicationId: string;
  name: string;
  dosage: string | null;
  scheduledTime: string;
  taken: boolean;
}

export interface TodayMedSummary {
  totalSlots: number;
  takenCount: number;
  pendingCount: number;
  nextPendingSlot: TodayMedSlotSummary | null;
  slots: TodayMedSlotSummary[];
}

/**
 * Resume un listado de tomas de medicación del día, ordenándolas y seleccionando la próxima pendiente.
 */
export function summarizeMedSlots(
  slots: TodayMedSlotSummary[],
  nowTimeStr: string,
): TodayMedSummary {
  const sortedSlots = [...slots].sort((a, b) => {
    const timeCmp = a.scheduledTime.localeCompare(b.scheduledTime);
    if (timeCmp !== 0) return timeCmp;
    return a.name.localeCompare(b.name);
  });

  const pendingSlots = sortedSlots.filter((s) => !s.taken);
  const takenCount = sortedSlots.length - pendingSlots.length;
  const nextPendingSlot =
    pendingSlots.find((s) => s.scheduledTime >= nowTimeStr) ?? pendingSlots[0] ?? null;

  return {
    totalSlots: sortedSlots.length,
    takenCount,
    pendingCount: pendingSlots.length,
    nextPendingSlot,
    slots: sortedSlots,
  };
}

/**
 * Resume el progreso diario de tomas de medicación activas y selecciona la próxima pendiente.
 */
export function computeTodayMedSummary(params: {
  medications: Array<{
    id: string;
    name: string;
    dosage?: string | null;
    schedule_times: string[];
    days_of_week?: number[] | null;
    active?: boolean;
  }>;
  logs: Array<{
    medication_id: string;
    scheduled_time: string;
    taken: boolean;
  }>;
  nowTimeStr: string;
  todayDateStr?: string;
}): TodayMedSummary {
  const { medications, logs, nowTimeStr, todayDateStr } = params;
  const takenSet = new Set<string>();
  for (const log of logs) {
    if (log.taken) {
      takenSet.add(`${log.medication_id}__${log.scheduled_time}`);
    }
  }

  const slots: TodayMedSlotSummary[] = [];
  for (const med of medications) {
    if (med.active === false) continue;
    if (todayDateStr && !isMedicationScheduledOnDate(med.days_of_week, todayDateStr)) continue;
    for (const scheduledTime of med.schedule_times) {
      slots.push({
        medicationId: med.id,
        name: med.name,
        dosage: med.dosage ?? null,
        scheduledTime,
        taken: takenSet.has(`${med.id}__${scheduledTime}`),
      });
    }
  }

  return summarizeMedSlots(slots, nowTimeStr);
}

/**
 * Calcula alertas de descanso insuficiente (< minRestMinutes) sobre los turnos propios del usuario
 * a partir de `todayStr` (evitando falsos positivos en turnos partidos intradiarios).
 */
export function computePersonalRestAlerts(params: {
  ownWorkEvents: DashboardWindowEventItem[];
  userId: string;
  todayStr: string;
  timeZone?: string;
  minRestMinutes?: number;
  absenceDates?: ReadonlySet<string>;
}): RestViolationAlert[] {
  const {
    ownWorkEvents,
    userId,
    todayStr,
    timeZone = 'Europe/Madrid',
    minRestMinutes = 720,
    absenceDates,
  } = params;
  if (ownWorkEvents.length === 0) return [];

  const normalized: ScheduleEventItem[] = ownWorkEvents.map((ev) => ({
    id: ev.id,
    calendar_id: ev.calendar_id,
    organization_id: ev.organization_id ?? null,
    employee_id: userId,
    department_id: ev.department_id ?? null,
    title: ev.title,
    start_time: ev.start_time,
    end_time: ev.end_time,
    shift_type: ev.shift_type ?? null,
    split_group_id: ev.split_group_id ?? null,
  }));

  const blocks = groupEmployeeDayShifts(normalized, timeZone);
  return evaluateRestCompliance(blocks, minRestMinutes, absenceDates).filter(
    (alert) => alert.nextDate >= todayStr,
  );
}

/**
 * Muestra el widget de fichaje para todos los perfiles, habilitando también
 * el fichaje personal privado en grupos de compañeros (`coworkerOnly`).
 */
export function shouldShowTimeClockWidget(_params: {
  coworkerOnly: boolean;
  hasActiveClockEntry: boolean;
}): boolean {
  void _params;
  return true;
}

export interface CoworkerTodayShift {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  startTimeLabel: string;
  endTimeLabel: string;
}

/**
 * Devuelve la lista minimizada de turnos de compañeras hoy en el cuadrante compartido.
 * Excluye eventos personales y turnos propios, sin exponer identificadores ni notas.
 */
export function computeCoworkerTodayShifts(params: {
  todayEvents: DashboardWindowEventItem[];
  calendarMetaById: Record<string, { name: string; color: string; category?: string }>;
  calendars: DashboardCalendarRef[];
  employees: DashboardEmployeeCandidate[];
  myEmployeeIds: Set<string>;
  myLegacyCalIds: Set<string>;
  rosterName?: string | null;
  userId: string;
  timeZone: string;
}): CoworkerTodayShift[] {
  const {
    todayEvents,
    calendarMetaById,
    calendars,
    employees,
    myEmployeeIds,
    myLegacyCalIds,
    rosterName,
    userId,
    timeZone,
  } = params;

  const shifts: CoworkerTodayShift[] = [];

  for (const ev of todayEvents) {
    if (!ev.organization_id) continue;

    if (
      isOwnDashboardEvent({
        event: ev,
        userId,
        employees,
        calendars,
        myEmployeeIds,
        myLegacyCalIds,
        rosterName,
      })
    ) {
      continue;
    }

    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    const resolvedEmp = resolveEventEmployee({ event: ev, employees, calendars });
    const calMeta = calendarMetaById[ev.calendar_id];
    const displayName =
      resolvedEmp?.full_name?.trim() || extractEmployeeDisplayName(ev.title, calMeta?.name);

    shifts.push({
      id: ev.id,
      displayName,
      initials: getInitials(displayName),
      color: calMeta?.color ?? '#1E3A8A',
      startTimeLabel: formatTimeInZone(ev.start_time, timeZone),
      endTimeLabel: formatTimeInZone(ev.end_time, timeZone),
    });
  }

  return shifts.sort((a, b) => {
    const startCmp = a.startTimeLabel.localeCompare(b.startTimeLabel);
    if (startCmp !== 0) return startCmp;
    const nameCmp = a.displayName.localeCompare(b.displayName, 'es');
    if (nameCmp !== 0) return nameCmp;
    return a.id.localeCompare(b.id);
  });
}

export type ShiftCountdownStatus =
  | 'in_progress'
  | 'upcoming_today'
  | 'upcoming_tomorrow'
  | 'upcoming_future';

export interface ShiftCountdownInfo {
  status: ShiftCountdownStatus;
  label: string;
  remainingMinutes: number;
}

/**
 * Calcula la cuenta atrás legible para el próximo turno o turno en curso.
 * Devuelve `null` si no hay turno válido o ya ha finalizado (`nowMs >= endMs`).
 */
export function computeShiftCountdown(params: {
  shift: Pick<DashboardWindowEventItem, 'start_time' | 'end_time'> | null;
  nowMs: number;
  todayStr: string;
  timeZone: string;
}): ShiftCountdownInfo | null {
  const { shift, nowMs, todayStr, timeZone } = params;
  if (!shift) return null;

  const startMs = Date.parse(shift.start_time);
  const endMs = Date.parse(shift.end_time);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }

  if (nowMs >= endMs) {
    return null;
  }

  if (startMs <= nowMs && nowMs < endMs) {
    const remainingMinutes = Math.max(1, Math.ceil((endMs - nowMs) / 60_000));
    const endLabel = formatTimeInZone(shift.end_time, timeZone);
    const remainingText =
      remainingMinutes < 60
        ? `${remainingMinutes} min`
        : formatDurationMinutesCompact(remainingMinutes);

    return {
      status: 'in_progress',
      label: `En curso · Sales a las ${endLabel} (quedan ${remainingText})`,
      remainingMinutes,
    };
  }

  const remainingMinutes = Math.max(1, Math.ceil((startMs - nowMs) / 60_000));
  const startDateStr = getLocalDateParts(new Date(startMs), timeZone).dateStr;
  const startLabel = formatTimeInZone(shift.start_time, timeZone);

  if (startDateStr === todayStr) {
    const remainingText =
      remainingMinutes < 60
        ? `${remainingMinutes} min`
        : formatDurationMinutesCompact(remainingMinutes);
    return {
      status: 'upcoming_today',
      label: `Empiezas en ${remainingText}`,
      remainingMinutes,
    };
  }

  if (startDateStr === addDaysToIsoDate(todayStr, 1)) {
    return {
      status: 'upcoming_tomorrow',
      label: `Empiezas mañana a las ${startLabel}`,
      remainingMinutes,
    };
  }

  return {
    status: 'upcoming_future',
    label: `Empiezas el ${formatShortDateEs(startDateStr)} a las ${startLabel}`,
    remainingMinutes,
  };
}

export interface TodaySplitShiftSummary {
  blocksCount: number;
  breakMinutes: number;
  breakStartLabel: string;
  breakEndLabel: string;
  label: string;
}

/**
 * Detecta si existen >= 2 bloques laborales propios hoy con descanso intermedio (> 0 min)
 * y genera el resumen breve de turno partido.
 */
export function computeTodaySplitShiftSummary(params: {
  ownTodayWorkEvents: Array<Pick<DashboardWindowEventItem, 'start_time' | 'end_time'>>;
  timeZone: string;
}): TodaySplitShiftSummary | null {
  const { ownTodayWorkEvents, timeZone } = params;

  const valid = ownTodayWorkEvents
    .map((ev) => ({
      ev,
      startMs: Date.parse(ev.start_time),
      endMs: Date.parse(ev.end_time),
    }))
    .filter(
      (item) =>
        Number.isFinite(item.startMs) &&
        Number.isFinite(item.endMs) &&
        item.endMs > item.startMs,
    )
    .sort((a, b) => a.startMs - b.startMs);

  if (valid.length < 2) {
    return null;
  }

  const first = valid[0];
  const second = valid[1];
  const breakMinutes = Math.round((second.startMs - first.endMs) / 60_000);
  if (breakMinutes <= 0) {
    return null;
  }

  const breakStartLabel = formatTimeInZone(first.ev.end_time, timeZone);
  const breakEndLabel = formatTimeInZone(second.ev.start_time, timeZone);
  const durationLabel = formatDurationMinutesCompact(breakMinutes);

  return {
    blocksCount: valid.length,
    breakMinutes,
    breakStartLabel,
    breakEndLabel,
    label: `Turno partido hoy · descanso ${durationLabel} entre ${breakStartLabel} y ${breakEndLabel}`,
  };
}

export interface MedShiftOverlapMedication {
  id: string;
  name: string;
  dosage?: string | null;
  schedule_times: string[];
  days_of_week?: number[] | null;
  active?: boolean;
  is_prn?: boolean;
}

export interface MedShiftOverlapAlert {
  medicationId: string;
  medicationName: string;
  dosage: string | null;
  scheduledTime: string;
  shiftId: string;
  shiftTitle: string;
  shiftStartLabel: string;
  shiftEndLabel: string;
}

export interface MedShiftOverlapAlertsResult {
  alerts: MedShiftOverlapAlert[];
  count: number;
}

function localDateTimeToUtcMs(dateStr: string, timeStr: string, timeZone: string): number | null {
  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const timeParts = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr);
  if (!dateParts || !timeParts) return null;

  const targetYear = Number(dateParts[1]);
  const targetMonth = Number(dateParts[2]);
  const targetDay = Number(dateParts[3]);
  const targetHour = Number(timeParts[1]);
  const targetMinute = Number(timeParts[2]);

  const targetAsUtc = Date.UTC(targetYear, targetMonth - 1, targetDay, targetHour, targetMinute, 0, 0);

  // Doble pasada con getLocalDateParts para resolver con precisión el offset en cambios DST.
  let guessMs = targetAsUtc;
  for (let pass = 0; pass < 2; pass += 1) {
    const local = getLocalDateParts(new Date(guessMs), timeZone);
    const [ly, lm, ld] = local.dateStr.split('-').map(Number);
    const [lh, lmin] = local.timeStr.split(':').map(Number);
    const localAsUtc = Date.UTC(ly, lm - 1, ld, lh, lmin, 0, 0);
    const diffMs = targetAsUtc - localAsUtc;
    guessMs += diffMs;
    if (diffMs === 0) break;
  }

  return guessMs;
}

/**
 * Detecta tomas fijas programadas hoy que caen dentro de un turno propio
 * (desde 15 minutos antes de entrar hasta la hora de salida, incluyendo turnos nocturnos).
 */
export function computeMedShiftOverlapAlerts(params: {
  medications: MedShiftOverlapMedication[];
  ownTodayWorkEvents: Array<Pick<DashboardWindowEventItem, 'id' | 'title' | 'start_time' | 'end_time'>>;
  todayDateStr: string;
  timeZone: string;
}): MedShiftOverlapAlertsResult {
  const { medications, ownTodayWorkEvents, todayDateStr, timeZone } = params;

  const validShifts = ownTodayWorkEvents
    .map((ev) => ({
      ev,
      startMs: Date.parse(ev.start_time),
      endMs: Date.parse(ev.end_time),
    }))
    .filter(
      (item) =>
        Number.isFinite(item.startMs) &&
        Number.isFinite(item.endMs) &&
        item.endMs > item.startMs,
    )
    .sort((a, b) => a.startMs - b.startMs);

  if (validShifts.length === 0) {
    return { alerts: [], count: 0 };
  }

  const seenSlots = new Set<string>();
  const alerts: MedShiftOverlapAlert[] = [];

  for (const med of medications) {
    if (med.active === false || med.is_prn === true) continue;
    if (!isMedicationScheduledOnDate(med.days_of_week, todayDateStr)) continue;

    for (const scheduledTime of med.schedule_times) {
      const slotKey = `${med.id}__${scheduledTime}`;
      if (seenSlots.has(slotKey)) continue;

      const doseMs = localDateTimeToUtcMs(todayDateStr, scheduledTime, timeZone);
      if (doseMs === null) continue;

      const matchingShift = validShifts.find(
        (shift) => doseMs >= shift.startMs - 15 * 60_000 && doseMs <= shift.endMs,
      );
      if (!matchingShift) continue;

      seenSlots.add(slotKey);
      alerts.push({
        medicationId: med.id,
        medicationName: med.name,
        dosage: med.dosage ?? null,
        scheduledTime,
        shiftId: matchingShift.ev.id,
        shiftTitle: matchingShift.ev.title,
        shiftStartLabel: formatTimeInZone(matchingShift.ev.start_time, timeZone),
        shiftEndLabel: formatTimeInZone(matchingShift.ev.end_time, timeZone),
      });
    }
  }

  alerts.sort((a, b) => {
    const timeCmp = a.scheduledTime.localeCompare(b.scheduledTime);
    if (timeCmp !== 0) return timeCmp;
    const nameCmp = a.medicationName.localeCompare(b.medicationName, 'es');
    if (nameCmp !== 0) return nameCmp;
    return a.medicationId.localeCompare(b.medicationId);
  });

  return {
    alerts,
    count: alerts.length,
  };
}

export interface GroupedCompanyTodayEvent {
  groupKey: string;
  employeeId: string | null;
  employeeName: string;
  initials: string;
  deptLabel: string;
  color: string;
  timeRangesLabel: string;
  totalMinutes: number;
  durationLabel: string;
  isLive: boolean;
  liveStatus: 'live' | 'upcoming' | 'finished';
  progressPercent: number | null;
  nextStartTimeLabel: string | null;
  shiftBadge: 'Partido' | 'Nocturno' | null;
  events: DashboardWindowEventItem[];
}

/**
 * Agrupa los turnos de hoy en el panel de empresa por empleado o evento personal,
 * evitando que un calendario legado tape turnos con nombre explícito de otro empleado.
 */
export function groupCompanyTodayEvents(params: {
  todayEvents: DashboardWindowEventItem[];
  calendarMap: Map<string, { name: string; color: string; category: string }>;
  departmentNameById: Map<string, string>;
  employeeById: Map<string, EmployeeRow>;
  employeeByLegacyCalId: Map<string, EmployeeRow>;
  activeEventIds: string[];
  timeZone: string;
  nowMs?: number;
}): GroupedCompanyTodayEvent[] {
  const {
    todayEvents,
    calendarMap,
    departmentNameById,
    employeeById,
    employeeByLegacyCalId,
    activeEventIds,
    timeZone,
    nowMs = Date.now(),
  } = params;

  const activeEventIdSet = new Set(activeEventIds);
  const allEmployees = Array.from(employeeById.values());

  interface ValidEventEntry {
    ev: DashboardWindowEventItem;
    startMs: number;
    endMs: number;
    cal: { name: string; color: string; category: string } | undefined;
    emp: EmployeeRow | null;
    employeeName: string;
  }

  const groupsMap = new Map<string, ValidEventEntry[]>();

  for (const ev of todayEvents) {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    const cal = calendarMap.get(ev.calendar_id);
    const extractedName = extractEmployeeDisplayName(ev.title, cal?.name);
    const extractedKey = normalizeRosterKey(extractedName);

    // Prioridad 1: employee_id explícito (solo en eventos de organización).
    let emp: EmployeeRow | null =
      ev.organization_id && ev.employee_id
        ? (employeeById.get(ev.employee_id) ?? null)
        : null;

    // Prioridad 2: coincidencia única por nombre en el título cuando employee_id es null.
    if (ev.organization_id && !emp) {
      const candidates = allEmployees.filter((candidate) => {
        if (candidate.is_active === false) return false;
        if (ev.organization_id && candidate.organization_id !== ev.organization_id) {
          return false;
        }
        const candKey = normalizeRosterKey(candidate.full_name);
        return (
          (extractedKey.length > 0 && candKey === extractedKey) ||
          matchesRosterWord(ev.title, candidate.full_name)
        );
      });
      if (candidates.length === 1) {
        emp = candidates[0];
      }
    }

    // Prioridad 3: calendario legado, solo si no nombra a otro empleado distinto.
    if (ev.organization_id && !emp) {
      const legacyEmp = employeeByLegacyCalId.get(ev.calendar_id) ?? null;
      if (legacyEmp) {
        const legacyKey = normalizeRosterKey(legacyEmp.full_name);
        const matchesLegacy =
          (extractedKey.length > 0 && legacyKey === extractedKey) ||
          matchesRosterWord(ev.title, legacyEmp.full_name);

        if (matchesLegacy) {
          emp = legacyEmp;
        } else {
          const namesOtherEmployee = allEmployees.some((other) => {
            if (other.id === legacyEmp.id || other.is_active === false) return false;
            if (ev.organization_id && other.organization_id !== ev.organization_id) {
              return false;
            }
            const otherKey = normalizeRosterKey(other.full_name);
            return (
              (extractedKey.length > 0 && otherKey === extractedKey) ||
              matchesRosterWord(ev.title, other.full_name)
            );
          });

          const hasExplicitOtherTurnoPrefix =
            /^(turno|servicio|jornada)\s+/i.test(ev.title.trim()) &&
            extractedKey.length > 0 &&
            extractedKey !== legacyKey;

          if (!namesOtherEmployee && !hasExplicitOtherTurnoPrefix) {
            emp = legacyEmp;
          }
        }
      }
    }

    const employeeName = emp?.full_name ?? extractedName;
    let groupKey: string;
    if (emp) {
      groupKey = `emp:${emp.id}`;
    } else if (ev.organization_id) {
      groupKey = `org-name:${normalizeRosterKey(employeeName) || ev.id}`;
    } else {
      groupKey = `personal:${ev.id}`;
    }

    const existing = groupsMap.get(groupKey);
    if (existing) {
      existing.push({ ev, startMs, endMs, cal, emp, employeeName });
    } else {
      groupsMap.set(groupKey, [{ ev, startMs, endMs, cal, emp, employeeName }]);
    }
  }

  const grouped: Array<{ firstStartMs: number; item: GroupedCompanyTodayEvent }> = [];

  for (const [groupKey, entries] of groupsMap.entries()) {
    entries.sort((a, b) => {
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      if (a.endMs !== b.endMs) return a.endMs - b.endMs;
      return a.ev.id.localeCompare(b.ev.id);
    });

    const first = entries[0];
    const blocks = entries.map((e) => e.ev);
    const timeRangesLabel = blocks
      .map((b) => `${formatTimeInZone(b.start_time, timeZone)} - ${formatTimeInZone(b.end_time, timeZone)}`)
      .join(' / ');

    const totalMinutes = entries.reduce(
      (sum, e) => sum + Math.round((e.endMs - e.startMs) / 60_000),
      0,
    );
    const durationLabel = formatDurationMinutesCompact(totalMinutes);
    const minStartMs = first.startMs;
    const maxEndMs = Math.max(...entries.map((e) => e.endMs));
    const hasActiveSegment = entries.some((e) => e.startMs <= nowMs && nowMs < e.endMs);
    const isLive = hasActiveSegment || blocks.some((b) => activeEventIdSet.has(b.id));

    let liveStatus: 'live' | 'upcoming' | 'finished';
    if (isLive) {
      liveStatus = 'live';
    } else if (nowMs < maxEndMs) {
      liveStatus = 'upcoming';
    } else {
      liveStatus = 'finished';
    }

    let progressPercent: number | null = null;
    if (liveStatus === 'live') {
      const spanMs = Math.max(1, maxEndMs - minStartMs);
      const rawPct = Math.round(((nowMs - minStartMs) / spanMs) * 100);
      progressPercent = Math.max(0, Math.min(100, rawPct));
    }

    let nextStartTimeLabel: string | null = null;
    if (liveStatus === 'upcoming') {
      const nextEntry = entries.find((e) => e.startMs > nowMs) ?? first;
      nextStartTimeLabel = formatTimeInZone(nextEntry.ev.start_time, timeZone);
    }

    const shiftBadge: 'Partido' | 'Nocturno' | null =
      blocks.length >= 2 || blocks.some((b) => b.shift_type === 'split')
        ? 'Partido'
        : blocks.some((b) => b.shift_type === 'night')
          ? 'Nocturno'
          : null;

    const realDeptId = first.ev.department_id ?? first.emp?.department_id ?? null;
    const deptLabel = !first.ev.organization_id
      ? 'Personal'
      : ((realDeptId ? departmentNameById.get(realDeptId) : undefined) ??
          getDepartmentLabel(first.cal?.category ?? 'work', first.ev.title));

    grouped.push({
      firstStartMs: first.startMs,
      item: {
        groupKey,
        employeeId: first.emp?.id ?? null,
        employeeName: first.employeeName,
        initials: getInitials(first.employeeName),
        deptLabel,
        color: first.cal?.color ?? '#1E3A8A',
        timeRangesLabel,
        totalMinutes,
        durationLabel,
        isLive,
        liveStatus,
        progressPercent,
        nextStartTimeLabel,
        shiftBadge,
        events: blocks,
      },
    });
  }

  const statusOrder: Record<'live' | 'upcoming' | 'finished', number> = {
    live: 0,
    upcoming: 1,
    finished: 2,
  };

  grouped.sort((a, b) => {
    const orderDiff = statusOrder[a.item.liveStatus] - statusOrder[b.item.liveStatus];
    if (orderDiff !== 0) return orderDiff;
    if (a.firstStartMs !== b.firstStartMs) return a.firstStartMs - b.firstStartMs;
    return a.item.employeeName.localeCompare(b.item.employeeName, 'es');
  });

  return grouped.map((g) => g.item);
}
