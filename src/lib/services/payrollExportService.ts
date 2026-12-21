import { formatMinutesToHoursMinutes, getLocalDateParts } from '@/lib/time';
import { sanitizeCsvCell } from '@/lib/services/overtimeService';
import type { MemberWithProfile } from '@/lib/services/hrService';
import type {
  DepartmentRow,
  EmployeeRow,
  OvertimeEntryRow,
} from '@/lib/services/organizationService';
import type { TimeClockEntryRow } from '@/lib/services/timeClockService';

export interface MonthlyPayrollRow {
  userId: string;
  fullName: string;
  departmentName: string;
  jobTitle: string;
  plannedMinutes: number;
  clockedMinutes: number;
  approvedEarnedMinutes: number;
  approvedUsedMinutes: number;
  netApprovedMinutes: number;
  pendingMinutes: number;
}

export interface PayrollExportMeta {
  organizationName: string;
  month: string;
  monthLabel: string;
  issuerName: string;
  issuerRoleLabel: string;
  issuedAtIso: string;
  issuedAtLabel: string;
}

export interface PayrollEventInput {
  employee_id?: string | null;
  calendar_id: string;
  start_time: string;
  end_time: string;
  organization_id?: string | null;
}

/**
 * Construye el informe mensual consolidado por empleado para gestoría:
 * horas planificadas, fichadas, extras aprobadas, disfrutadas, saldo neto y pendientes.
 * Excluye estrictamente registros anulados (voided_at) y rechazados del neto aprobado.
 */
export function buildMonthlyPayrollReport(params: {
  month: string;
  timeZone: string;
  members: MemberWithProfile[];
  employees: EmployeeRow[];
  departments: DepartmentRow[];
  events: PayrollEventInput[];
  clockEntries: TimeClockEntryRow[];
  overtimeEntries: OvertimeEntryRow[];
}): MonthlyPayrollRow[] {
  const { month, timeZone, members, employees, departments, events, clockEntries, overtimeEntries } =
    params;

  const deptNameById = new Map<string, string>();
  for (const dept of departments) {
    deptNameById.set(dept.id, dept.name);
  }

  const rows: MonthlyPayrollRow[] = [];

  for (const member of members) {
    const linkedEmployees = employees.filter((emp) => emp.user_id === member.user_id);
    const linkedEmpIds = new Set(linkedEmployees.map((emp) => emp.id));
    const linkedCalIds = new Set(
      linkedEmployees
        .map((emp) => emp.legacy_calendar_id)
        .filter((calId): calId is string => Boolean(calId)),
    );

    let plannedMinutes = 0;
    let hasMonthEvent = false;
    for (const ev of events) {
      if (!ev.organization_id) continue;
      const matchesEmployee =
        (ev.employee_id && linkedEmpIds.has(ev.employee_id)) || linkedCalIds.has(ev.calendar_id);
      if (!matchesEmployee) continue;

      const startDate = new Date(ev.start_time);
      const endDate = new Date(ev.end_time);
      const startMs = startDate.getTime();
      const endMs = endDate.getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;

      const localStart = getLocalDateParts(startDate, timeZone).dateStr;
      if (!localStart.startsWith(month)) continue;

      hasMonthEvent = true;
      plannedMinutes += Math.round((endMs - startMs) / 60000);
    }

    let clockedMinutes = 0;
    let hasMonthClock = false;
    for (const entry of clockEntries) {
      if (entry.voided_at || entry.status === 'voided') continue;
      const matchesUser = entry.user_id === member.user_id;
      const matchesEmployee = Boolean(entry.employee_id && linkedEmpIds.has(entry.employee_id));
      if (!matchesUser && !matchesEmployee) continue;
      const localClockIn = getLocalDateParts(new Date(entry.clock_in), timeZone).dateStr;
      if (!localClockIn.startsWith(month)) continue;

      hasMonthClock = true;
      clockedMinutes += Math.max(0, entry.worked_minutes ?? 0);
    }

    let approvedEarnedMinutes = 0;
    let approvedUsedMinutes = 0;
    let pendingMinutes = 0;
    let hasMonthOvertime = false;

    for (const entry of overtimeEntries) {
      if (entry.user_id !== member.user_id) continue;
      if (!entry.entry_date.startsWith(month)) continue;
      if (entry.voided_at) continue;

      hasMonthOvertime = true;
      const status = entry.status ?? 'approved';
      if (status === 'approved') {
        if (entry.entry_type === 'earned') {
          approvedEarnedMinutes += entry.minutes;
        } else {
          approvedUsedMinutes += entry.minutes;
        }
      } else if (status === 'pending') {
        pendingMinutes += entry.minutes;
      }
    }

    const isActive = (member.status ?? 'active') === 'active';
    const hasActivityInMonth = hasMonthEvent || hasMonthClock || hasMonthOvertime;
    if (!isActive && !hasActivityInMonth) continue;

    const deptId = member.department_id ?? linkedEmployees[0]?.department_id ?? null;
    const departmentName = (deptId ? deptNameById.get(deptId) : undefined) ?? 'Sin departamento';

    rows.push({
      userId: member.user_id,
      fullName: member.full_name,
      departmentName,
      jobTitle: member.job_title?.trim() || '—',
      plannedMinutes,
      clockedMinutes,
      approvedEarnedMinutes,
      approvedUsedMinutes,
      netApprovedMinutes: approvedEarnedMinutes - approvedUsedMinutes,
      pendingMinutes,
    });
  }

  return rows.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
}

