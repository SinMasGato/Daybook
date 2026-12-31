'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, FileDown, ImageDown, Info, Moon } from 'lucide-react';
import {
  exportWeeklyMatrixPdf,
  exportWeeklyMatrixPng,
} from '@/lib/export/weeklyMatrixExport';
import {
  ALLOWED_MIN_REST_HOURS,
  buildWeeklyScheduleMatrix,
  compareMatrixEmployeeRows,
  computeDailyShiftCoverage,
  findUnmatchedWorkEventsInWeek,
  formatWeeklyContractProgress,
  getShiftPeriodInfo,
  isOvernightShiftInZone,
  isOwnMatrixEmployee,
  type DayShiftBlock,
  type MatrixEmployeeComparisonResult,
  type MinRestHours,
  type RosterCalendarCandidate,
  type ScheduleEventItem,
  type WeeklyMatrixRow,
} from '@/lib/services/scheduleService';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

interface WeeklyScheduleMatrixProps {
  employees: EmployeeRow[];
  departments: DepartmentRow[];
  events: ScheduleEventItem[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
  personalEvents?: ScheduleEventItem[];
  personalCalendars?: Array<{ id: string; name: string; color: string }>;
  weekStartDate: string;
  timeZone: string;
  canManage: boolean;
  userId?: string;
  rosterName?: string | null;
  onCellClick: (params: {
    employee: EmployeeRow;
    dateStr: string;
    block: DayShiftBlock | null;
  }) => void;
  canProposeSwap?: boolean;
  onProposeSwap?: (params: {
    employee: EmployeeRow;
    dateStr: string;
    block: DayShiftBlock;
  }) => void;
  isCoworkerGroup?: boolean;
  contractHoursByUserId?: Record<string, number>;
  organizationName?: string;
  onLinkUnmatchedEvents?: (params: {
    eventIds: string[];
    employeeId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

const WEEKDAY_LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;

function formatCompactDayEs(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const raw = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
    .format(dt)
    .replace(/\.$/, '');
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function WeeklyScheduleMatrix({
  employees,
  departments,
  events,
  calendars,
  ownWorkCalendarIds,
  personalEvents = [],
  personalCalendars = [],
  weekStartDate,
  timeZone,
  canManage,
  userId,
  rosterName,
  onCellClick,
  canProposeSwap = false,
  onProposeSwap,
  isCoworkerGroup = false,
  contractHoursByUserId = {},
  organizationName = 'Equipo',
  onLinkUnmatchedEvents,
}: WeeklyScheduleMatrixProps) {
  const [linkingUnmatched, setLinkingUnmatched] = useState(false);
  const [selectedLinkEmployeeId, setSelectedLinkEmployeeId] = useState('');
  const [linkFeedback, setLinkFeedback] = useState<string | null>(null);

  const activeEmployees = useMemo(
    () => employees.filter((emp) => emp.is_active !== false),
    [employees],
  );

  const weekDates = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysToIsoDate(weekStartDate, i)),
    [weekStartDate],
  );

  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'png' | null>(null);

  const calendarColorById = useMemo(() => {
    const map = new Map<string, string>();
    for (const cal of calendars ?? []) {
      if (cal.color) {
        map.set(cal.id, cal.color);
      }
    }
    return map;
  }, [calendars]);

  const personalCalMap = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string }>();
    for (const cal of personalCalendars) {
      map.set(cal.id, cal);
    }
    return map;
  }, [personalCalendars]);

  const personalEventsByDate = useMemo(() => {
    const weekSet = new Set(weekDates);
    const map = new Map<string, ScheduleEventItem[]>();
    let total = 0;
    for (const ev of personalEvents) {
      const startMs = new Date(ev.start_time).getTime();
      if (!Number.isFinite(startMs)) continue;
      const dateStr = getLocalDateParts(new Date(startMs), timeZone).dateStr;
      if (!weekSet.has(dateStr)) continue;
      const list = map.get(dateStr) ?? [];
      list.push(ev);
      map.set(dateStr, list);
      total += 1;
    }
    return { map, total };
  }, [personalEvents, weekDates, timeZone]);

