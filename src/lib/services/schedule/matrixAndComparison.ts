import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import { normalizeRosterKey } from '@/lib/rosterMatching';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import type {
  RosterCalendarCandidate,
  ScheduleEventItem,
} from './rosterResolution';
import { resolveEventEmployeeId } from './rosterResolution';
import {
  type DayShiftBlock,
  type RestViolationAlert,
  type WeeklyHoursAlert,
  type WeeklyMatrixRow,
  MIN_REST_MINUTES,
  computeNetShiftMinutes,
  evaluateRestCompliance,
  evaluateWeeklyHoursCompliance,
  groupEmployeeDayShifts,
} from './restCompliance';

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
  absenceDates?: ReadonlySet<string>;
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
      if (!params.absenceDates?.has(eventDateStr)) {
        plannedMinutesThisWeek += computeNetShiftMinutes(
          ev.start_time,
          ev.end_time,
          ev.break_minutes,
        );
      }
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

export interface DailyShiftCoverage {
  dateStr: string;
  middayCount: number;
  nightCount: number;
  totalCount: number;
}

/**
 * Calcula la cobertura diaria del cuadrante semanal separando turnos de
 * día/mediodía (`M`) y tarde/noche (`N`) sin duplicar empleados en `totalCount`.
 */
export function computeDailyShiftCoverage(
  rows: WeeklyMatrixRow[],
  weekDates: string[],
  timeZone: string,
): DailyShiftCoverage[] {
  return weekDates.map((dateStr) => {
    let middayCount = 0;
    let nightCount = 0;
    let totalCount = 0;

    for (const row of rows) {
      const block = row.days[dateStr];
      if (!block || block.segments.length === 0) continue;

      totalCount += 1;
      let hasMidday = false;
      let hasNight = false;

      for (const seg of block.segments) {
        const startHour = Number(formatTimeInZone(seg.start_time, timeZone).slice(0, 2));
        const endHour = Number(formatTimeInZone(seg.end_time, timeZone).slice(0, 2));
        const crossesMidnight =
          getLocalDateParts(new Date(seg.end_time), timeZone).dateStr !== dateStr;

        if (startHour < 16) {
          hasMidday = true;
        }
        if (startHour >= 16 || block.isNight || endHour >= 20 || crossesMidnight) {
          hasNight = true;
        }
      }

      if (hasMidday) middayCount += 1;
      if (hasNight) nightCount += 1;
    }

    return { dateStr, middayCount, nightCount, totalCount };
  });
}

/**
 * Formatea las horas semanales asignadas frente al contrato semanal del miembro.
 */
export function formatWeeklyContractProgress(
  totalMinutes: number,
  weeklyContractHours?: number | null,
): { label: string; isOverContract: boolean } {
  const totalLabel = formatDurationMinutesCompact(totalMinutes);
  if (!weeklyContractHours || weeklyContractHours <= 0) {
    return { label: totalLabel, isOverContract: false };
  }
  const contractMinutes = Math.round(weeklyContractHours * 60);
  const contractLabel = Number.isInteger(weeklyContractHours)
    ? `${weeklyContractHours}h`
    : `${weeklyContractHours.toLocaleString('es-ES', { maximumFractionDigits: 1 })}h`;
  return {
    label: `${totalLabel} / ${contractLabel}`,
    isOverContract: totalMinutes > contractMinutes,
  };
}

/**
 * Clasifica un bloque de turno diario en una etiqueta legible en español
 * (`Mañana`, `Tarde`, `Noche` o `Partido`) junto con su rango horario exacto.
 */
