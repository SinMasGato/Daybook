import { describe, expect, it } from 'vitest';
import {
  groupCompanyTodayEvents,
  type DashboardWindowEventItem,
} from '@/lib/services/dashboardService';
import type { EmployeeRow } from '@/lib/services/organizationService';

function makeEmployee(overrides: Partial<EmployeeRow> & { id: string; full_name: string }): EmployeeRow {
  return {
    organization_id: 'org-1',
    department_id: 'dept-1',
    user_id: null,
    color: '#1E3A8A',
    is_active: true,
    legacy_calendar_id: null,
    external_provider: null,
    external_id: null,
    external_synced_at: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeEvent(
  overrides: Partial<DashboardWindowEventItem> & {
    id: string;
    title: string;
    start_time: string;
    end_time: string;
  },
): DashboardWindowEventItem {
  return {
    user_id: 'user-1',
    organization_id: 'org-1',
    calendar_id: 'cal-1',
    employee_id: null,
    department_id: null,
    shift_type: 'regular',
    split_group_id: null,
    notes: null,
    ...overrides,
  };
}

describe('groupCompanyTodayEvents', () => {
  const calendarMap = new Map([
    ['cal-lina', { name: 'Lina', color: '#0F766E', category: 'work' }],
    ['cal-personal', { name: 'Personal', color: '#64748B', category: 'personal' }],
  ]);
  const departmentNameById = new Map([['dept-1', 'Sala']]);

  it('agrupa dos bloques del mismo employee_id en una sola tarjeta con turno partido y estado en servicio', () => {
    const lina = makeEmployee({ id: 'emp-lina', full_name: 'Lina', legacy_calendar_id: 'cal-lina' });
    const employeeById = new Map([[lina.id, lina]]);
    const employeeByLegacyCalId = new Map([['cal-lina', lina]]);

    const todayEvents: DashboardWindowEventItem[] = [
      makeEvent({
        id: 'ev-2',
        calendar_id: 'cal-lina',
        employee_id: lina.id,
        title: 'Turno Lina tarde',
        start_time: '2026-12-29T18:30:00.000Z', // 19:30 Europe/Madrid
        end_time: '2026-12-29T22:30:00.000Z',   // 23:30 Europe/Madrid
      }),
      makeEvent({
        id: 'ev-1',
        calendar_id: 'cal-lina',
        employee_id: lina.id,
        title: 'Turno Lina mañana',
        start_time: '2026-12-29T09:00:00.000Z', // 10:00 Europe/Madrid
        end_time: '2026-12-29T15:00:00.000Z',   // 16:00 Europe/Madrid
      }),
    ];

    const grouped = groupCompanyTodayEvents({
      todayEvents,
      calendarMap,
      departmentNameById,
      employeeById,
      employeeByLegacyCalId,
      activeEventIds: ['ev-1'],
      timeZone: 'Europe/Madrid',
    });

    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({
      groupKey: 'emp:emp-lina',
      employeeId: 'emp-lina',
      employeeName: 'Lina',
      deptLabel: 'Sala',
      timeRangesLabel: '10:00 - 16:00 / 19:30 - 23:30',
      totalMinutes: 600,
      durationLabel: '10h',
      shiftBadge: 'Partido',
      isLive: true,
    });
    expect(grouped[0].events.map((e) => e.id)).toEqual(['ev-1', 'ev-2']);
  });

  it('no asigna un evento con employee_id null y título "Turno Soto" al empleado del calendario legado "Lina"', () => {
    const lina = makeEmployee({ id: 'emp-lina', full_name: 'Lina', legacy_calendar_id: 'cal-lina' });
    const soto = makeEmployee({ id: 'emp-soto', full_name: 'Soto' });
    const employeeById = new Map([
      [lina.id, lina],
      [soto.id, soto],
    ]);
    const employeeByLegacyCalId = new Map([['cal-lina', lina]]);

    const todayEvents: DashboardWindowEventItem[] = [
      makeEvent({
        id: 'ev-soto',
        calendar_id: 'cal-lina',
        employee_id: null,
        title: 'Turno Soto',
        start_time: '2026-12-29T09:00:00.000Z',
        end_time: '2026-12-29T17:00:00.000Z',
      }),
    ];

    const grouped = groupCompanyTodayEvents({
      todayEvents,
      calendarMap,
      departmentNameById,
      employeeById,
      employeeByLegacyCalId,
      activeEventIds: [],
      timeZone: 'Europe/Madrid',
    });

    expect(grouped).toHaveLength(1);
    expect(grouped[0].employeeId).toBe('emp-soto');
    expect(grouped[0].employeeName).toBe('Soto');
  });

  it('sí usa employeeByLegacyCalId cuando employee_id es null y el título es genérico ("Apertura")', () => {
    const lina = makeEmployee({ id: 'emp-lina', full_name: 'Lina', legacy_calendar_id: 'cal-lina' });
    const employeeById = new Map([[lina.id, lina]]);
    const employeeByLegacyCalId = new Map([['cal-lina', lina]]);

    const todayEvents: DashboardWindowEventItem[] = [
      makeEvent({
        id: 'ev-apertura',
        calendar_id: 'cal-lina',
        employee_id: null,
        title: 'Apertura',
        start_time: '2026-12-29T08:00:00.000Z',
        end_time: '2026-12-29T14:00:00.000Z',
      }),
    ];

    const grouped = groupCompanyTodayEvents({
      todayEvents,
      calendarMap,
      departmentNameById,
      employeeById,
      employeeByLegacyCalId,
      activeEventIds: [],
      timeZone: 'Europe/Madrid',
    });

    expect(grouped).toHaveLength(1);
    expect(grouped[0].employeeId).toBe('emp-lina');
    expect(grouped[0].employeeName).toBe('Lina');
  });

  it('conserva eventos personales sin fusionarlos con turnos de organización aunque compartan nombre', () => {
    const lina = makeEmployee({ id: 'emp-lina', full_name: 'Lina', legacy_calendar_id: 'cal-lina' });
    const employeeById = new Map([[lina.id, lina]]);
    const employeeByLegacyCalId = new Map([['cal-lina', lina]]);

    const todayEvents: DashboardWindowEventItem[] = [
      makeEvent({
        id: 'ev-org',
        organization_id: 'org-1',
        calendar_id: 'cal-lina',
        employee_id: lina.id,
        title: 'Turno Lina',
        start_time: '2026-12-29T09:00:00.000Z',
        end_time: '2026-12-29T13:00:00.000Z',
      }),
      makeEvent({
        id: 'ev-personal',
        organization_id: null,
        calendar_id: 'cal-personal',
        employee_id: null,
        title: 'Lina',
        start_time: '2026-12-29T16:00:00.000Z',
        end_time: '2026-12-29T17:00:00.000Z',
      }),
    ];

    const grouped = groupCompanyTodayEvents({
      todayEvents,
      calendarMap,
      departmentNameById,
      employeeById,
      employeeByLegacyCalId,
      activeEventIds: [],
      timeZone: 'Europe/Madrid',
    });

    expect(grouped).toHaveLength(2);
    expect(grouped[0].groupKey).toBe('emp:emp-lina');
    expect(grouped[1].groupKey).toBe('personal:ev-personal');
    expect(grouped[1].deptLabel).toBe('Personal');
  });
});
