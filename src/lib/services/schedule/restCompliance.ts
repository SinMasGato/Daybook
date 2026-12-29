import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import type { ScheduleEventItem } from './rosterResolution';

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
