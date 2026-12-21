import type { ShiftType } from '@/types/database';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

export interface ScheduleEventItem {
  id: string;
  calendar_id: string | null;
  employee_id?: string | null;
  department_id?: string | null;
  title: string;
  start_time: string;
  end_time: string;
  shift_type?: ShiftType | null;
  split_group_id?: string | null;
}

export interface DayShiftBlock {
  employeeId: string;
  localDate: string;
  segments: ScheduleEventItem[];
  workdayStartMs: number;
  workdayEndMs: number;
  totalMinutes: number;
  nightMinutes: number;
  isSplit: boolean;
  isNight: boolean;
  matrixCode: string;
  displayLabel: string;
}

export interface RestViolationAlert {
  employeeId: string;
  previousDate: string;
  nextDate: string;
  restMinutes: number;
  deficitMinutes: number;
  severity: 'warning' | 'critical';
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

    let totalMinutes = 0;
    let nightMinutes = 0;
    const segmentLabels: string[] = [];

    for (const seg of entry.segments) {
      totalMinutes += Math.floor((seg.endMs - seg.startMs) / 60000);
      nightMinutes += calculateNightMinutes(seg.start_time, seg.end_time, timeZone);
      const startLabel = formatTimeInZone(seg.start_time, timeZone);
      const endLabel = formatTimeInZone(seg.end_time, timeZone);
      segmentLabels.push(`${startLabel}-${endLabel}`);
    }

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
  weekStartDate: string;
  timeZone?: string;
}): WeeklyMatrixRow[] {
  const timeZone = params.timeZone ?? 'Europe/Madrid';
  const weekDates = Array.from({ length: 7 }, (_, i) =>
    addDaysToIsoDate(params.weekStartDate, i),
  );

  const deptById = new Map<string, DepartmentRow>();
  for (const dept of params.departments) {
    deptById.set(dept.id, dept);
  }

  const legacyCalToEmpId = new Map<string, string>();
  for (const employee of params.employees) {
    if (employee.legacy_calendar_id) {
      legacyCalToEmpId.set(employee.legacy_calendar_id, employee.id);
    }
  }

  const normalizedEvents: ScheduleEventItem[] = params.events.map((ev) => {
    if (!ev.employee_id && ev.calendar_id) {
      const mappedId = legacyCalToEmpId.get(ev.calendar_id);
      if (mappedId) {
        return { ...ev, employee_id: mappedId };
      }
    }
    return ev;
  });

  const blocks = groupEmployeeDayShifts(normalizedEvents, timeZone);
  const restAlertsAll = evaluateRestCompliance(blocks);
  const weeklyAlertsAll = evaluateWeeklyHoursCompliance(blocks, params.weekStartDate);

  const restByEmp = new Map<string, RestViolationAlert[]>();
  for (const alert of restAlertsAll) {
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

  return params.employees.map((employee) => {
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
