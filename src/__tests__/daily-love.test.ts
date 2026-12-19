import { describe, expect, it } from 'vitest';
import { getDailyLoveMessage } from '../lib/daily-love';

describe('getDailyLoveMessage', () => {
  it('devuelve un mensaje no vacío y determinista para la misma fecha', () => {
    const first = getDailyLoveMessage('2026-12-19');
    const second = getDailyLoveMessage('2026-12-19');

    expect(first.trim().length).toBeGreaterThan(0);
    expect(first).toBe(second);
  });

  it('varía entre días consecutivos', () => {
    const day1 = getDailyLoveMessage('2026-12-19');
    const day2 = getDailyLoveMessage('2026-12-20');
    const day3 = getDailyLoveMessage('2026-12-21');

    expect(day1).not.toBe(day2);
    expect(day2).not.toBe(day3);
  });
});
