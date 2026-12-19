import { describe, expect, it } from 'vitest';
import {
  addDaysToIsoDate,
  formatMinutesToHoursMinutes,
  formatTimeInZone,
  getLocalDateParts,
} from '../lib/time';

describe('formatMinutesToHoursMinutes', () => {
  it('formatea valores positivos, cero y negativos correctamente', () => {
    expect(formatMinutesToHoursMinutes(0)).toBe('0h 0m');
    expect(formatMinutesToHoursMinutes(45)).toBe('0h 45m');
    expect(formatMinutesToHoursMinutes(90)).toBe('1h 30m');
    expect(formatMinutesToHoursMinutes(-45)).toBe('-0h 45m');
  });
});

describe('getLocalDateParts', () => {
  it('convierte UTC a fecha y hora local en Europe/Madrid (invierno UTC+1)', () => {
    const date = new Date('2026-01-15T23:30:00Z');
    expect(getLocalDateParts(date, 'Europe/Madrid')).toEqual({
      dateStr: '2026-01-16',
      timeStr: '00:30',
    });
  });

  it('convierte UTC a fecha y hora local en Europe/Madrid (verano UTC+2)', () => {
    const date = new Date('2026-07-15T12:05:00Z');
    expect(getLocalDateParts(date, 'Europe/Madrid')).toEqual({
      dateStr: '2026-07-15',
      timeStr: '14:05',
    });
  });
});

describe('formatTimeInZone', () => {
  it('devuelve HH:MM en la zona horaria indicada o --:-- si la fecha es inválida', () => {
    expect(formatTimeInZone('2026-07-15T12:05:00Z', 'Europe/Madrid')).toBe('14:05');
    expect(formatTimeInZone('no-es-una-fecha', 'Europe/Madrid')).toBe('--:--');
  });
});

describe('addDaysToIsoDate', () => {
  it('suma y resta días cruzando fin de mes y fin de año', () => {
    expect(addDaysToIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysToIsoDate('2026-12-19', 1)).toBe('2026-12-20');
  });
});
