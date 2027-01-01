import { describe, expect, it } from 'vitest';
import {
  computeMedicationWeekStrip,
  computeMedicationWeeklyStreak,
  type MedicationAdherenceInputLog,
  type MedicationAdherenceInputMed,
  type MedicationDayStripItem,
} from '@/lib/services/medicationAdherenceService';
import { detectHorizontalSwipe, isPullToRefreshTriggered } from '@/lib/touchGestures';

const baseMed = (overrides: Partial<MedicationAdherenceInputMed> = {}): MedicationAdherenceInputMed => ({
  id: 'med-1',
  name: 'Ibuprofeno',
  dosage: '400mg',
  schedule_times: ['08:00', '20:00'],
  days_of_week: null,
  is_prn: false,
  active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

describe('computeMedicationWeekStrip', () => {
  it('devuelve 7 días exactos, excluye PRN y clasifica complete, partial, missed, pending y none', () => {
    const today = '2027-01-01';
    const medications: MedicationAdherenceInputMed[] = [
      baseMed({ id: 'med-1', schedule_times: ['08:00', '20:00'], days_of_week: [1, 2, 3, 4, 5, 6] }), // L-S (no domingo 2026-12-27)
      baseMed({ id: 'med-prn', is_prn: true, schedule_times: ['12:00'] }),
    ];

    const logs: MedicationAdherenceInputLog[] = [
      // 2026-12-26 (Sábado): complete (2/2)
      { medication_id: 'med-1', log_date: '2026-12-26', taken: true },
      { medication_id: 'med-1', log_date: '2026-12-26', taken: true },
      // 2026-12-27 (Domingo): none (sin pautas)
      // 2026-12-28 (Lunes): missed (0/2 en pasado)
      // 2026-12-29 (Martes): partial (1/2)
      { medication_id: 'med-1', log_date: '2026-12-29', taken: true },
      // 2026-12-30 (Miércoles): complete (2/2)
      { medication_id: 'med-1', log_date: '2026-12-30', taken: true },
      { medication_id: 'med-1', log_date: '2026-12-30', taken: true },
      // 2026-12-31 (Jueves): complete (2/2)
      { medication_id: 'med-1', log_date: '2026-12-31', taken: true },
      { medication_id: 'med-1', log_date: '2026-12-31', taken: true },
      // 2027-01-01 (Viernes, hoy): pending (0/2)
      // PRN log que no debe contar para scheduledCount
      { medication_id: 'med-prn', log_date: '2026-12-27', taken: true },
    ];

    const strip = computeMedicationWeekStrip({
      medications,
      logs,
      todayDateStr: today,
    });

    expect(strip).toHaveLength(7);
    expect(strip.map((d) => d.dateStr)).toEqual([
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
    expect(strip[0].status).toBe('complete');
    expect(strip[1].status).toBe('none');
    expect(strip[1].scheduledCount).toBe(0);
    expect(strip[2].status).toBe('missed');
    expect(strip[3].status).toBe('partial');
    expect(strip[4].status).toBe('complete');
    expect(strip[5].status).toBe('complete');
    expect(strip[6].status).toBe('pending');
  });
});

describe('computeMedicationWeeklyStreak', () => {
  it('cuenta días complete consecutivos saltando pending de hoy y none', () => {
    const strip: MedicationDayStripItem[] = [
      { dateStr: '2026-12-26', weekdayShort: 'S', dayNumber: 26, scheduledCount: 2, takenCount: 0, status: 'missed' },
      { dateStr: '2026-12-27', weekdayShort: 'D', dayNumber: 27, scheduledCount: 2, takenCount: 2, status: 'complete' },
      { dateStr: '2026-12-28', weekdayShort: 'L', dayNumber: 28, scheduledCount: 0, takenCount: 0, status: 'none' },
      { dateStr: '2026-12-29', weekdayShort: 'M', dayNumber: 29, scheduledCount: 2, takenCount: 2, status: 'complete' },
      { dateStr: '2026-12-30', weekdayShort: 'X', dayNumber: 30, scheduledCount: 2, takenCount: 2, status: 'complete' },
      { dateStr: '2026-12-31', weekdayShort: 'J', dayNumber: 31, scheduledCount: 2, takenCount: 2, status: 'complete' },
      { dateStr: '2027-01-01', weekdayShort: 'V', dayNumber: 1, scheduledCount: 2, takenCount: 0, status: 'pending' },
    ];

    expect(computeMedicationWeeklyStreak(strip)).toBe(4);
  });
});

describe('detectHorizontalSwipe', () => {
  it('detecta swipe izquierda como next y derecha como prev', () => {
    expect(
      detectHorizontalSwipe({ startX: 200, startY: 100, endX: 110, endY: 105 }),
    ).toBe('next');
    expect(
      detectHorizontalSwipe({ startX: 100, startY: 100, endX: 190, endY: 110 }),
    ).toBe('prev');
  });

  it('ignora scroll vertical o swipe corto', () => {
    expect(
      detectHorizontalSwipe({ startX: 100, startY: 100, endX: 180, endY: 200 }),
    ).toBeNull();
    expect(
      detectHorizontalSwipe({ startX: 100, startY: 100, endX: 130, endY: 100 }),
    ).toBeNull();
  });
});

describe('isPullToRefreshTriggered', () => {
  it('activa solo con arrastre vertical largo', () => {
    expect(
      isPullToRefreshTriggered({ startX: 100, startY: 10, currentX: 108, currentY: 95 }),
    ).toBe(true);
    expect(
      isPullToRefreshTriggered({ startX: 100, startY: 10, currentX: 100, currentY: 60 }),
    ).toBe(false);
    expect(
      isPullToRefreshTriggered({ startX: 100, startY: 10, currentX: 180, currentY: 95 }),
    ).toBe(false);
  });
});
