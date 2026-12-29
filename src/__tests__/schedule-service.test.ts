import { describe, expect, it } from 'vitest';
import {
  buildBulkMovePayload,
  buildWeeklyScheduleMatrix,
  calculateNightMinutes,
  classifyCalendarScopes,
  computeWeeklyWorkCardSummary,
  evaluateRestCompliance,
  evaluateWeeklyHoursCompliance,
  findUnmatchedWorkEventsInWeek,
  getShiftPeriodInfo,
  groupEmployeeDayShifts,
  isOwnMatrixEmployee,
  matchRosterEmployee,
  resolveEventEmployee,
  resolveEventEmployeeId,
  type RosterCalendarCandidate,
  type RosterEmployeeCandidate,
  type ScheduleEventItem,
} from '@/lib/services/scheduleService';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';

describe('isOwnMatrixEmployee', () => {
  it('detecta al usuario por user_id o por rosterName', () => {
    expect(
      isOwnMatrixEmployee({
        employee: { user_id: 'u-1', full_name: 'Carlos Ruiz' },
        userId: 'u-1',
        rosterName: 'Otro',
      }),
    ).toBe(true);

    expect(
      isOwnMatrixEmployee({
        employee: { user_id: null, full_name: 'Ana García' },
        userId: 'u-2',
        rosterName: 'Ana',
      }),
    ).toBe(true);

    expect(
      isOwnMatrixEmployee({
        employee: { user_id: 'u-3', full_name: 'Luis Pérez' },
        userId: 'u-2',
        rosterName: 'Ana',
      }),
    ).toBe(false);
  });
});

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