  const unmatchedWorkEvents = useMemo(
    () =>
      findUnmatchedWorkEventsInWeek({
        events,
        employees,
        calendars,
        ownWorkCalendarIds,
        weekStartDate,
        timeZone,
      }),
    [events, employees, calendars, ownWorkCalendarIds, weekStartDate, timeZone],
  );

  const [compareEmployeeId, setCompareEmployeeId] = useState('');
  const [minRestHours, setMinRestHours] = useState<MinRestHours>(12);
  const [onlyBothOff, setOnlyBothOff] = useState(false);

  const rows = useMemo(
    () =>
      buildWeeklyScheduleMatrix({
        employees,
        departments,
        events,
        calendars,
        ownWorkCalendarIds,
        weekStartDate,
        timeZone,
        minRestMinutes: minRestHours * 60,
      }),
    [
      employees,
      departments,
      events,
      calendars,
      ownWorkCalendarIds,
      weekStartDate,
      timeZone,
      minRestHours,
    ],
  );

  const ownRow = useMemo(
    () =>
      rows.find((r) => isOwnMatrixEmployee({ employee: r.employee, userId, rosterName })) ?? null,
    [rows, userId, rosterName],
  );

  const comparableRows = useMemo(
    () => (ownRow ? rows.filter((r) => r.employee.id !== ownRow.employee.id) : []),
    [rows, ownRow],
  );

  const compareRow = useMemo(
    () =>
      compareEmployeeId
        ? (comparableRows.find((r) => r.employee.id === compareEmployeeId) ?? null)
        : null,
    [comparableRows, compareEmployeeId],
  );

  const comparison = useMemo(
    () =>
      ownRow && compareRow
        ? compareMatrixEmployeeRows({ ownRow, compareRow, weekDates, timeZone })
        : null,
    [ownRow, compareRow, weekDates, timeZone],
  );

  const groupedSections = useMemo(() => {
    const deptOrder = new Map<string, number>();
    const sortedDepts = [...departments].sort((a, b) => {
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.name.localeCompare(b.name, 'es');
    });
    sortedDepts.forEach((d, idx) => deptOrder.set(d.id, idx));

    const buckets = new Map<string, { label: string; color: string; order: number; rows: WeeklyMatrixRow[] }>();

    for (const row of rows) {
      const key = row.department?.id ?? '__none__';
      const existing = buckets.get(key);
      if (existing) {
        existing.rows.push(row);
      } else {
        buckets.set(key, {
          label: row.department?.name ?? 'Cocina',
          color: row.department?.color ?? '#DC2626',
          order: row.department ? (deptOrder.get(row.department.id) ?? 999) : 1000,
          rows: [row],
        });
      }
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.order - b.order)
      .map((section) => ({
        ...section,
        rows: [...section.rows].sort((a, b) => {
          const aOwn = isOwnMatrixEmployee({ employee: a.employee, userId, rosterName });
          const bOwn = isOwnMatrixEmployee({ employee: b.employee, userId, rosterName });
          if (aOwn === bOwn) return 0;
          return aOwn ? -1 : 1;
        }),
      }));
  }, [departments, rows, userId, rosterName]);

  const complianceAlerts = useMemo(() => {
    const items: Array<{ id: string; severity: 'warning' | 'critical'; text: string }> = [];
    for (const row of rows) {
      for (const alert of row.restAlerts) {
        items.push({
          id: `rest-${row.employee.id}-${alert.previousDate}-${alert.nextDate}`,
          severity: alert.severity,
          text: `${row.employee.full_name} · ${formatShortDateEs(alert.previousDate)} → ${formatShortDateEs(alert.nextDate)}: ${formatDurationMinutesCompact(alert.restMinutes)} de descanso (< ${minRestHours}h)`,
        });
      }
      if (row.weeklyAlert) {
        items.push({
          id: `weekly-${row.employee.id}-${row.weeklyAlert.weekStartDate}`,
          severity: 'critical',
          text: `${row.employee.full_name}: ${formatDurationMinutesCompact(row.weeklyAlert.totalMinutes)} programadas (> 40h/sem)`,
        });
      }
    }
    return items;
  }, [rows, minRestHours]);

