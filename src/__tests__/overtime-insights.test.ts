import { describe, expect, it } from 'vitest';
import {
  computeLeaveExpiryAlerts,
  formatMinutesAsWorkdaysLabel,
} from '@/lib/services/overtimeService';

describe('formatMinutesAsWorkdaysLabel', () => {
  it('devuelve null si los minutos son 0', () => {
    expect(formatMinutesAsWorkdaysLabel(0, 40)).toBeNull();
  });

  it('formatea jornadas con base 40h/sem por defecto y singular/plural', () => {
    expect(formatMinutesAsWorkdaysLabel(480, null)).toBe('≈ 1,0 jornada (base 40h/sem)');
    expect(formatMinutesAsWorkdaysLabel(1344, 40)).toBe('≈ 2,8 jornadas (base 40h/sem)');
  });

  it('respeta jornada semanal personalizada (30h/sem) y signo negativo', () => {
    expect(formatMinutesAsWorkdaysLabel(-360, 30)).toBe('≈ -1,0 jornada (base 30h/sem)');
    expect(formatMinutesAsWorkdaysLabel(720, 30)).toBe('≈ 2,0 jornadas (base 30h/sem)');
  });
});

describe('computeLeaveExpiryAlerts', () => {
  it('no emite alertas fuera de los últimos 60 días del año', () => {
    expect(
      computeLeaveExpiryAlerts({
        todayDateStr: '2026-03-15',
        vacationRemainingDays: 10,
        pendingHolidayCompensationDays: 2,
        year: 2026,
      }),
    ).toEqual([]);
  });

  it('emite alertas info cuando quedan entre 31 y 60 días', () => {
    const alerts = computeLeaveExpiryAlerts({
      todayDateStr: '2026-11-16',
      vacationRemainingDays: 5,
      pendingHolidayCompensationDays: 1,
      year: 2026,
    });

    expect(alerts).toHaveLength(2);
    expect(alerts[0].severity).toBe('info');
    expect(alerts[1].severity).toBe('info');
  });

  it('emite alertas warning cuando quedan 30 días o menos y omite si no hay saldo pendiente', () => {
    const alerts = computeLeaveExpiryAlerts({
      todayDateStr: '2026-12-16',
      vacationRemainingDays: 3,
      pendingHolidayCompensationDays: 0,
      year: 2026,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0].id).toBe('vacation-expiry');
    expect(alerts[0].severity).toBe('warning');

    expect(
      computeLeaveExpiryAlerts({
        todayDateStr: '2026-12-16',
        vacationRemainingDays: 0,
        pendingHolidayCompensationDays: 0,
        year: 2026,
      }),
    ).toEqual([]);
  });
});