describe('resolveEventEmployee, resolveEventEmployeeId y regresión cuadrante', () => {
  const employees: RosterEmployeeCandidate[] = [
    {
      id: 'emp-soto',
      full_name: 'Soto',
      organization_id: 'org-1',
      legacy_calendar_id: 'cal-legacy-soto',
    },
    {
      id: 'emp-naye',
      full_name: 'Naye',
      organization_id: 'org-1',
      legacy_calendar_id: null,
    },
    {
      id: 'emp-juan',
      full_name: 'Juan',
      organization_id: 'org-1',
      legacy_calendar_id: null,
    },
    {
      id: 'emp-tonin',
      full_name: 'Toñín',
      organization_id: 'org-1',
      legacy_calendar_id: null,
    },
    {
      id: 'emp-ana',
      full_name: 'Ana',
      organization_id: 'org-1',
      legacy_calendar_id: null,
    },
    {
      id: 'emp-other-org',
      full_name: 'Soto',
      organization_id: 'org-2',
      legacy_calendar_id: 'cal-legacy-org2',
    },
  ];

  const calendars: RosterCalendarCandidate[] = [
    { id: 'cal-legacy-soto', name: 'Personalizado', organization_id: 'org-1' },
    { id: 'cal-tonin', name: '  Toñin  ', organization_id: 'org-1' },
    { id: 'cal-shared', name: 'Cuadrante', organization_id: 'org-1' },
    { id: 'cal-personal', name: 'Naye', organization_id: null },
    { id: 'cal-org2', name: 'Naye', organization_id: 'org-2' },
  ];

  it('aplica prioridad estricta 1 -> 2 -> 3 -> 4', () => {
    // 1) employee_id explícito prevalece sobre legacy_calendar_id, cal.name y título
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-legacy-soto',
          employee_id: 'emp-juan',
          title: 'Turno Naye',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      })?.id,
    ).toBe('emp-juan');

    // 2) legacy_calendar_id prevalece sobre cal.name y título
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-legacy-soto',
          employee_id: null,
          title: 'Turno Naye',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBe('emp-soto');

    // 3) nombre normalizado de calendario prevalece sobre título
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-tonin',
          employee_id: null,
          title: 'Turno Juan',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBe('emp-tonin');

    // 4) palabra exacta en título cuando el calendario compartido no coincide con un empleado
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-shared',
          employee_id: null,
          title: 'Turno Naye',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBe('emp-naye');

    // Evita falso positivo por subcadena ("Ana" en "mañana")
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-shared',
          employee_id: null,
          title: 'Turno de mañana',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBeNull();
  });

  it('falla cerrado (fail-closed) ante ambigüedades en legacy_calendar_id, calendario o título', () => {
    const dupLegacy: RosterEmployeeCandidate[] = [
      { id: 'e1', full_name: 'Uno', organization_id: 'org-1', legacy_calendar_id: 'cal-dup' },
      { id: 'e2', full_name: 'Dos', organization_id: 'org-1', legacy_calendar_id: 'cal-dup' },
    ];
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-dup',
          employee_id: null,
          title: 'Turno Uno',
          organization_id: 'org-1',
        },
        employees: dupLegacy,
        calendars: [{ id: 'cal-dup', name: 'Uno', organization_id: 'org-1' }],
      }),
    ).toBeNull();

    const dupName: RosterEmployeeCandidate[] = [
      { id: 'e1', full_name: 'Ána', organization_id: 'org-1', legacy_calendar_id: null },
      { id: 'e2', full_name: 'Ana', organization_id: 'org-1', legacy_calendar_id: null },
    ];
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-ana',
          employee_id: null,
          title: 'Turno Ana',
          organization_id: 'org-1',
        },
        employees: dupName,
        calendars: [{ id: 'cal-ana', name: 'Ana', organization_id: 'org-1' }],
      }),
    ).toBeNull();

    // Título con dos empleados distintos ("Turno Soto / Naye") -> null
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-shared',
          employee_id: null,
          title: 'Turno Soto / Naye',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBeNull();
  });

  it('garantiza aislamiento multi-tenant y exclusión de eventos/calendarios personales', () => {
    // Evento personal (organization_id: null) siempre devuelve null
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-personal',
          employee_id: 'emp-naye',
          title: 'Turno Naye',
          organization_id: null,
        },
        employees,
        calendars,
      }),
    ).toBeNull();

    // Evento de org-1 no puede resolver un employee_id de org-2 ni calendario de org-2
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-org2',
          employee_id: 'emp-other-org',
          title: 'Turno Soto',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBeNull();

    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-org2',
          employee_id: null,
          title: 'Cocina',
          organization_id: 'org-1',
        },
        employees,
        calendars,
      }),
    ).toBeNull();

    // Cuando organization_id es undefined, excluye calendarios personales (organization_id: null)
    expect(
      resolveEventEmployeeId({
        event: {
          calendar_id: 'cal-personal',
          employee_id: null,
          title: 'Cocina',
        },
        employees: employees.filter((e) => e.organization_id === 'org-1'),
        calendars,
      }),
    ).toBeNull();
  });

  it('regresión: resuelve Turno Soto, Turno Naye, Turno Juan y Turno Toñin sin falsos Libre en buildWeeklyScheduleMatrix', () => {
    const orgEmployees: EmployeeRow[] = [
      {
        id: 'emp-soto',
        organization_id: 'org-1',
        department_id: null,
        user_id: null,
        legacy_calendar_id: null,
        full_name: 'Soto',
        color: '#1E3A8A',
        is_active: true,
        external_provider: null,
        external_id: null,
        external_synced_at: null,
        created_at: '2026-05-01T00:00:00Z',
      },
      {
        id: 'emp-naye',
        organization_id: 'org-1',
        department_id: null,
        user_id: null,
        legacy_calendar_id: null,
        full_name: 'Naye',
        color: '#059669',
        is_active: true,
        external_provider: null,
        external_id: null,
        external_synced_at: null,
        created_at: '2026-05-01T00:00:00Z',
      },
      {
        id: 'emp-juan',
        organization_id: 'org-1',
        department_id: null,
        user_id: null,
        legacy_calendar_id: null,
        full_name: 'Juan',
        color: '#D97706',
        is_active: true,
        external_provider: null,
        external_id: null,
        external_synced_at: null,
        created_at: '2026-05-01T00:00:00Z',
      },
      {
        id: 'emp-tonin',
        organization_id: 'org-1',
        department_id: null,
        user_id: null,
        legacy_calendar_id: null,
        full_name: 'Toñín',
        color: '#DC2626',
        is_active: true,
        external_provider: null,
        external_id: null,
        external_synced_at: null,
        created_at: '2026-05-01T00:00:00Z',
      },
    ];

    const orgCals: RosterCalendarCandidate[] = [
      { id: 'cal-cuadrante', name: 'Cuadrante', organization_id: 'org-1' },
      { id: 'cal-tonin-nombre', name: 'Tonin', organization_id: 'org-1' },
    ];

    const events: ScheduleEventItem[] = [
      {
        id: 'ev-1',
        calendar_id: 'cal-cuadrante',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Turno Soto',
        start_time: '2026-05-04T09:00:00+02:00',
        end_time: '2026-05-04T15:00:00+02:00',
      },
      {
        id: 'ev-2',
        calendar_id: 'cal-cuadrante',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Turno Naye',
        start_time: '2026-05-04T15:00:00+02:00',
        end_time: '2026-05-04T21:00:00+02:00',
      },
      {
        id: 'ev-3',
        calendar_id: 'cal-cuadrante',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Turno Juan',
        start_time: '2026-05-04T22:00:00+02:00',
        end_time: '2026-05-05T06:00:00+02:00',
      },
      {
        id: 'ev-4',
        calendar_id: 'cal-tonin-nombre',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Turno Toñin',
        start_time: '2026-05-04T10:00:00+02:00',
        end_time: '2026-05-04T18:00:00+02:00',
      },
    ];

    const rows = buildWeeklyScheduleMatrix({
      employees: orgEmployees,
      departments: [],
      events,
      calendars: orgCals,
      weekStartDate: '2026-05-04',
      timeZone: 'Europe/Madrid',
    });

    expect(rows.map((r) => r.days['2026-05-04']?.totalMinutes)).toEqual([360, 360, 480, 480]);
    expect(rows[0].days['2026-05-04']?.matrixCode).toBe('9-15');
    expect(rows[1].days['2026-05-04']?.matrixCode).toBe('15-21');
    expect(rows[2].days['2026-05-04']?.matrixCode).toBe('N');
    expect(rows[3].days['2026-05-04']?.matrixCode).toBe('10-18');
  });

  it('resuelve eventos propios de trabajo únicamente cuando calendar_id está en ownWorkCalendarIds y falla cerrado ante ambigüedad', () => {
    const ownWorkIds = new Set(['cal-own-work-tonin', 'cal-own-work-shared']);
    const cals: RosterCalendarCandidate[] = [
      { id: 'cal-own-work-tonin', name: 'Toñin', organization_id: null },
      { id: 'cal-own-work-shared', name: 'Turnos', organization_id: null },
      { id: 'cal-own-personal', name: 'Naye', organization_id: null },
    ];

    // Sin ownWorkCalendarIds -> null (invariante por defecto)
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-own-work-tonin',
          employee_id: null,
          title: 'Turno Toñin',
          organization_id: null,
        },
        employees,
        calendars: cals,
      }),
    ).toBeNull();

    // Con ownWorkCalendarIds y coincidencia por nombre de calendario -> resuelve empleado activo
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-own-work-tonin',
          employee_id: null,
          title: 'Turno mañana',
          organization_id: null,
        },
        employees,
        calendars: cals,
        ownWorkCalendarIds: ownWorkIds,
      })?.id,
    ).toBe('emp-tonin');

    // Con ownWorkCalendarIds y coincidencia única por palabra exacta en título -> resuelve empleado
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-own-work-shared',
          employee_id: null,
          title: 'Turno Naye',
          organization_id: null,
        },
        employees,
        calendars: cals,
        ownWorkCalendarIds: ownWorkIds,
      })?.id,
    ).toBe('emp-naye');

    // Calendario personal NO incluido en ownWorkCalendarIds -> null
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-own-personal',
          employee_id: null,
          title: 'Turno Naye',
          organization_id: null,
        },
        employees,
        calendars: cals,
        ownWorkCalendarIds: ownWorkIds,
      }),
    ).toBeNull();

    // Coincidencia ambigua en título ("Soto / Naye") -> null
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-own-work-shared',
          employee_id: null,
          title: 'Turno Soto / Naye',
          organization_id: null,
        },
        employees,
        calendars: cals,
        ownWorkCalendarIds: ownWorkIds,
      }),
    ).toBeNull();

    // Empleado inactivo no se resuelve en eventos propios de trabajo
    const withInactive: RosterEmployeeCandidate[] = [
      { id: 'emp-inactivo', full_name: 'Lina', organization_id: 'org-1', is_active: false },
    ];
    expect(
      resolveEventEmployee({
        event: {
          calendar_id: 'cal-own-work-shared',
          employee_id: null,
          title: 'Turno Lina',
          organization_id: null,
        },
        employees: withInactive,
        calendars: cals,
        ownWorkCalendarIds: ownWorkIds,
      }),
    ).toBeNull();
  });

  it('excluye empleados inactivos y filtra restAlerts a la semana actual conservando el cruce domingo->lunes', () => {
    const activeEmp: EmployeeRow = {
      id: 'emp-active',
      organization_id: 'org-1',
      department_id: null,
      user_id: null,
      legacy_calendar_id: null,
      full_name: 'Naye',
      color: '#059669',
      is_active: true,
      external_provider: null,
      external_id: null,
      external_synced_at: null,
      created_at: '2026-05-01T00:00:00Z',
    };

    const inactiveEmp: EmployeeRow = {
      ...activeEmp,
      id: 'emp-inactive',
      full_name: 'Lina',
      is_active: false,
    };

    // Semana objetivo: Lunes 2026-05-04 .. Domingo 2026-05-10
    const events: ScheduleEventItem[] = [
      // Cruce semana anterior (sábado -> domingo 2026-05-03): debe filtrarse fuera
      {
        id: 'prev-1',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-active',
        title: 'Sábado cierre',
        start_time: '2026-05-02T16:00:00+02:00',
        end_time: '2026-05-03T00:00:00+02:00',
      },
      // Domingo 2026-05-03 cierre -> Lunes 2026-05-04 apertura (descanso 9h): DEBE conservarse
      {
        id: 'sun-close',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-active',
        title: 'Domingo cierre',
        start_time: '2026-05-03T16:00:00+02:00',
        end_time: '2026-05-04T00:00:00+02:00',
      },
      {
        id: 'mon-open',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-active',
        title: 'Lunes apertura',
        start_time: '2026-05-04T09:00:00+02:00',
        end_time: '2026-05-04T15:00:00+02:00',
      },
      // Domingo 2026-05-10 cierre -> Lunes 2026-05-11 apertura (nextDate fuera de semana): debe filtrarse fuera
      {
        id: 'sun2-close',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-active',
        title: 'Domingo 2 cierre',
        start_time: '2026-05-10T16:00:00+02:00',
        end_time: '2026-05-11T00:00:00+02:00',
      },
      {
        id: 'mon2-open',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-active',
        title: 'Lunes 2 apertura',
        start_time: '2026-05-11T09:00:00+02:00',
        end_time: '2026-05-11T15:00:00+02:00',
      },
      // Evento de empleada inactiva
      {
        id: 'inactive-ev',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-inactive',
        title: 'Turno Lina',
        start_time: '2026-05-05T09:00:00+02:00',
        end_time: '2026-05-05T15:00:00+02:00',
      },
    ];

    const rows = buildWeeklyScheduleMatrix({
      employees: [activeEmp, inactiveEmp],
      departments: [],
      events,
      weekStartDate: '2026-05-04',
      timeZone: 'Europe/Madrid',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].employee.id).toBe('emp-active');
    expect(rows[0].restAlerts).toHaveLength(1);
    expect(rows[0].restAlerts[0]).toMatchObject({
      employeeId: 'emp-active',
      previousDate: '2026-05-03',
      nextDate: '2026-05-04',
      restMinutes: 540,
      severity: 'critical',
    });
  });
});

