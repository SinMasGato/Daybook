import { describe, expect, it } from 'vitest';
import {
  buildWeeklyScheduleMatrix,
  getShiftPeriodInfo,
  groupEmployeeDayShifts,
  isOvernightShiftInZone,
  MIN_REST_MINUTES,
} from '@/lib/services/scheduleService';
import type { EmployeeRow } from '@/lib/services/organizationService';

const EMP: EmployeeRow = {
  id: 'emp-1',
  organization_id: 'org-1',
  department_id: null,
  user_id: null,
  legacy_calendar_id: null,
  full_name: 'Sofía',
  color: '#1E3A8A',
  is_active: true,
  external_provider: null,
  external_id: null,
  external_synced_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
};

describe('calendar rest threshold & night UX', () => {
  it('mantiene MIN_REST_MINUTES = 720 y parametriza el umbral en buildWeeklyScheduleMatrix (11h / 12h / 14h)', () => {
    expect(MIN_REST_MINUTES).toBe(720);

    // Lunes 09:00-19:00 UTC, martes 06:30-14:30 UTC -> 11h30m (690m) de descanso
    // Con 11h (660m): sin alerta. Con 12h (720m): alerta. Con 14h (840m): alerta.
    const events = [
      {
        id: 'ev-1',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-1',
        title: 'Turno lunes',
        start_time: '2026-12-21T09:00:00.000Z',
        end_time: '2026-12-21T19:00:00.000Z',
      },
      {
        id: 'ev-2',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-1',
        title: 'Turno martes',
        start_time: '2026-12-22T06:30:00.000Z',
        end_time: '2026-12-22T14:30:00.000Z',
      },
    ];

    const matrix11h = buildWeeklyScheduleMatrix({
      employees: [EMP],
      departments: [],
      events,
      weekStartDate: '2026-12-21',
      timeZone: 'UTC',
      minRestMinutes: 11 * 60,
    });
    expect(matrix11h[0].restAlerts).toHaveLength(0);

    const matrix12h = buildWeeklyScheduleMatrix({
      employees: [EMP],
      departments: [],
      events,
      weekStartDate: '2026-12-21',
      timeZone: 'UTC',
      minRestMinutes: 12 * 60,
    });
    expect(matrix12h[0].restAlerts).toHaveLength(1);
    expect(matrix12h[0].restAlerts[0].restMinutes).toBe(690);
    expect(matrix12h[0].restAlerts[0].deficitMinutes).toBe(30);

    const matrix14h = buildWeeklyScheduleMatrix({
      employees: [EMP],
      departments: [],
      events,
      weekStartDate: '2026-12-21',
      timeZone: 'UTC',
      minRestMinutes: 14 * 60,
    });
    expect(matrix14h[0].restAlerts).toHaveLength(1);
    expect(matrix14h[0].restAlerts[0].deficitMinutes).toBe(150);
  });

  it('usa 12h por defecto cuando minRestMinutes es inválido o se omite', () => {
    const events = [
      {
        id: 'ev-1',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-1',
        title: 'Turno 1',
        start_time: '2026-12-21T09:00:00.000Z',
        end_time: '2026-12-21T19:00:00.000Z',
      },
      {
        id: 'ev-2',
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: 'emp-1',
        title: 'Turno 2',
        start_time: '2026-12-22T06:30:00.000Z',
        end_time: '2026-12-22T14:30:00.000Z',
      },
    ];

    const matrixDefault = buildWeeklyScheduleMatrix({
      employees: [EMP],
      departments: [],
      events,
      weekStartDate: '2026-12-21',
      timeZone: 'UTC',
    });
    expect(matrixDefault[0].restAlerts).toHaveLength(1);

    const matrixInvalid = buildWeeklyScheduleMatrix({
      employees: [EMP],
      departments: [],
      events,
      weekStartDate: '2026-12-21',
      timeZone: 'UTC',
      minRestMinutes: -10,
    });
    expect(matrixInvalid[0].restAlerts).toHaveLength(1);
  });

  it('detecta turnos nocturnos cruzando medianoche según la zona horaria', () => {
    // 22:00 UTC a 02:00 UTC (+1d) -> nocturno en UTC y en Europe/Madrid (23:00 a 03:00)
    expect(
      isOvernightShiftInZone({
        startIso: '2026-12-21T22:00:00.000Z',
        endIso: '2026-12-22T02:00:00.000Z',
        timeZone: 'Europe/Madrid',
      }),
    ).toBe(true);

    // 23:30 UTC a 01:00 UTC (+1d) -> en Europe/Madrid es 00:30-02:00 del día 22 (NO cruza medianoche local)
    expect(
      isOvernightShiftInZone({
        startIso: '2026-12-21T23:30:00.000Z',
        endIso: '2026-12-22T01:00:00.000Z',
        timeZone: 'Europe/Madrid',
      }),
    ).toBe(false);

    // Fechas inválidas o invertidas
    expect(
      isOvernightShiftInZone({
        startIso: 'invalid',
        endIso: '2026-12-22T01:00:00.000Z',
      }),
    ).toBe(false);
    expect(
      isOvernightShiftInZone({
        startIso: '2026-12-22T01:00:00.000Z',
        endIso: '2026-12-21T23:00:00.000Z',
      }),
    ).toBe(false);
  });

  it('expone isOvernight en getShiftPeriodInfo sin alterar label ni hoursText', () => {
    const blocks = groupEmployeeDayShifts(
      [
        {
          id: 'night-1',
          calendar_id: 'cal-1',
          organization_id: 'org-1',
          employee_id: 'emp-1',
          title: 'Noche',
          start_time: '2026-12-21T21:00:00.000Z',
          end_time: '2026-12-22T05:00:00.000Z',
        },
        {
          id: 'day-1',
          calendar_id: 'cal-1',
          organization_id: 'org-1',
          employee_id: 'emp-1',
          title: 'Mañana',
          start_time: '2026-12-23T08:00:00.000Z',
          end_time: '2026-12-23T16:00:00.000Z',
        },
      ],
      'UTC',
    );

    const nightInfo = getShiftPeriodInfo(blocks[0], 'UTC');
    expect(nightInfo).toEqual({
      label: 'Noche',
      hoursText: '21:00-05:00',
    });

    const dayInfo = getShiftPeriodInfo(blocks[1], 'UTC');
    expect(dayInfo).toEqual({
      label: 'Mañana',
      hoursText: '08:00-16:00',
    });
  });
});
