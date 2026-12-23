import { describe, expect, it } from 'vitest';
import {
  buildBulkMovePayload,
  buildWeeklyScheduleMatrix,
  calculateNightMinutes,
  classifyCalendarScopes,
  computeWeeklyWorkCardSummary,
  evaluateRestCompliance,
  evaluateWeeklyHoursCompliance,
  getShiftPeriodInfo,
  groupEmployeeDayShifts,
  matchRosterEmployee,
  type ScheduleEventItem,
} from '@/lib/services/scheduleService';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';

describe('calculateNightMinutes', () => {
  it('calcula minutos nocturnos en turnos de noche 22:00-06:00 y 20:00-04:00', () => {
    expect(
      calculateNightMinutes('2026-01-10T22:00:00+01:00', '2026-01-11T06:00:00+01:00'),
    ).toBe(480);
    expect(
      calculateNightMinutes('2026-01-10T20:00:00+01:00', '2026-01-11T04:00:00+01:00'),
    ).toBe(360);
  });

  it('respeta el cambio de hora DST en Europe/Madrid (marzo 2026)', () => {
    // 2026-03-28T21:00:00Z = 22:00 CET -> 2026-03-29T04:00:00Z = 06:00 CEST
    // Son 7 horas reales (420 min), aunque en el reloj parezcan 8 horas.
    const nightMinutes = calculateNightMinutes(
      '2026-03-28T21:00:00Z',
      '2026-03-29T04:00:00Z',
      'Europe/Madrid',
    );
    expect(nightMinutes).toBe(420);
  });
});

describe('groupEmployeeDayShifts y evaluateRestCompliance', () => {
  it('agrupa turno partido sin generar falso positivo de descanso < 12h', () => {
    const events: ScheduleEventItem[] = [
      {
        id: 'e1',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Turno mañana',
        start_time: '2026-05-04T12:00:00+02:00',
        end_time: '2026-05-04T16:00:00+02:00',
        shift_type: 'split',
        split_group_id: 'grp-1',
      },
      {
        id: 'e2',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Turno tarde',
        start_time: '2026-05-04T19:30:00+02:00',
        end_time: '2026-05-04T23:30:00+02:00',
        shift_type: 'split',
        split_group_id: 'grp-1',
      },
    ];

    const blocks = groupEmployeeDayShifts(events, 'Europe/Madrid');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].isSplit).toBe(true);
    expect(blocks[0].matrixCode).toBe('P');
    expect(blocks[0].displayLabel).toBe('12:00-16:00 / 19:30-23:30 · 8h');

    const alerts = evaluateRestCompliance(blocks);
    expect(alerts).toHaveLength(0);
  });

  it('detecta descanso crítico (<10h) y warning (10h-12h) entre días consecutivos', () => {
    const criticalEvents: ScheduleEventItem[] = [
      {
        id: 'c1',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Cierre',
        start_time: '2026-05-04T16:00:00+02:00',
        end_time: '2026-05-05T00:00:00+02:00',
      },
      {
        id: 'c2',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Apertura',
        start_time: '2026-05-05T09:00:00+02:00',
        end_time: '2026-05-05T17:00:00+02:00',
      },
    ];

    const criticalBlocks = groupEmployeeDayShifts(criticalEvents, 'Europe/Madrid');
    const criticalAlerts = evaluateRestCompliance(criticalBlocks);
    expect(criticalAlerts).toHaveLength(1);
    expect(criticalAlerts[0]).toMatchObject({
      employeeId: 'emp-1',
      restMinutes: 540,
      deficitMinutes: 180,
      severity: 'critical',
    });

    const warningEvents: ScheduleEventItem[] = [
      {
        id: 'w1',
        calendar_id: 'cal-1',
        employee_id: 'emp-2',
        title: 'Tarde',
        start_time: '2026-05-04T14:00:00+02:00',
        end_time: '2026-05-04T22:00:00+02:00',
      },
      {
        id: 'w2',
        calendar_id: 'cal-1',
        employee_id: 'emp-2',
        title: 'Mañana',
        start_time: '2026-05-05T08:30:00+02:00',
        end_time: '2026-05-05T16:30:00+02:00',
      },
    ];

    const warningBlocks = groupEmployeeDayShifts(warningEvents, 'Europe/Madrid');
    const warningAlerts = evaluateRestCompliance(warningBlocks);
    expect(warningAlerts).toHaveLength(1);
    expect(warningAlerts[0]).toMatchObject({
      employeeId: 'emp-2',
      restMinutes: 630,
      deficitMinutes: 90,
      severity: 'warning',
    });
  });
});