/**
 * Genera el CSV mensual para gestoría compatible con Excel en español
 * (BOM UTF-8, separador ';', trazabilidad de emisión y protección contra Formula Injection).
 */
export function buildPayrollMonthlyCsv(rows: MonthlyPayrollRow[], meta: PayrollExportMeta): string {
  const metadataLines = [
    ['Informe Gestoria', sanitizeCsvCell(`${meta.organizationName} · ${meta.monthLabel}`)].join(';'),
    ['Empresa', sanitizeCsvCell(meta.organizationName)].join(';'),
    ['Mes', sanitizeCsvCell(meta.month)].join(';'),
    ['Emitido por', sanitizeCsvCell(`${meta.issuerName} (${meta.issuerRoleLabel})`)].join(';'),
    ['Fecha emision', sanitizeCsvCell(meta.issuedAtLabel)].join(';'),
    ['Excluye anulados', sanitizeCsvCell('Si')].join(';'),
    '',
  ];

  const header = [
    'Empleado',
    'Departamento',
    'Puesto',
    'Horas planificadas',
    'Horas fichadas',
    'Extras aprobadas',
    'Disfrutadas',
    'Saldo neto',
    'Pendientes',
  ].join(';');

  const body = rows.map((row) => {
    const netPrefix = row.netApprovedMinutes > 0 ? '+' : row.netApprovedMinutes < 0 ? '-' : '';
    const netText = `${netPrefix}${formatMinutesToHoursMinutes(Math.abs(row.netApprovedMinutes))}`;

    return [
      sanitizeCsvCell(row.fullName),
      sanitizeCsvCell(row.departmentName),
      sanitizeCsvCell(row.jobTitle),
      sanitizeCsvCell(formatMinutesToHoursMinutes(row.plannedMinutes)),
      sanitizeCsvCell(formatMinutesToHoursMinutes(row.clockedMinutes)),
      sanitizeCsvCell(`+${formatMinutesToHoursMinutes(row.approvedEarnedMinutes)}`),
      sanitizeCsvCell(`-${formatMinutesToHoursMinutes(row.approvedUsedMinutes)}`),
      sanitizeCsvCell(netText),
      sanitizeCsvCell(formatMinutesToHoursMinutes(row.pendingMinutes)),
    ].join(';');
  });

  return `\uFEFF${[...metadataLines, header, ...body].join('\n')}`;
}
