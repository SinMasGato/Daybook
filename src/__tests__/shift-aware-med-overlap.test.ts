import { describe, expect, it } from 'vitest';
import { computeMedShiftOverlapAlerts } from '@/lib/services/dashboardService';

describe('computeMedShiftOverlapAlerts', () => {
  it('incluye tomas desde 15 minutos antes de entrar y durante el turno, y excluye -16m', () => {
    const result = computeMedShiftOverlapAlerts({
      medications: [
        {
          id: 'm1',
          name: 'Antes (-16m)',
          schedule_times: ['08:44'],
          active: true,
        },
        {
          id: 'm2',
          name: 'Justo (-15m)',
          dosage: '10 mg',
          schedule_times: ['08:45'],
          active: true,
        },
        {
          id: 'm3',
          name: 'Durante',
          schedule_times: ['12:30'],
          active: true,
        },
        {
          id: 'm4',
          name: 'Después',
          schedule_times: ['17:01'],
          active: true,
        },
      ],
      ownTodayWorkEvents: [
        {
          id: 'shift-1',
          title: 'Turno mañana',
          // 2026-12-28 en Europe/Madrid (CET = UTC+1): 09:00..17:00
          start_time: '2026-12-28T08:00:00.000Z',
          end_time: '2026-12-28T16:00:00.000Z',
        },
      ],
      todayDateStr: '2026-12-28',
      timeZone: 'Europe/Madrid',
    });

    expect(result.count).toBe(2);
    expect(result.alerts.map((a) => a.medicationId)).toEqual(['m2', 'm3']);
    expect(result.alerts[0]).toMatchObject({
      medicationId: 'm2',
      scheduledTime: '08:45',
      shiftStartLabel: '09:00',
      shiftEndLabel: '17:00',
    });
  });

  it('cubre turnos nocturnos iniciados hoy que terminan pasada medianoche', () => {
    const result = computeMedShiftOverlapAlerts({
      medications: [
        {
          id: 'm-night',
          name: 'Melatonina',
          schedule_times: ['23:30'],
          active: true,
        },
      ],
      ownTodayWorkEvents: [
        {
          id: 'shift-night',
          title: 'Turno noche',
          // 22:00 del 28 dic -> 06:00 del 29 dic en Europe/Madrid
          start_time: '2026-12-28T21:00:00.000Z',
          end_time: '2026-12-29T05:00:00.000Z',
        },
      ],
      todayDateStr: '2026-12-28',
      timeZone: 'Europe/Madrid',
    });

    expect(result.count).toBe(1);
    expect(result.alerts[0]).toMatchObject({
      medicationId: 'm-night',
      scheduledTime: '23:30',
      shiftStartLabel: '22:00',
      shiftEndLabel: '06:00',
    });
  });

  it('resuelve con precisión días de cambio horario (DST)', () => {
    // 2026-03-29: cambio a CEST (UTC+2) en Europe/Madrid a las 02:00 -> 03:00
    const result = computeMedShiftOverlapAlerts({
      medications: [
        {
          id: 'm-dst',
          name: 'Toma DST',
          schedule_times: ['10:00'],
          active: true,
        },
      ],
      ownTodayWorkEvents: [
        {
          id: 'shift-dst',
          title: 'Turno domingo DST',
          // 10:00 CEST = 08:00Z, 18:00 CEST = 16:00Z
          start_time: '2026-03-29T08:00:00.000Z',
          end_time: '2026-03-29T16:00:00.000Z',
        },
      ],
      todayDateStr: '2026-03-29',
      timeZone: 'Europe/Madrid',
    });

    expect(result.count).toBe(1);
    expect(result.alerts[0]?.shiftStartLabel).toBe('10:00');
  });

  it('excluye is_prn, respeta days_of_week y deduplica (medicationId, scheduledTime)', () => {
    // 2026-12-28 es lunes (isoDay = 1)
    const result = computeMedShiftOverlapAlerts({
      medications: [
        {
          id: 'm-prn',
          name: 'Rescate PRN',
          schedule_times: ['11:00'],
          is_prn: true,
          active: true,
        },
        {
          id: 'm-tuesday-only',
          name: 'Solo martes',
          schedule_times: ['11:00'],
          days_of_week: [2],
          active: true,
        },
        {
          id: 'm-dup',
          name: 'Fija lunes',
          schedule_times: ['11:00', '11:00'],
          days_of_week: [1],
          active: true,
        },
      ],
      ownTodayWorkEvents: [
        {
          id: 'shift-a',
          title: 'Turno A',
          start_time: '2026-12-28T09:00:00.000Z',
          end_time: '2026-12-28T13:00:00.000Z',
        },
        {
          id: 'shift-b',
          title: 'Turno B',
          start_time: '2026-12-28T09:30:00.000Z',
          end_time: '2026-12-28T14:00:00.000Z',
        },
      ],
      todayDateStr: '2026-12-28',
      timeZone: 'Europe/Madrid',
    });

    expect(result.count).toBe(1);
    expect(result.alerts[0]?.medicationId).toBe('m-dup');
    expect(result.alerts[0]?.shiftId).toBe('shift-a');
  });
});