describe('findUnmatchedWorkEventsInWeek', () => {
  const employees: RosterEmployeeCandidate[] = [
    {
      id: 'emp-ana',
      full_name: 'Ana García',
      organization_id: 'org-1',
      legacy_calendar_id: 'cal-legacy-ana',
      is_active: true,
    },
  ];
  const calendars: RosterCalendarCandidate[] = [
    { id: 'cal-shared', name: 'Turnos generales', organization_id: 'org-1', color: '#1E3A8A' },
    { id: 'cal-legacy-ana', name: 'Ana', organization_id: 'org-1', color: '#059669' },
    { id: 'cal-own-work', name: 'Extra', organization_id: null, color: '#D97706' },
    { id: 'cal-personal', name: 'Personal', organization_id: null, color: '#10B981' },
  ];

  it('detecta eventos de trabajo sin vincular en la semana y excluye resueltos, personales y fuera de rango', () => {
    const events: ScheduleEventItem[] = [
      {
        id: 'unmatched-org',
        calendar_id: 'cal-shared',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Turno guardia sin nombre',
        start_time: '2026-05-05T09:00:00+02:00',
        end_time: '2026-05-05T15:00:00+02:00',
      },
      {
        id: 'unmatched-own-work',
        calendar_id: 'cal-own-work',
        organization_id: null,
        employee_id: null,
        title: 'Refuerzo sin vincular',
        start_time: '2026-05-06T10:00:00+02:00',
        end_time: '2026-05-06T14:00:00+02:00',
      },
      {
        id: 'matched-by-id',
        calendar_id: 'cal-shared',
        organization_id: 'org-1',
        employee_id: 'emp-ana',
        title: 'Turno Ana',
        start_time: '2026-05-05T16:00:00+02:00',
        end_time: '2026-05-05T20:00:00+02:00',
      },
      {
        id: 'matched-by-legacy',
        calendar_id: 'cal-legacy-ana',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Sin nombre',
        start_time: '2026-05-07T09:00:00+02:00',
        end_time: '2026-05-07T15:00:00+02:00',
      },
      {
        id: 'personal-event',
        calendar_id: 'cal-personal',
        organization_id: null,
        employee_id: null,
        title: 'Dentista',
        start_time: '2026-05-05T11:00:00+02:00',
        end_time: '2026-05-05T12:00:00+02:00',
      },
      {
        id: 'out-of-week',
        calendar_id: 'cal-shared',
        organization_id: 'org-1',
        employee_id: null,
        title: 'Turno otra semana',
        start_time: '2026-05-12T09:00:00+02:00',
        end_time: '2026-05-12T15:00:00+02:00',
      },
    ];

    const result = findUnmatchedWorkEventsInWeek({
      events,
      employees,
      calendars,
      ownWorkCalendarIds: new Set(['cal-own-work']),
      weekStartDate: '2026-05-04',
      timeZone: 'Europe/Madrid',
    });

    expect(result.map((ev) => ev.id)).toEqual(['unmatched-org', 'unmatched-own-work']);
  });

  it('computeNetShiftMinutes resta break_minutes acotado a >= 0', async () => {
    const { computeNetShiftMinutes } = await import('@/lib/services/scheduleService');
    expect(
      computeNetShiftMinutes('2026-12-10T08:00:00.000Z', '2026-12-10T16:00:00.000Z', 30),
    ).toBe(450);
    expect(
      computeNetShiftMinutes('2026-12-10T08:00:00.000Z', '2026-12-10T09:00:00.000Z', 90),
    ).toBe(0);
    expect(
      computeNetShiftMinutes('2026-12-10T08:00:00.000Z', '2026-12-10T16:00:00.000Z', null),
    ).toBe(480);
  });
});
