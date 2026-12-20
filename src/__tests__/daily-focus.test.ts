import { describe, expect, it } from 'vitest';
import { getDailyFocusMessage } from '../lib/daily-focus';

describe('getDailyFocusMessage', () => {
  it('devuelve un mensaje no vacío y determinista para la misma fecha', () => {
    const first = getDailyFocusMessage('2026-12-20');
    const second = getDailyFocusMessage('2026-12-20');
    expect(first.length).toBeGreaterThan(10);
    expect(first).toBe(second);
  });

  it('varía entre días consecutivos', () => {
    const day1 = getDailyFocusMessage('2026-12-20');
    const day2 = getDailyFocusMessage('2026-12-21');
    expect(day1).not.toBe(day2);
  });
});
