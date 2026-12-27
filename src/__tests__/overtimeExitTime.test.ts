import { describe, expect, it } from 'vitest';
import {
  computeOvertimeMinutesFromExitTime,
  MAX_EXIT_CROSS_MIDNIGHT_MINUTES,
  MAX_EXIT_OVERTIME_MINUTES,
} from '../lib/services/overtimeService';

describe('computeOvertimeMinutesFromExitTime', () => {
  it('expone los límites máximos esperados', () => {
    expect(MAX_EXIT_CROSS_MIDNIGHT_MINUTES).toBe(600);
    expect(MAX_EXIT_OVERTIME_MINUTES).toBe(960);
  });

  it('calcula minutos extra en el mismo día respetando la zona horaria', () => {
    const result = computeOvertimeMinutesFromExitTime({
      shiftStartIso: '2026-12-20T15:00:00Z', // 16:00 Madrid
      shiftEndIso: '2026-12-20T21:00:00Z', // 22:00 Madrid
      actualExitTime: '23:15',
      timeZone: 'Europe/Madrid',
    });

    expect(result).toEqual({
      ok: true,
      minutes: 75,
      crossedMidnight: false,
      plannedEndTime: '22:00',
      actualExitTime: '23:15',
    });
  });

  it('soporta horario de verano (DST) correctamente', () => {
    const result = computeOvertimeMinutesFromExitTime({
      shiftStartIso: '2026-07-15T14:00:00Z', // 16:00 CEST
      shiftEndIso: '2026-07-15T20:00:00Z', // 22:00 CEST
      actualExitTime: '22:45',
      timeZone: 'Europe/Madrid',
    });

    expect(result).toEqual({
      ok: true,
      minutes: 45,
      crossedMidnight: false,
      plannedEndTime: '22:00',
      actualExitTime: '22:45',
    });
  });

  it('calcula cruce de medianoche dentro del límite de 600 minutos', () => {
    const result = computeOvertimeMinutesFromExitTime({
      shiftStartIso: '2026-12-20T16:00:00+01:00',
      shiftEndIso: '2026-12-20T23:30:00+01:00',
      actualExitTime: '00:45',
      timeZone: 'Europe/Madrid',
    });

    expect(result).toEqual({
      ok: true,
      minutes: 75,
      crossedMidnight: true,
      plannedEndTime: '23:30',
      actualExitTime: '00:45',
    });

    // Límite exacto de cruce de medianoche: 14:00 -> 00:00 (600 min)
    const boundaryOk = computeOvertimeMinutesFromExitTime({
      shiftEndIso: '2026-12-20T14:00:00+01:00',
      actualExitTime: '00:00',
      timeZone: 'Europe/Madrid',
    });
    expect(boundaryOk).toEqual({
      ok: true,
      minutes: 600,
      crossedMidnight: true,
      plannedEndTime: '14:00',
      actualExitTime: '00:00',
    });
  });

  it('rechaza salidas anteriores al fin del turno o que superan el límite de cruce de medianoche', () => {
    const earlier = computeOvertimeMinutesFromExitTime({
      shiftEndIso: '2026-12-20T22:00:00+01:00',
      actualExitTime: '21:30',
      timeZone: 'Europe/Madrid',
    });
    expect(earlier.ok).toBe(false);

    // 13:59 -> 00:00 implica 601 minutos (> 600)
    const boundaryExceeded = computeOvertimeMinutesFromExitTime({
      shiftEndIso: '2026-12-20T13:59:00+01:00',
      actualExitTime: '00:00',
      timeZone: 'Europe/Madrid',
    });
    expect(boundaryExceeded.ok).toBe(false);
  });

  it('aplica el límite máximo de 960 minutos en el mismo día', () => {
    const boundaryOk = computeOvertimeMinutesFromExitTime({
      shiftEndIso: '2026-12-20T07:00:00+01:00',
      actualExitTime: '23:00',
      timeZone: 'Europe/Madrid',
    });
    expect(boundaryOk).toEqual({
      ok: true,
      minutes: 960,
      crossedMidnight: false,
      plannedEndTime: '07:00',
      actualExitTime: '23:00',
    });

    const boundaryTooHigh = computeOvertimeMinutesFromExitTime({
      shiftEndIso: '2026-12-20T07:00:00+01:00',
      actualExitTime: '23:01',
      timeZone: 'Europe/Madrid',
    });
    expect(boundaryTooHigh.ok).toBe(false);
  });

  it('rechaza hora de salida igual al fin del turno (rawDiff === 0)', () => {
    const result = computeOvertimeMinutesFromExitTime({
      shiftEndIso: '2026-12-20T22:00:00+01:00',
      actualExitTime: '22:00',
      timeZone: 'Europe/Madrid',
    });
    expect(result.ok).toBe(false);
  });

  it('valida shiftEndIso, shiftStartIso, formato 24h y zona horaria sin lanzar excepciones', () => {
    expect(
      computeOvertimeMinutesFromExitTime({
        shiftEndIso: 'fecha-invalida',
        actualExitTime: '23:00',
        timeZone: 'Europe/Madrid',
      }).ok,
    ).toBe(false);

    expect(
      computeOvertimeMinutesFromExitTime({
        shiftStartIso: 'fecha-invalida',
        shiftEndIso: '2026-12-20T22:00:00+01:00',
        actualExitTime: '23:00',
        timeZone: 'Europe/Madrid',
      }).ok,
    ).toBe(false);

    expect(
      computeOvertimeMinutesFromExitTime({
        shiftStartIso: '2026-12-20T22:00:00+01:00',
        shiftEndIso: '2026-12-20T20:00:00+01:00',
        actualExitTime: '23:00',
        timeZone: 'Europe/Madrid',
      }).ok,
    ).toBe(false);

    for (const badTime of ['', '24:00', '9:30', '12:60', 'abc']) {
      expect(
        computeOvertimeMinutesFromExitTime({
          shiftEndIso: '2026-12-20T22:00:00+01:00',
          actualExitTime: badTime,
          timeZone: 'Europe/Madrid',
        }).ok,
      ).toBe(false);
    }

    expect(
      computeOvertimeMinutesFromExitTime({
        shiftEndIso: '2026-12-20T22:00:00+01:00',
        actualExitTime: '23:00',
        timeZone: 'Invalid/Zone_XYZ',
      }).ok,
    ).toBe(false);
  });
});