describe('evaluateWeeklyHoursCompliance y buildWeeklyScheduleMatrix', () => {
  it('detecta exceso sobre 40h semanales y construye la matriz por departamento', () => {
    const dept: DepartmentRow = {
      id: 'dept-1',
      organization_id: 'org-1',
      name: 'Cocina',
      color: '#DC2626',
      sort_order: 10,
      created_at: '2026-05-01T00:00:00Z',
    };

    const employee: EmployeeRow = {
      id: 'emp-1',
      organization_id: 'org-1',
      department_id: 'dept-1',
      user_id: null,
      legacy_calendar_id: null,
      full_name: 'Toñin',
      color: '#DC2626',
      is_active: true,
      external_provider: null,
      external_id: null,
      external_synced_at: null,
      created_at: '2026-05-01T00:00:00Z',
    };

    // 6 días de 8h = 48h (2880m > 2400m)
    const events: ScheduleEventItem[] = ['04', '05', '06', '07', '08', '09'].map((day, idx) => ({
      id: `e-${idx}`,
      calendar_id: 'cal-1',
      employee_id: 'emp-1',
      department_id: 'dept-1',
      title: 'Turno cocina',
      start_time: `2026-05-${day}T09:00:00+02:00`,
      end_time: `2026-05-${day}T17:00:00+02:00`,
    }));

    const blocks = groupEmployeeDayShifts(events, 'Europe/Madrid');
    const weeklyAlerts = evaluateWeeklyHoursCompliance(blocks, '2026-05-04');
    expect(weeklyAlerts).toHaveLength(1);
    expect(weeklyAlerts[0]).toEqual({
      employeeId: 'emp-1',
      weekStartDate: '2026-05-04',
      totalMinutes: 2880,
      excessMinutes: 480,
    });

    const rows = buildWeeklyScheduleMatrix({
      employees: [employee],
      departments: [dept],
      events,
      weekStartDate: '2026-05-04',
      timeZone: 'Europe/Madrid',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].department?.name).toBe('Cocina');
    expect(rows[0].totalMinutes).toBe(2880);
    expect(rows[0].days['2026-05-04']?.matrixCode).toBe('9-17');
    expect(rows[0].days['2026-05-10']).toBeNull();
    expect(rows[0].weeklyAlert?.excessMinutes).toBe(480);
  });

  it('normaliza eventos legacy sin employee_id usando legacy_calendar_id', () => {
    const employee: EmployeeRow = {
      id: 'emp-legacy',
      organization_id: 'org-1',
      department_id: null,
      user_id: null,
      legacy_calendar_id: 'cal-legacy-1',
      full_name: 'Soto',
      color: '#1E3A8A',
      is_active: true,
      external_provider: null,
      external_id: null,
      external_synced_at: null,
      created_at: '2026-05-01T00:00:00Z',
    };

    const events: ScheduleEventItem[] = [
      {
        id: 'ev-leg-1',
        calendar_id: 'cal-legacy-1',
        employee_id: null,
        title: 'Turno Soto',
        start_time: '2026-05-04T16:00:00+02:00',
        end_time: '2026-05-05T00:00:00+02:00',
      },
      {
        id: 'ev-leg-2',
        calendar_id: 'cal-legacy-1',
        employee_id: null,
        title: 'Turno Soto',
        start_time: '2026-05-05T09:00:00+02:00',
        end_time: '2026-05-05T17:00:00+02:00',
      },
    ];

    const rows = buildWeeklyScheduleMatrix({
      employees: [employee],
      departments: [],
      events,
      weekStartDate: '2026-05-04',
      timeZone: 'Europe/Madrid',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].totalMinutes).toBe(960);
    expect(rows[0].days['2026-05-04']?.employeeId).toBe('emp-legacy');
    expect(rows[0].restAlerts).toHaveLength(1);
    expect(rows[0].restAlerts[0].restMinutes).toBe(540);
    expect(rows[0].restAlerts[0].severity).toBe('critical');
  });
});

describe('matchRosterEmployee y computeWeeklyWorkCardSummary', () => {
  const sampleEmployees = [
    {
      id: 'emp-naye',
      full_name: 'Nayelí Gómez',
      legacy_calendar_id: 'cal-naye',
      department_id: null,
    },
    {
      id: 'emp-soto',
      full_name: 'José Soto',
      legacy_calendar_id: 'cal-soto',
      department_id: null,
    },
  ];

  it('empareja nombres ignorando tildes, mayúsculas y usando roster_name', () => {
    expect(matchRosterEmployee('nayeli gomez', sampleEmployees)?.id).toBe('emp-naye');
    expect(matchRosterEmployee('  SOTO  ', sampleEmployees, 'Soto')?.id).toBe('emp-soto');
    expect(matchRosterEmployee('Inexistente', sampleEmployees)).toBeNull();
  });

  it('calcula horas de la semana actual (L-D) y próximo día libre en [hoy..hoy+14]', () => {
    // Miércoles 2026-05-06 -> semana Lunes 2026-05-04 .. Domingo 2026-05-10
    const now = new Date('2026-05-06T10:00:00+02:00');
    const summary = computeWeeklyWorkCardSummary({
      events: [
        {
          employee_id: 'emp-naye',
          title: 'Turno Lunes',
          start_time: '2026-05-04T09:00:00+02:00',
          end_time: '2026-05-04T17:00:00+02:00',
        },
        {
          employee_id: 'emp-naye',
          title: 'Turno Miércoles',
          start_time: '2026-05-06T09:00:00+02:00',
          end_time: '2026-05-06T15:00:00+02:00',
        },
        {
          employee_id: 'emp-soto',
          title: 'Turno Ajeno',
          start_time: '2026-05-07T09:00:00+02:00',
          end_time: '2026-05-07T17:00:00+02:00',
        },
      ],
      myEmployeeIds: new Set(['emp-naye']),
      myRosterName: 'Naye',
      now,
      timeZone: 'Europe/Madrid',
    });

    expect(summary.plannedMinutesThisWeek).toBe(840);
    expect(summary.weeklyTargetMinutes).toBe(2400);
    expect(summary.nextDayOffDate).toBe('2026-05-07');
  });
});

