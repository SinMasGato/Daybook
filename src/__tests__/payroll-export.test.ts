import { describe, expect, it } from 'vitest';
import {
  buildMonthlyPayrollReport,
  buildPayrollMonthlyCsv,
  type PayrollExportMeta,
} from '../lib/services/payrollExportService';
import type { MemberWithProfile } from '../lib/services/hrService';
import type {
  DepartmentRow,
  EmployeeRow,
  OvertimeEntryRow,
} from '../lib/services/organizationService';
import type { TimeClockEntryRow } from '../lib/services/timeClockService';

const ORG_ID = 'org-1';
const DEPT_COCINA = 'dept-cocina';

const baseDepartments: DepartmentRow[] = [
  {
    id: DEPT_COCINA,
    organization_id: ORG_ID,
    name: 'Cocina',
    color: '#DC2626',
    sort_order: 10,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const baseMembers: MemberWithProfile[] = [
  {
    id: 'mem-1',
    organization_id: ORG_ID,
    user_id: 'user-1',
    role: 'employee',
    department_id: DEPT_COCINA,
    job_title: 'Cocinero',
    weekly_contract_hours: 40,
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    full_name: 'Carlos Ruiz',
    email: 'carlos@ejemplo.com',
    phone: null,
  },
  {
    id: 'mem-2',
    organization_id: ORG_ID,
    user_id: 'user-2',
    role: 'employee',
    department_id: null,
    job_title: '=SUM(1,1)',
    weekly_contract_hours: 20,
    status: 'inactive',
    created_at: '2026-01-01T00:00:00Z',
    full_name: 'Ana Gómez',
    email: null,
    phone: null,
  },
  {
    id: 'mem-3',
    organization_id: ORG_ID,
    user_id: 'user-3',
    role: 'employee',
    department_id: null,
    job_title: 'Ayudante',
    weekly_contract_hours: 40,
    status: 'inactive',
    created_at: '2026-01-01T00:00:00Z',
    full_name: 'Luis Sin Actividad',
    email: null,
    phone: null,
  },
];

const baseEmployees: EmployeeRow[] = [
  {
    id: 'emp-1',
    organization_id: ORG_ID,
    department_id: DEPT_COCINA,
    user_id: 'user-1',
    legacy_calendar_id: 'cal-1',
    full_name: 'Carlos Ruiz',
    color: '#DC2626',
    is_active: true,
    external_provider: null,
    external_id: null,
    external_synced_at: null,
    created_at: '2026-01-01T00:00:00Z',
  },
];

describe('buildMonthlyPayrollReport', () => {
  it('agrupa planificadas, fichadas, extras aprobadas, disfrutadas, neto y excluye anuladas/rechazadas', () => {
    const events = [
      {
        employee_id: 'emp-1',
        calendar_id: 'cal-1',
        organization_id: ORG_ID,
        start_time: '2026-12-10T08:00:00Z',
        end_time: '2026-12-10T16:00:00Z',
      },
      // Evento de otro mes (ignorar)
      {
        employee_id: 'emp-1',
        calendar_id: 'cal-1',
        organization_id: ORG_ID,
        start_time: '2026-11-10T08:00:00Z',
        end_time: '2026-11-10T16:00:00Z',
      },
    ];

    const clockEntries: TimeClockEntryRow[] = [
      {
        id: 'clk-1',
        organization_id: ORG_ID,
        user_id: 'user-1',
        employee_id: 'emp-1',
        shift_id: null,
        clock_in: '2026-12-10T08:00:00Z',
        clock_out: '2026-12-10T16:30:00Z',
        planned_start: null,
        planned_end: null,
        worked_minutes: 510,
        overtime_generated_minutes: 30,
        generated_overtime_id: null,
        status: 'clocked_out',
        notes: null,
        created_at: '2026-12-10T08:00:00Z',
      },
      {
        id: 'clk-2',
        organization_id: ORG_ID,
        user_id: 'user-2',
        employee_id: null,
        shift_id: null,
        clock_in: '2026-12-05T09:00:00Z',
        clock_out: '2026-12-05T13:00:00Z',
        planned_start: null,
        planned_end: null,
        worked_minutes: 240,
        overtime_generated_minutes: 0,
        generated_overtime_id: null,
        status: 'clocked_out',
        notes: null,
        created_at: '2026-12-05T09:00:00Z',
      },
    ];

    const overtimeEntries: OvertimeEntryRow[] = [
      {
        id: 'ot-1',
        user_id: 'user-1',
        organization_id: ORG_ID,
        event_id: null,
        entry_date: '2026-12-10',
        entry_type: 'earned',
        minutes: 90,
        status: 'approved',
        notes: null,
        created_at: '2026-12-10T17:00:00Z',
      },
      {
        id: 'ot-2',
        user_id: 'user-1',
        organization_id: ORG_ID,
        event_id: null,
        entry_date: '2026-12-11',
        entry_type: 'used',
        minutes: 30,
        status: 'approved',
        notes: null,
        created_at: '2026-12-11T17:00:00Z',
      },
      // Pendiente: NO suma al neto aprobado
      {
        id: 'ot-3',
        user_id: 'user-1',
        organization_id: ORG_ID,
        event_id: null,
        entry_date: '2026-12-12',
        entry_type: 'earned',
        minutes: 45,
        status: 'pending',
        notes: null,
        created_at: '2026-12-12T17:00:00Z',
      },
      // Rechazada: excluida
      {
        id: 'ot-4',
        user_id: 'user-1',
        organization_id: ORG_ID,
        event_id: null,
        entry_date: '2026-12-13',
        entry_type: 'earned',
        minutes: 120,
        status: 'rejected',
        notes: null,
        created_at: '2026-12-13T17:00:00Z',
      },
      // Anulada: excluida
      {
        id: 'ot-5',
        user_id: 'user-1',
        organization_id: ORG_ID,
        event_id: null,
        entry_date: '2026-12-14',
        entry_type: 'earned',
        minutes: 60,
        status: 'approved',
        voided_at: '2026-12-15T10:00:00Z',
        notes: null,
        created_at: '2026-12-14T17:00:00Z',
      },
    ];

    const report = buildMonthlyPayrollReport({
      month: '2026-12',
      timeZone: 'Europe/Madrid',
      members: baseMembers,
      employees: baseEmployees,
      departments: baseDepartments,
      events,
      clockEntries,
      overtimeEntries,
    });

    // Ana (inactiva con fichaje) + Carlos (activo); Luis (inactivo sin actividad) excluido
    expect(report).toHaveLength(2);
    expect(report[0].fullName).toBe('Ana Gómez');
    expect(report[0].clockedMinutes).toBe(240);

    expect(report[1]).toEqual({
      userId: 'user-1',
      fullName: 'Carlos Ruiz',
      departmentName: 'Cocina',
      jobTitle: 'Cocinero',
      plannedMinutes: 480,
      clockedMinutes: 510,
      approvedEarnedMinutes: 90,
      approvedUsedMinutes: 30,
      netApprovedMinutes: 60,
      pendingMinutes: 45,
    });
  });
});

describe('buildPayrollMonthlyCsv', () => {
  it('incluye BOM UTF-8, sello de trazabilidad y sanitiza fórmulas peligrosas', () => {
    const meta: PayrollExportMeta = {
      organizationName: 'Restaurante Norte',
      month: '2026-12',
      monthLabel: 'Diciembre 2026',
      issuerName: 'Elena Dueña',
      issuerRoleLabel: 'Propietario',
      issuedAtIso: '2026-12-21T10:00:00Z',
      issuedAtLabel: '21 dic 2026 11:00',
    };

    const csv = buildPayrollMonthlyCsv(
      [
        {
          userId: 'user-2',
          fullName: '+cmd|evil',
          departmentName: 'Sin departamento',
          jobTitle: '=SUM(1,1)',
          plannedMinutes: 0,
          clockedMinutes: 240,
          approvedEarnedMinutes: 60,
          approvedUsedMinutes: 0,
          netApprovedMinutes: 60,
          pendingMinutes: 15,
        },
      ],
      meta,
    );

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Emitido por;"Elena Dueña (Propietario)"');
    expect(csv).toContain('Excluye anulados;"Si"');
    expect(csv).toContain('"\'+cmd|evil"');
    expect(csv).toContain('"\'=SUM(1,1)"');
  });
});
