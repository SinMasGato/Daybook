import { describe, expect, it } from 'vitest';
import {
  computeShiftCountdown,
  computeTodaySplitShiftSummary,
} from '@/lib/services/dashboardService';

const TZ = 'Europe/Madrid';

describe('computeShiftCountdown', () => {
  it('devuelve null sin turno o si ya finalizó', () => {
    expect(
      computeShiftCountdown({
        shift: null,
        nowMs: Date.parse('2026-12-28T10:00:00Z'),
        todayStr: '2026-12-28',
        timeZone: TZ,
      }),
    ).toBeNull();

    expect(
      computeShiftCountdown({
        shift: {
          start_time: '2026-12-28T07:00:00Z',
          end_time: '2026-12-28T09:00:00Z',
        },
        nowMs: Date.parse('2026-12-28T09:00:00Z'),
        todayStr: '2026-12-28',
        timeZone: TZ,
      }),
    ).toBeNull();
  });

  it('formatea turno en curso con menos y más de 60 minutos restantes', () => {
    const lessThanHour = computeShiftCountdown({
      shift: {
        start_time: '2026-12-28T08:00:00Z',
        end_time: '2026-12-28T14:00:00Z', // 15:00 CET
      },
      nowMs: Date.parse('2026-12-28T13:15:00Z'),
      todayStr: '2026-12-28',
      timeZone: TZ,
    });
    expect(lessThanHour).toEqual({
      status: 'in_progress',
      label: 'En curso · Sales a las 15:00 (quedan 45 min)',
      remainingMinutes: 45,
    });

    const moreThanHour = computeShiftCountdown({
      shift: {
        start_time: '2026-12-28T08:00:00Z',
        end_time: '2026-12-28T14:00:00Z', // 15:00 CET
      },
      nowMs: Date.parse('2026-12-28T11:30:00Z'),
      todayStr: '2026-12-28',
      timeZone: TZ,
    });
    expect(moreThanHour).toEqual({
      status: 'in_progress',
      label: 'En curso · Sales a las 15:00 (quedan 2h 30m)',
      remainingMinutes: 150,
    });
  });

  it('formatea próximo turno hoy, mañana y fecha futura', () => {
    const todayShort = computeShiftCountdown({
      shift: {
        start_time: '2026-12-28T14:30:00Z',
        end_time: '2026-12-28T18:00:00Z',
      },
      nowMs: Date.parse('2026-12-28T14:00:00Z'),
      todayStr: '2026-12-28',
      timeZone: TZ,
    });
    expect(todayShort?.status).toBe('upcoming_today');
    expect(todayShort?.label).toBe('Empiezas en 30 min');

    const todayLong = computeShiftCountdown({
      shift: {
        start_time: '2026-12-28T15:30:00Z',
        end_time: '2026-12-28T20:00:00Z',
      },
      nowMs: Date.parse('2026-12-28T14:00:00Z'),
      todayStr: '2026-12-28',
      timeZone: TZ,
    });
    expect(todayLong?.status).toBe('upcoming_today');
    expect(todayLong?.label).toBe('Empiezas en 1h 30m');

    const tomorrow = computeShiftCountdown({
      shift: {
        start_time: '2026-12-29T08:00:00Z', // 09:00 CET
        end_time: '2026-12-29T16:00:00Z',
      },
      nowMs: Date.parse('2026-12-28T18:00:00Z'),
      todayStr: '2026-12-28',
      timeZone: TZ,
    });
    expect(tomorrow?.status).toBe('upcoming_tomorrow');
    expect(tomorrow?.label).toBe('Empiezas mañana a las 09:00');

    const future = computeShiftCountdown({
      shift: {
        start_time: '2026-12-31T08:00:00Z', // 09:00 CET
        end_time: '2026-12-31T16:00:00Z',
      },
      nowMs: Date.parse('2026-12-28T18:00:00Z'),
      todayStr: '2026-12-28',
      timeZone: TZ,
    });
    expect(future?.status).toBe('upcoming_future');
    expect(future?.label).toContain('31 dic 2026');
    expect(future?.label).toContain('09:00');
  });
});

describe('computeTodaySplitShiftSummary', () => {
  it('detecta turno partido con descanso entre primer y segundo bloque', () => {
    const summary = computeTodaySplitShiftSummary({
      ownTodayWorkEvents: [
        { start_time: '2026-12-28T16:00:00Z', end_time: '2026-12-28T20:00:00Z' }, // 17:00-21:00 CET
        { start_time: '2026-12-28T09:00:00Z', end_time: '2026-12-28T13:00:00Z' }, // 10:00-14:00 CET
      ],
      timeZone: TZ,
    });
    expect(summary).toEqual({
      blocksCount: 2,
      breakMinutes: 180,
      breakStartLabel: '14:00',
      breakEndLabel: '17:00',
      label: 'Turno partido hoy · descanso 3h entre 14:00 y 17:00',
    });
  });

  it('devuelve null con un solo bloque o sin descanso entre bloques', () => {
    expect(
      computeTodaySplitShiftSummary({
        ownTodayWorkEvents: [
          { start_time: '2026-12-28T09:00:00Z', end_time: '2026-12-28T17:00:00Z' },
        ],
        timeZone: TZ,
      }),
    ).toBeNull();

    expect(
      computeTodaySplitShiftSummary({
        ownTodayWorkEvents: [
          { start_time: '2026-12-28T09:00:00Z', end_time: '2026-12-28T13:00:00Z' },
          { start_time: '2026-12-28T13:00:00Z', end_time: '2026-12-28T17:00:00Z' },
        ],
        timeZone: TZ,
      }),
    ).toBeNull();
  });
});