describe('classifyCalendarScopes y buildBulkMovePayload', () => {
  it('separa estrictamente calendarios de empresa, trabajo propio y personal propio', () => {
    const calendars = [
      { id: 'c-org', user_id: 'u-1', organization_id: 'org-1', category: 'work' },
      { id: 'c-other-org', user_id: 'u-2', organization_id: 'org-2', category: 'work' },
      { id: 'c-own-work', user_id: 'u-1', organization_id: null, category: 'work' },
      { id: 'c-own-pers', user_id: 'u-1', organization_id: null, category: 'other' },
      { id: 'c-own-box', user_id: 'u-1', organization_id: null, category: 'boxing' },
      { id: 'c-foreign-pers', user_id: 'u-2', organization_id: null, category: 'other' },
    ];

    const scopes = classifyCalendarScopes(calendars, 'u-1', 'org-1');
    expect(scopes.orgCalendars.map((c) => c.id)).toEqual(['c-org']);
    expect(scopes.ownWorkCalendars.map((c) => c.id)).toEqual(['c-own-work']);
    expect(scopes.ownPersonalCalendars.map((c) => c.id)).toEqual(['c-own-pers', 'c-own-box']);
    expect(scopes.workCalendars.map((c) => c.id)).toEqual(['c-org', 'c-own-work']);
    expect(scopes.personalCalendars.map((c) => c.id)).toEqual(['c-own-pers', 'c-own-box']);
  });

  it('limpia organization_id, employee_id, department_id y split_group_id al mover a un calendario propio', () => {
    expect(
      buildBulkMovePayload({ id: 'cal-personal', organization_id: null }),
    ).toEqual({
      calendar_id: 'cal-personal',
      organization_id: null,
      employee_id: null,
      department_id: null,
      split_group_id: null,
    });

    expect(
      buildBulkMovePayload({ id: 'cal-org', organization_id: 'org-99' }),
    ).toEqual({
      calendar_id: 'cal-org',
      organization_id: 'org-99',
    });
  });
});

describe('getShiftPeriodInfo', () => {
  it('clasifica bloques de turno en Mañana, Tarde, Noche y Partido con sus horas', () => {
    const events: ScheduleEventItem[] = [
      {
        id: 'm1',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Mañana',
        start_time: '2026-05-04T09:00:00+02:00',
        end_time: '2026-05-04T15:00:00+02:00',
      },
      {
        id: 't1',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Tarde',
        start_time: '2026-05-05T15:00:00+02:00',
        end_time: '2026-05-05T21:00:00+02:00',
      },
      {
        id: 'n1',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Noche',
        start_time: '2026-05-06T22:00:00+02:00',
        end_time: '2026-05-07T06:00:00+02:00',
      },
      {
        id: 'p1',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Partido mañana',
        start_time: '2026-05-07T12:00:00+02:00',
        end_time: '2026-05-07T16:00:00+02:00',
        shift_type: 'split',
        split_group_id: 'grp-p',
      },
      {
        id: 'p2',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Partido noche',
        start_time: '2026-05-07T19:30:00+02:00',
        end_time: '2026-05-07T23:30:00+02:00',
        shift_type: 'split',
        split_group_id: 'grp-p',
      },
    ];

    const blocks = groupEmployeeDayShifts(events, 'Europe/Madrid');
    expect(blocks).toHaveLength(4);
    expect(getShiftPeriodInfo(blocks[0], 'Europe/Madrid')).toEqual({
      label: 'Mañana',
      hoursText: '09:00-15:00',
    });
    expect(getShiftPeriodInfo(blocks[1], 'Europe/Madrid')).toEqual({
      label: 'Tarde',
      hoursText: '15:00-21:00',
    });
    expect(getShiftPeriodInfo(blocks[2], 'Europe/Madrid')).toEqual({
      label: 'Noche',
      hoursText: '22:00-06:00',
    });
    expect(getShiftPeriodInfo(blocks[3], 'Europe/Madrid')).toEqual({
      label: 'Partido',
      hoursText: '12:00-16:00 / 19:30-23:30',
    });
  });
});
