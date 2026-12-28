import { describe, expect, it } from 'vitest';
import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatMinutesToHoursMinutes,
  formatMonthYearEs,
  formatShortDateEs,
  formatTimeInZone,
  getIsoWeekdayFromDateStr,
  getLocalDateParts,
  isMedicationScheduledOnDate,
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

describe('formatDurationMinutesCompact', () => {
  it('formatea duraciones de turno limpias sin minutos sobrantes', () => {
    expect(formatDurationMinutesCompact(480)).toBe('8h');
    expect(formatDurationMinutesCompact(450)).toBe('7h 30m');
    expect(formatDurationMinutesCompact(45)).toBe('45m');
    expect(formatDurationMinutesCompact(0)).toBe('0m');
  });
});

describe('formatShortDateEs y formatMonthYearEs', () => {
  it('formatea fechas ISO en español corto legible y encabezados de mes sin "De"', () => {
    expect(formatShortDateEs('2026-12-20')).toBe('20 dic 2026');
    expect(formatShortDateEs('2026-01-05')).toBe('5 ene 2026');
    expect(formatShortDateEs('invalid')).toBe('invalid');
    expect(formatMonthYearEs(2026, 12)).toBe('Diciembre de 2026');
    expect(formatMonthYearEs(2026, 1)).toBe('Enero de 2026');
  });
});

describe('getIsoWeekdayFromDateStr e isMedicationScheduledOnDate', () => {
  it('calcula el día de la semana ISO (1=Lunes .. 7=Domingo) y devuelve 0 en fechas inválidas', () => {
    expect(getIsoWeekdayFromDateStr('2026-12-21')).toBe(1); // Lunes
    expect(getIsoWeekdayFromDateStr('2026-12-23')).toBe(3); // Miércoles
    expect(getIsoWeekdayFromDateStr('2026-12-25')).toBe(5); // Viernes
    expect(getIsoWeekdayFromDateStr('2026-12-27')).toBe(7); // Domingo
    expect(getIsoWeekdayFromDateStr('2026-02-30')).toBe(0);
    expect(getIsoWeekdayFromDateStr('invalid')).toBe(0);
  });

  it('evalúa correctamente pautas L-X-V y retrocompatibilidad con null/undefined/[]', () => {
    expect(isMedicationScheduledOnDate(null, '2026-12-22')).toBe(true);
    expect(isMedicationScheduledOnDate(undefined, '2026-12-22')).toBe(true);
    expect(isMedicationScheduledOnDate([], '2026-12-22')).toBe(true);
    expect(isMedicationScheduledOnDate([1, 3, 5], '2026-12-21')).toBe(true); // Lunes
    expect(isMedicationScheduledOnDate([1, 3, 5], '2026-12-22')).toBe(false); // Martes
    expect(isMedicationScheduledOnDate([1, 3, 5], '2026-12-23')).toBe(true); // Miércoles
    expect(isMedicationScheduledOnDate([1, 3, 5], '2026-12-25')).toBe(true); // Viernes
    expect(isMedicationScheduledOnDate([1, 3, 5], '2026-12-27')).toBe(false); // Domingo
    expect(isMedicationScheduledOnDate([1, 3, 5], '2026-02-30')).toBe(false);
  });
});
