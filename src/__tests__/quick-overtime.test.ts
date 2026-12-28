import { describe, expect, it } from 'vitest';
import {
  computeExitTimeForOvertimeMinutes,
  computeQuickExitOvertimeNow,
  selectDefaultTodayWorkEvent,
  type WorkEventOption,
} from '@/lib/services/overtimeService';

const TZ = 'Europe/Madrid';

function ev(id: string, title: string, start_time: string, end_time: string, organization_id: string | null = null): WorkEventOption {
  return { id, title, start_time, end_time, organization_id };
}

describe('selectDefaultTodayWorkEvent', () => {
  it('prioriza el turno ya finalizado más reciente de hoy', () => {
    const workEvents = [
      ev('m1', 'Mañana', '2026-12-28T08:00:00Z', '2026-12-28T11:00:00Z'), // 09:00-12:00 CET
      ev('m2', 'Mediodía', '2026-12-28T11:30:00Z', '2026-12-28T14:00:00Z'), // 12:30-15:00 CET
      ev('t1', 'Tarde', '2026-12-28T15:00:00Z', '2026-12-28T20:00:00Z'), // 16:00-21:00 CET (en curso)
    ];
    const nowMs = Date.parse('2026-12-28T16:00:00Z');
    const selected = selectDefaultTodayWorkEvent({
      workEvents,
      todayStr: '2026-12-28',
      timeZone: TZ,
      nowMs,
    });
    expect(selected?.id).toBe('m2');
  });

  it('si no hay finalizados hoy, prioriza el turno en curso que termina antes', () => {
    const workEvents = [
      ev('c1', 'Largo', '2026-12-28T08:00:00Z', '2026-12-28T16:00:00Z'),
      ev('c2', 'Corto', '2026-12-28T09:00:00Z', '2026-12-28T13:00:00Z'),
      ev('u1', 'Próximo', '2026-12-28T17:00:00Z', '2026-12-28T20:00:00Z'),
    ];
    const nowMs = Date.parse('2026-12-28T10:00:00Z');
    const selected = selectDefaultTodayWorkEvent({
      workEvents,
      todayStr: '2026-12-28',
      timeZone: TZ,
      nowMs,
    });
    expect(selected?.id).toBe('c2');
  });

  it('si todos son próximos hoy, prioriza el que empieza antes', () => {
    const workEvents = [
      ev('u2', 'Noche', '2026-12-28T19:00:00Z', '2026-12-28T22:00:00Z'),
      ev('u1', 'Tarde', '2026-12-28T14:00:00Z', '2026-12-28T18:00:00Z'),
    ];
    const nowMs = Date.parse('2026-12-28T07:00:00Z');
    const selected = selectDefaultTodayWorkEvent({
      workEvents,
      todayStr: '2026-12-28',
      timeZone: TZ,
      nowMs,
    });
    expect(selected?.id).toBe('u1');
  });

  it('descarta turnos de otros días y fechas inválidas o invertidas', () => {
    const workEvents = [
      ev('bad1', 'Inválido', 'not-a-date', '2026-12-28T12:00:00Z'),
      ev('bad2', 'Invertido', '2026-12-28T14:00:00Z', '2026-12-28T12:00:00Z'),
      ev('ayer', 'Ayer', '2026-12-27T09:00:00Z', '2026-12-27T17:00:00Z'),
    ];
    const selected = selectDefaultTodayWorkEvent({
      workEvents,
      todayStr: '2026-12-28',
      timeZone: TZ,
      nowMs: Date.parse('2026-12-28T18:00:00Z'),
    });
    expect(selected).toBeNull();
  });
});

describe('computeQuickExitOvertimeNow', () => {
  it('calcula minutos extra usando la hora actual en timeZone', () => {
    // Fin de turno: 15:00 CET (14:00Z), ahora: 15:45 CET (14:45Z)
    const result = computeQuickExitOvertimeNow({
      shiftStartIso: '2026-12-28T08:00:00Z',
      shiftEndIso: '2026-12-28T14:00:00Z',
      now: new Date('2026-12-28T14:45:00Z'),
      timeZone: TZ,
    });
    expect(result).toEqual({
      ok: true,
      minutes: 45,
      crossedMidnight: false,
      plannedEndTime: '15:00',
      actualExitTime: '15:45',
    });
  });

  it('rechaza 0 minutos extra cuando la hora actual coincide con el fin del turno', () => {
    const result = computeQuickExitOvertimeNow({
      shiftEndIso: '2026-12-28T14:00:00Z',
      now: new Date('2026-12-28T14:00:00Z'),
      timeZone: TZ,
    });
    expect(result.ok).toBe(false);
  });
});

describe('computeExitTimeForOvertimeMinutes', () => {
  it('suma minutos extra al fin del turno y devuelve HH:MM local', () => {
    expect(
      computeExitTimeForOvertimeMinutes({
        shiftEndIso: '2026-12-28T14:00:00Z', // 15:00 CET
        extraMinutes: 30,
        timeZone: TZ,
      }),
    ).toBe('15:30');

    expect(
      computeExitTimeForOvertimeMinutes({
        shiftEndIso: '2026-12-28T22:45:00Z', // 23:45 CET
        extraMinutes: 30,
        timeZone: TZ,
      }),
    ).toBe('00:15');
  });

  it('devuelve null ante shiftEndIso inválido o minutos fuera de [1, 1440]', () => {
    expect(
      computeExitTimeForOvertimeMinutes({
        shiftEndIso: 'invalido',
        extraMinutes: 30,
        timeZone: TZ,
      }),
    ).toBeNull();
    expect(
      computeExitTimeForOvertimeMinutes({
        shiftEndIso: '2026-12-28T14:00:00Z',
        extraMinutes: 0,
        timeZone: TZ,
      }),
    ).toBeNull();
    expect(
      computeExitTimeForOvertimeMinutes({
        shiftEndIso: '2026-12-28T14:00:00Z',
        extraMinutes: 1441,
        timeZone: TZ,
      }),
    ).toBeNull();
    expect(
      computeExitTimeForOvertimeMinutes({
        shiftEndIso: '2026-12-28T14:00:00Z',
        extraMinutes: 15.5,
        timeZone: TZ,
      }),
    ).toBeNull();
  });
});
