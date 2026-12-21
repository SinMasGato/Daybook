import { describe, expect, it } from 'vitest';
import {
  computeOnDutyNow,
  extractEmployeeDisplayName,
  getDepartmentLabel,
  getInitials,
  type DashboardCalendarMeta,
  type DashboardEventItem,
} from '../lib/services/dashboardService';

describe('extractEmployeeDisplayName', () => {
  it('evita duplicar el nombre cuando el título repite "Turno <Nombre>"', () => {
    expect(extractEmployeeDisplayName('Turno Soto', 'Soto')).toBe('Soto');
    expect(extractEmployeeDisplayName('Servicio Naye', 'Naye')).toBe('Naye');
    expect(extractEmployeeDisplayName('Juan', 'Juan')).toBe('Juan');
  });

  it('mantiene el nombre del título o usa el del calendario como respaldo', () => {
    expect(extractEmployeeDisplayName('Cocina mañana', 'Personal')).toBe('Cocina mañana');
    expect(extractEmployeeDisplayName('   ', 'Toñin')).toBe('Toñin');
    expect(extractEmployeeDisplayName('   ', null)).toBe('Personal');
  });
});

describe('getInitials', () => {
  it('genera 2 iniciales en mayúsculas para nombres compuestos o simples', () => {
    expect(getInitials('Ana López')).toBe('AL');
    expect(getInitials('Soto')).toBe('SO');
    expect(getInitials('   ')).toBe('EQ');
  });
});

describe('getDepartmentLabel', () => {
  it('deduce áreas corporativas limpias sin etiquetas informales', () => {
    expect(getDepartmentLabel('work', 'Turno Cocina')).toBe('Cocina');
    expect(getDepartmentLabel('work', 'Sala noche')).toBe('Sala');
    expect(getDepartmentLabel('work', 'Barra tarde')).toBe('Barra');
    expect(getDepartmentLabel('boxing', 'Sesión')).toBe('Actividad');
    expect(getDepartmentLabel('work', 'Turno Soto')).toBe('Operaciones');
  });
});

describe('computeOnDutyNow', () => {
  const calendarMap = new Map<string, DashboardCalendarMeta>([
    ['cal-1', { name: 'Soto', color: '#1E3A8A', category: 'work' }],
    ['cal-2', { name: 'Naye', color: '#0F766E', category: 'work' }],
  ]);

  it('cuenta personal activo ahora mismo, agrupa por área y detecta próximo relevo/salida', () => {
    const events: DashboardEventItem[] = [
      {
        id: 'ev-1',
        calendar_id: 'cal-1',
        title: 'Turno Cocina',
        start_time: '2026-12-20T09:00:00Z',
        end_time: '2026-12-20T17:00:00Z',
      },
      {
        id: 'ev-2',
        calendar_id: 'cal-2',
        title: 'Turno Sala',
        start_time: '2026-12-20T11:00:00Z',
        end_time: '2026-12-20T15:00:00Z',
      },
      {
        id: 'ev-3',
        calendar_id: 'cal-1',
        title: 'Turno Noche',
        start_time: '2026-12-20T19:00:00Z',
        end_time: '2026-12-21T01:00:00Z',
      },
    ];

    // 13:00 UTC (14:00 Europe/Madrid en invierno): ev-1 y ev-2 activos; primero sale ev-2 (15:00 UTC = 16:00 Madrid)
    const nowMs = new Date('2026-12-20T13:00:00Z').getTime();
    const result = computeOnDutyNow(events, calendarMap, nowMs, 'Europe/Madrid');

    expect(result.onDutyCount).toBe(2);
    expect(result.activeEventIds).toEqual(['ev-1', 'ev-2']);
    expect(result.byDepartment).toEqual([
      { department: 'Cocina', count: 1 },
      { department: 'Sala', count: 1 },
    ]);
    expect(result.nextChangeTime).toBe('16:00');
    expect(result.nextChangeType).toBe('checkout');
  });

  it('incluye turnos nocturnos tras medianoche y detecta próxima entrada si nadie está activo', () => {
    const events: DashboardEventItem[] = [
      {
        id: 'ev-overnight',
        calendar_id: 'cal-1',
        title: 'Turno Cocina',
        start_time: '2026-12-19T21:00:00Z',
        end_time: '2026-12-20T03:00:00Z',
      },
      {
        id: 'ev-morning',
        calendar_id: 'cal-2',
        title: 'Turno Sala',
        start_time: '2026-12-20T08:00:00Z',
        end_time: '2026-12-20T14:00:00Z',
      },
    ];

    // 01:00 UTC sigue activo el turno nocturno
    const overnightMs = new Date('2026-12-20T01:00:00Z').getTime();
    const overnightResult = computeOnDutyNow(events, calendarMap, overnightMs, 'Europe/Madrid');
    expect(overnightResult.onDutyCount).toBe(1);
    expect(overnightResult.activeEventIds).toEqual(['ev-overnight']);
    expect(overnightResult.nextChangeTime).toBe('04:00');
    expect(overnightResult.nextChangeType).toBe('checkout');

    // 05:00 UTC no hay nadie activo; próxima entrada 08:00 UTC = 09:00 Madrid
    const betweenMs = new Date('2026-12-20T05:00:00Z').getTime();
    const betweenResult = computeOnDutyNow(events, calendarMap, betweenMs, 'Europe/Madrid');
    expect(betweenResult.onDutyCount).toBe(0);
    expect(betweenResult.nextChangeTime).toBe('09:00');
    expect(betweenResult.nextChangeType).toBe('checkin');
  });
});
