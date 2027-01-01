import { describe, expect, it } from 'vitest';
import {
  computeGregorianEasterSunday,
  findWorkedShiftsOnHolidays,
  getSpainHolidaysForYear,
} from '@/lib/holidays/spainHolidays';

describe('computeGregorianEasterSunday', () => {
  it('calcula correctamente el Domingo de Pascua para 2025, 2026 y 2027', () => {
    expect(computeGregorianEasterSunday(2025)).toBe('2025-04-20');
    expect(computeGregorianEasterSunday(2026)).toBe('2026-04-05');
    expect(computeGregorianEasterSunday(2027)).toBe('2027-03-28');
  });
});

describe('getSpainHolidaysForYear', () => {
  it('diferencia Jueves Santo y Lunes de Pascua entre ES-MD, ES-CT y ES-VC', () => {
    const madrid2026 = getSpainHolidaysForYear(2026, 'ES-MD');
    const cataluna2026 = getSpainHolidaysForYear(2026, 'ES-CT');
    const valencia2026 = getSpainHolidaysForYear(2026, 'ES-VC');

    const datesMd = madrid2026.map((h) => h.dateStr);
    const datesCt = cataluna2026.map((h) => h.dateStr);
    const datesVc = valencia2026.map((h) => h.dateStr);

    // 2026-04-05 es Pascua -> Jueves Santo 2026-04-02, Lunes de Pascua 2026-04-06
    expect(datesMd).toContain('2026-04-02');
    expect(datesMd).not.toContain('2026-04-06');
    expect(datesMd).toContain('2026-05-02');

    expect(datesCt).not.toContain('2026-04-02');
    expect(datesCt).toContain('2026-04-06');
    expect(datesCt).toContain('2026-09-11');

    expect(datesVc).not.toContain('2026-04-02');
    expect(datesVc).toContain('2026-04-06');
    expect(datesVc).toContain('2026-10-09');
  });

  it('no incluye 25 de octubre en ES-PV y devuelve fechas ordenadas y únicas', () => {
    const euskadi2026 = getSpainHolidaysForYear(2026, 'ES-PV');
    const dates = euskadi2026.map((h) => h.dateStr);

    expect(dates).not.toContain('2026-10-25');
    expect(dates).toContain('2026-04-06');
    expect(new Set(dates).size).toBe(dates.length);
    const sorted = [...dates].sort((a, b) => a.localeCompare(b));
    expect(dates).toEqual(sorted);
  });
});

describe('findWorkedShiftsOnHolidays', () => {
  it('detecta turnos nocturnos que arrancan a las 23:30 en festivo y excluye fechas ya registradas', () => {
    const holidays = getSpainHolidaysForYear(2026, 'ES-MD');
    const events = [
      {
        id: 'ev-1',
        title: 'Turno noche',
        // 2026-05-01 23:30 Europe/Madrid (UTC+2 -> 21:30Z)
        start_time: '2026-05-01T21:30:00.000Z',
      },
      {
        id: 'ev-2',
        title: 'Turno mañana',
        // 2026-05-02 09:00 Europe/Madrid (UTC+2 -> 07:00Z)
        start_time: '2026-05-02T07:00:00.000Z',
      },
    ];

    const matches = findWorkedShiftsOnHolidays({
      events,
      holidays,
      timeZone: 'Europe/Madrid',
      alreadyRecordedHolidayDates: new Set(['2026-05-02']),
    });

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      dateStr: '2026-05-01',
      holidayName: 'Fiesta del Trabajo',
      eventId: 'ev-1',
    });
  });
});
