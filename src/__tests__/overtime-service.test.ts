import { describe, expect, it } from 'vitest';
import { computeOvertimeSummary } from '../lib/services/overtimeService';

describe('computeOvertimeSummary', () => {
  it('devuelve ceros cuando no hay registros', () => {
    expect(computeOvertimeSummary([])).toEqual({
      earnedMinutes: 0,
      usedMinutes: 0,
      netMinutes: 0,
    });
  });

  it('calcula saldo neto positivo correctamente', () => {
    expect(
      computeOvertimeSummary([
        { entry_type: 'earned', minutes: 90 },
        { entry_type: 'earned', minutes: 45 },
        { entry_type: 'used', minutes: 30 },
      ]),
    ).toEqual({
      earnedMinutes: 135,
      usedMinutes: 30,
      netMinutes: 105,
    });
  });

  it('calcula saldo neto negativo correctamente', () => {
    expect(
      computeOvertimeSummary([
        { entry_type: 'earned', minutes: 30 },
        { entry_type: 'used', minutes: 120 },
      ]),
    ).toEqual({
      earnedMinutes: 30,
      usedMinutes: 120,
      netMinutes: -90,
    });
  });
});