  if (employees.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border-subtle bg-surface-card px-4 py-8 text-center text-sm text-slate-500">
        No hay empleados activos para mostrar en el cuadrante semanal.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-card px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          {ownRow && comparableRows.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="matrix-compare-select"
                className="text-xs font-semibold text-ink-muted"
              >
                Comparar con…
              </label>
              <select
                id="matrix-compare-select"
                aria-label="Comparar con"
                value={compareEmployeeId}
                onChange={(e) => {
                  setCompareEmployeeId(e.target.value);
                  if (!e.target.value) setOnlyBothOff(false);
                }}
                className="min-h-9 rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-xs font-medium text-ink outline-none focus:border-[#1E3A8A]"
              >
                <option value="">Sin comparación</option>
                {comparableRows.map((row) => (
                  <option key={row.employee.id} value={row.employee.id}>
                    {row.employee.full_name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <label
              htmlFor="matrix-min-rest-select"
              className="text-xs font-semibold text-ink-muted"
            >
              Descanso mín.
            </label>
            <select
              id="matrix-min-rest-select"
              aria-label="Descanso mínimo entre turnos"
              value={minRestHours}
              onChange={(e) => setMinRestHours(Number(e.target.value) as MinRestHours)}
              className="min-h-9 rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-xs font-medium tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
            >
              {ALLOWED_MIN_REST_HOURS.map((hours) => (
                <option key={hours} value={hours}>
                  {hours} h
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => {
                setExportingFormat('pdf');
                try {
                  const coverage = computeDailyShiftCoverage(rows, weekDates, timeZone);
                  exportWeeklyMatrixPdf({
                    organizationName,
                    weekStartDate,
                    weekDates,
                    rows,
                    coverage,
                    timeZone,
                    contractHoursByUserId,
                  });
                } finally {
                  setExportingFormat(null);
                }
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-xs font-semibold text-ink transition hover:bg-surface-card disabled:opacity-50"
            >
              <FileDown className="h-3.5 w-3.5 text-brand-primary" />
              Exportar PDF
            </button>
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => {
                setExportingFormat('png');
                try {
                  const coverage = computeDailyShiftCoverage(rows, weekDates, timeZone);
                  exportWeeklyMatrixPng({
                    organizationName,
                    weekStartDate,
                    weekDates,
                    rows,
                    coverage,
                    timeZone,
                    contractHoursByUserId,
                  });
                } finally {
                  setExportingFormat(null);
                }
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-xs font-semibold text-ink transition hover:bg-surface-card disabled:opacity-50"
            >
              <ImageDown className="h-3.5 w-3.5 text-brand-primary" />
              Exportar PNG
            </button>
          </div>
        </div>

        {comparison ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs font-medium tabular-nums text-ink-muted">
              {comparison.bothOffDates.length > 0
                ? `Coincidís libres: ${comparison.bothOffDates.map(formatCompactDayEs).join(', ')}`
                : 'Sin días libres en común'}
              {comparison.overlapDates.length > 0
                ? ` · ${comparison.overlapDates.length} ${comparison.overlapDates.length === 1 ? 'día con coincidencia' : 'días con coincidencia'}`
                : ''}
            </p>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-ink-muted">
              <input
                type="checkbox"
                checked={onlyBothOff}
                onChange={(e) => setOnlyBothOff(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
              />
              Solo libres en común
            </label>
          </div>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-surface-card shadow-sm">
        <table className="w-full min-w-[720px] border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr className="bg-surface-muted text-slate-600">
              <th className="sticky left-0 z-20 w-24 min-w-[96px] max-w-[96px] border-b border-r border-border-subtle bg-surface-muted bg-clip-padding px-2 py-2 font-semibold text-ink shadow-[2px_0_6px_-2px_rgba(15,23,42,0.06)] sm:w-36 sm:min-w-[144px] sm:max-w-[144px] sm:px-3">
                Empleado
              </th>
              {weekDates.map((dateStr, idx) => {
                const dayNum = Number(dateStr.slice(8, 10));
                const isBothOffCol =
                  comparison !== null && comparison.days[dateStr]?.kind === 'bothOff';
                const dimCol = onlyBothOff && comparison !== null && !isBothOffCol;
                return (
                  <th
                    key={dateStr}
                    className={`border-b border-border-subtle px-1.5 py-2.5 text-center font-semibold transition-opacity ${
                      isBothOffCol && onlyBothOff
                        ? 'bg-emerald-50/60'
                        : 'bg-surface-muted'
                    } ${dimCol ? 'opacity-35' : ''}`}
                  >
                    <span className="block text-[11px] text-slate-500">{WEEKDAY_LETTERS[idx]}</span>
                    <span className="block tabular-nums text-xs text-ink">{dayNum}</span>
                  </th>
                );
              })}
              <th className="w-24 border-b border-border-subtle bg-surface-muted px-3 py-2.5 text-right font-semibold text-ink">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {groupedSections.map((section) => (
              <SectionRows
                key={section.label}
                label={section.label}
                color={section.color}
                rows={section.rows}
                weekDates={weekDates}
                timeZone={timeZone}
                canManage={canManage}
                userId={userId}
                rosterName={rosterName}
                calendarColorById={calendarColorById}
                comparison={comparison}
                minRestHours={minRestHours}
                onlyBothOff={onlyBothOff}
                onCellClick={onCellClick}
                canProposeSwap={canProposeSwap}
                onProposeSwap={onProposeSwap}
                contractHoursByUserId={contractHoursByUserId}
              />
            ))}
            {personalEventsByDate.total > 0 ? (
              <>
                <tr className="bg-emerald-50">
                  <td colSpan={9} className="border-b border-t border-emerald-200 bg-emerald-50 px-3 py-1.5">
                    <span className="sticky left-3 inline-flex items-center gap-2 text-[11px] font-bold tracking-wider text-emerald-700 uppercase">
                      <span className="h-2 w-2 rounded-full bg-emerald-600" />
                      Personal (tu agenda) ({personalEventsByDate.total})
                    </span>
                  </td>
                </tr>
                <tr className="bg-emerald-50/40">
                  <td className="sticky left-0 z-10 w-24 min-w-[96px] max-w-[96px] border-b border-r border-emerald-200 bg-emerald-50/80 bg-clip-padding px-2 py-2 font-medium text-emerald-900 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.06)] sm:w-36 sm:min-w-[144px] sm:max-w-[144px] sm:px-3">
                    Eventos privados
                  </td>
                  {weekDates.map((dateStr) => {
                    const dayPersonal = personalEventsByDate.map.get(dateStr) ?? [];
                    return (
                      <td
                        key={dateStr}
                        className="border-b border-emerald-200/70 px-1 py-1.5 align-top"
                      >
                        {dayPersonal.length === 0 ? (
                          <span className="block py-1 text-center text-[10px] text-emerald-600/50">
                            —
                          </span>
                        ) : (
                          <ul className="space-y-1">
                            {dayPersonal.map((ev) => {
                              const cal = ev.calendar_id ? personalCalMap.get(ev.calendar_id) : undefined;
                              const dotColor = cal?.color ?? '#059669';
                              return (
                                <li
                                  key={ev.id}
                                  className="rounded-md border border-emerald-200 bg-surface-card/90 px-1.5 py-1 text-left text-[10px] text-emerald-900"
                                >
                                  <div className="flex items-center gap-1">
                                    <span
                                      className="h-2 w-2 shrink-0 rounded-full"
                                      style={{ backgroundColor: dotColor }}
                                    />
                                    <span className="truncate font-semibold">{ev.title}</span>
                                  </div>
                                  <span className="block tabular-nums text-emerald-700/80">
                                    {formatTimeInZone(ev.start_time, timeZone)}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </td>
                    );
                  })}
                  <td className="border-b border-emerald-200/70 px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">
                    {personalEventsByDate.total}
                  </td>
                </tr>
              </>
            ) : null}
          </tbody>
          <tfoot>
            {(() => {
              const coverage = computeDailyShiftCoverage(rows, weekDates, timeZone);
              const totalWeeklyAssignments = coverage.reduce((sum, d) => sum + d.totalCount, 0);
              return (
                <tr className="bg-surface-muted/80 font-semibold">
                  <td className="sticky left-0 z-10 border-t border-r border-border-subtle bg-surface-muted px-3 py-2 text-ink">
                    <div className="text-xs font-bold">Cobertura</div>
                    <div className="text-[10px] font-normal text-ink-subtle">M · N</div>
                  </td>
                  {coverage.map((day) => (
                    <td
                      key={day.dateStr}
                      aria-label={`${day.middayCount} personas mediodía, ${day.nightCount} personas noche`}
                      className="border-t border-r border-border-subtle px-2 py-2 text-center"
                    >
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-brand-primary dark:bg-blue-950/50 dark:text-blue-200">
                          M: {day.middayCount}
                        </span>
                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-ink-muted dark:bg-slate-800 dark:text-slate-200">
                          N: {day.nightCount}
                        </span>
                      </div>
                    </td>
                  ))}
                  <td className="border-t border-border-subtle px-3 py-2 text-right text-xs tabular-nums text-ink">
                    {totalWeeklyAssignments}
                  </td>
                </tr>
              );
            })()}
          </tfoot>
        </table>
      </div>

      {unmatchedWorkEvents.length > 0 ? (
        <div className="space-y-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <p>
              Hay <span className="font-bold tabular-nums">{unmatchedWorkEvents.length}</span>{' '}
              {unmatchedWorkEvents.length === 1
                ? 'turno de trabajo esta semana en un calendario sin vincular'
                : 'turnos de trabajo esta semana en calendarios sin vincular'}{' '}
              a ningún empleado del cuadrante. Por ese motivo algunos días pueden mostrarse como{' '}
              <span className="font-semibold">Libre</span>.
            </p>
          </div>
          {(canManage || isCoworkerGroup) &&
          Boolean(onLinkUnmatchedEvents) &&
          activeEmployees.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <select
                aria-label="Seleccionar empleado para vincular turnos"
                value={selectedLinkEmployeeId || activeEmployees[0]?.id || ''}
                onChange={(e) => {
                  setSelectedLinkEmployeeId(e.target.value);
                  setLinkFeedback(null);
                }}
                disabled={linkingUnmatched}
                className="min-h-9 rounded-lg border border-amber-300 bg-surface-card px-2.5 text-xs font-medium text-ink outline-none focus:border-[#1E3A8A]"
              >
                {activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={linkingUnmatched}
                onClick={async () => {
                  const targetEmployeeId = selectedLinkEmployeeId || activeEmployees[0]?.id;
                  if (!targetEmployeeId || !onLinkUnmatchedEvents) return;
                  setLinkingUnmatched(true);
                  setLinkFeedback(null);
                  try {
                    const res = await onLinkUnmatchedEvents({
                      eventIds: unmatchedWorkEvents.map((ev) => ev.id),
                      employeeId: targetEmployeeId,
                    });
                    if (!res.ok) {
                      setLinkFeedback(res.error ?? 'No se pudieron vincular los turnos.');
                    }
                  } finally {
                    setLinkingUnmatched(false);
                  }
                }}
                className="inline-flex min-h-9 items-center justify-center rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-900 disabled:opacity-60"
              >
                {linkingUnmatched ? 'Vinculando…' : 'Vincular ahora'}
              </button>
              {linkFeedback ? (
                <span className="text-xs font-medium text-rose-700">{linkFeedback}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {complianceAlerts.length > 0 ? (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <div className="flex items-center gap-2 text-xs font-bold tracking-wide text-amber-900 uppercase">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            <span>Alertas de cumplimiento ({complianceAlerts.length})</span>
          </div>
          <ul className="space-y-1.5 text-xs text-amber-950">
            {complianceAlerts.map((item) => (
              <li key={item.id} className="flex items-start gap-2">
                <span
                  className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                    item.severity === 'critical' ? 'bg-rose-600' : 'bg-amber-500'
                  }`}
                />
                <span className="tabular-nums">{item.text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SectionRows({
  label,
  color,
  rows,
  weekDates,
  timeZone,
  canManage,
  userId,
  rosterName,
  calendarColorById,
  comparison,
  minRestHours,
  onlyBothOff,
  onCellClick,
  canProposeSwap = false,
  onProposeSwap,
  contractHoursByUserId = {},
}: {
  label: string;
  color: string;
  rows: WeeklyMatrixRow[];
  weekDates: string[];
  timeZone: string;
  canManage: boolean;
  userId?: string;
  rosterName?: string | null;
  calendarColorById: Map<string, string>;
  comparison: MatrixEmployeeComparisonResult | null;
  minRestHours: MinRestHours;
  onlyBothOff: boolean;
  onCellClick: WeeklyScheduleMatrixProps['onCellClick'];
  canProposeSwap?: boolean;
  onProposeSwap?: WeeklyScheduleMatrixProps['onProposeSwap'];
  contractHoursByUserId?: Record<string, number>;
}) {
  return (
    <>
      <tr className="bg-surface-muted">
        <td colSpan={9} className="border-b border-border-subtle bg-surface-muted px-3 py-1.5">
          <span className="sticky left-3 inline-flex items-center gap-2 text-[11px] font-bold tracking-wider text-slate-600 uppercase">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
            {label} ({rows.length})
          </span>
        </td>
      </tr>
      {rows.map((row) => {
        const hasCriticalRest = row.restAlerts.some((a) => a.severity === 'critical');
        const isOwnRow = isOwnMatrixEmployee({ employee: row.employee, userId, rosterName });
        return (
          <tr key={row.employee.id} className={isOwnRow ? 'bg-blue-50/50' : 'bg-surface-card'}>
            <td
              className={`sticky left-0 z-10 w-24 min-w-[96px] max-w-[96px] border-b border-r border-border-subtle bg-clip-padding px-2 py-2 font-medium text-ink shadow-[2px_0_6px_-2px_rgba(15,23,42,0.06)] sm:w-36 sm:min-w-[144px] sm:max-w-[144px] sm:px-3 ${
                isOwnRow ? 'bg-blue-50/50' : 'bg-surface-card'
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: row.employee.color }}
                />
                <span className="truncate">{row.employee.full_name}</span>
                {isOwnRow ? (
                  <span className="shrink-0 rounded-md bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-brand-primary">
                    Tú
                  </span>
                ) : null}
              </div>
              {(() => {
                const contractHours = row.employee.user_id
                  ? contractHoursByUserId[row.employee.user_id]
                  : undefined;
                if (!contractHours || contractHours <= 0) return null;
                const progress = formatWeeklyContractProgress(row.totalMinutes, contractHours);
                return (
                  <p
                    className={`mt-0.5 pl-4.5 text-[10px] font-semibold tabular-nums ${
                      progress.isOverContract
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-ink-subtle'
                    }`}
                  >
                    {progress.label}
                  </p>
                );
              })()}
            </td>
            {weekDates.map((dateStr) => {
              const block = row.days[dateStr] ?? null;
              const period = block ? getShiftPeriodInfo(block, timeZone) : null;
              const isOvernight = block
                ? block.segments.some((seg) =>
                    isOvernightShiftInZone({
                      startIso: seg.start_time,
                      endIso: seg.end_time,
                      timeZone,
                    }),
                  )
                : false;
              const firstCalId = block?.segments[0]?.calendar_id ?? null;
              const accentColor =
                (firstCalId ? calendarColorById.get(firstCalId) : undefined) ?? row.employee.color;
              const isComparedPair =
                comparison !== null &&
                (row.employee.id === comparison.ownEmployeeId ||
                  row.employee.id === comparison.compareEmployeeId);
              const dayComparison = isComparedPair ? comparison.days[dateStr] : undefined;
              const cellHighlightClass =
                dayComparison?.kind === 'bothOff'
                  ? 'ring-2 ring-emerald-400/70'
                  : dayComparison?.kind === 'overlap'
                    ? 'ring-2 ring-indigo-400/70'
                    : '';
              const cellStyle = !period
                ? 'border-transparent bg-transparent text-slate-400 hover:bg-surface-muted'
                : period.label === 'Mañana'
                  ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : period.label === 'Tarde'
                    ? 'border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100'
                    : period.label === 'Noche'
                      ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                      : 'border-blue-200 bg-blue-50 text-brand-primary hover:bg-blue-100';

              const isBothOffCol =
                comparison !== null && comparison.days[dateStr]?.kind === 'bothOff';
              const dimCol = onlyBothOff && comparison !== null && !isBothOffCol;
              return (
                <td
                  key={dateStr}
                  className={`border-b border-border-subtle/70 px-1 py-1.5 text-center align-middle transition-opacity ${
                    isBothOffCol && onlyBothOff ? 'bg-emerald-50/40' : 'bg-surface-card'
                  } ${dimCol ? 'opacity-35' : ''}`}
                >
                  <button
                    type="button"
                    disabled={!canManage}
                    onClick={() => onCellClick({ employee: row.employee, dateStr, block })}
                    title={
                      block
                        ? `${block.displayLabel}${isOvernight ? ' · Nocturno (+1d)' : ''}`
                        : 'Libre'
                    }
                    style={period ? { borderLeftWidth: 4, borderLeftColor: accentColor } : undefined}
                    className={`inline-flex min-h-11 w-full min-w-[76px] flex-col items-center justify-center gap-0.5 rounded-lg border px-1.5 py-1 text-[11px] font-semibold transition ${cellStyle} ${cellHighlightClass} ${
                      canManage ? 'cursor-pointer active:scale-[0.98]' : 'cursor-default'
                    }`}
                  >
                    {!period ? (
                      <span className="font-medium">Libre</span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 leading-tight">
                          {period.label === 'Noche' || isOvernight ? (
                            <Moon className="h-3 w-3 shrink-0" />
                          ) : null}
                          <span>{period.label}</span>
                        </span>
                        <span className="text-[10px] leading-tight font-medium tabular-nums opacity-85">
                          {period.hoursText}
                          {isOvernight ? ' (+1d)' : ''}
                        </span>
                      </>
                    )}
                    {dayComparison?.kind === 'bothOff' ? (
                      <span className="text-[9px] font-bold text-emerald-700">Ambos libres</span>
                    ) : dayComparison?.kind === 'overlap' ? (
                      <span className="text-[9px] font-bold tabular-nums text-indigo-700">
                        Coincidencia {dayComparison.overlapRangeLabel}
                      </span>
                    ) : null}
                  </button>
                  {isOwnRow && block && canProposeSwap && onProposeSwap ? (
                    <button
                      type="button"
                      onClick={() => onProposeSwap({ employee: row.employee, dateStr, block })}
                      className="mt-1 inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-50"
                    >
                      Proponer cambio
                    </button>
                  ) : null}
                </td>
              );
            })}
            <td className="border-b border-border-subtle/70 bg-surface-card px-3 py-2 text-right align-middle">
              <div className="inline-flex flex-col items-end gap-0.5">
                <span className="font-bold tabular-nums text-ink">
                  {formatDurationMinutesCompact(row.totalMinutes)}
                </span>
                <div className="flex items-center gap-1">
                  {row.weeklyAlert ? (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                      &gt;40h
                    </span>
                  ) : null}
                  {row.restAlerts.length > 0 ? (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        hasCriticalRest
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      &lt;{minRestHours}h
                    </span>
                  ) : null}
                </div>
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}
