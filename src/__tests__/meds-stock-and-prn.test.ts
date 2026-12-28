import { describe, expect, it } from 'vitest';
import { medicationSchema } from '@/lib/validation/medications';
import {
  computeMedicationAdherenceSummary,
  computeMedicationStockAlerts,
  findNextPendingMedicationSlot,
} from '@/lib/services/medicationAdherenceService';

describe('medicationSchema (PRN y control de stock)', () => {
  it('permite medicación a demanda (is_prn: true) sin horarios fijos', () => {
    const res = medicationSchema.safeParse({
      name: 'Ibuprofeno rescate',
      dosage: '600 mg',
      is_prn: true,
      schedule_times: [],
      stock_remaining: 12,
      low_stock_threshold: 4,
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.is_prn).toBe(true);
      expect(res.data.schedule_times).toEqual([]);
      expect(res.data.stock_remaining).toBe(12);
      expect(res.data.low_stock_threshold).toBe(4);
    }
  });

  it('exige al menos un horario en medicación fija (is_prn: false)', () => {
    const res = medicationSchema.safeParse({
      name: 'Vitamina D',
      is_prn: false,
      schedule_times: [],
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0]?.message).toContain('Añade al menos un horario');
    }
  });

  it('valida los límites de stock_remaining y low_stock_threshold', () => {
    const negStock = medicationSchema.safeParse({
      name: 'Test',
      is_prn: true,
      schedule_times: [],
      stock_remaining: -1,
    });
    expect(negStock.success).toBe(false);

    const overThreshold = medicationSchema.safeParse({
      name: 'Test',
      is_prn: true,
      schedule_times: [],
      low_stock_threshold: 1001,
    });
    expect(overThreshold.success).toBe(false);
  });
});

describe('Exclusión estricta de PRN en adherencia y siguiente toma', () => {
  const baseMeds = [
    {
      id: 'med-fixed',
      name: 'Omeprazol',
      dosage: '20 mg',
      schedule_times: ['08:00'],
      days_of_week: null,
      is_prn: false,
      active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'med-prn',
      name: 'Paracetamol',
      dosage: '1 g',
      schedule_times: [],
      days_of_week: null,
      is_prn: true,
      active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
  ];

  it('computeMedicationAdherenceSummary excluye medicación PRN', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: baseMeds,
      logs: [
        { medication_id: 'med-fixed', log_date: '2026-12-28', taken: true },
        { medication_id: 'med-prn', log_date: '2026-12-28', taken: true },
      ],
      todayDateStr: '2026-12-28',
      timeZone: 'Europe/Madrid',
      windowDays: 1,
    });

    expect(summary.totalScheduled).toBe(1);
    expect(summary.totalTaken).toBe(1);
    expect(summary.overallPct).toBe(100);
    expect(summary.items.map((i) => i.id)).toEqual(['med-fixed']);
  });

  it('findNextPendingMedicationSlot ignora medicación PRN', () => {
    const next = findNextPendingMedicationSlot({
      medications: [
        {
          id: 'med-prn-with-time',
          name: 'Rescate',
          schedule_times: ['07:00'],
          is_prn: true,
          active: true,
          created_at: '2026-12-01T00:00:00Z',
        },
        ...baseMeds,
      ],
      logs: [],
      todayDateStr: '2026-12-28',
      nowTimeStr: '07:30',
    });

    expect(next?.medicationId).toBe('med-fixed');
    expect(next?.scheduledTime).toBe('08:00');
  });
});

describe('computeMedicationStockAlerts', () => {
  it('clasifica out_of_stock y low, calcula días estimados con days_of_week y ordena correctamente', () => {
    const alerts = computeMedicationStockAlerts([
      {
        id: 'm1',
        name: 'Zinc',
        dosage: '10 mg',
        active: true,
        is_prn: false,
        schedule_times: ['08:00'],
        days_of_week: null,
        stock_remaining: 3,
        low_stock_threshold: 5,
      },
      {
        id: 'm2',
        name: 'Ácido fólico',
        active: true,
        is_prn: false,
        schedule_times: ['09:00', '21:00'],
        days_of_week: [1, 3, 5], // 3 días/semana -> (2 * 3) / 7 = 6/7 dosis/día -> floor(3 / (6/7)) = 3 días
        stock_remaining: 3,
        low_stock_threshold: 4,
      },
      {
        id: 'm3',
        name: 'Inhalador rescate',
        active: true,
        is_prn: true,
        schedule_times: [],
        stock_remaining: 0,
        low_stock_threshold: 2,
      },
      {
        id: 'm4',
        name: 'Magnesio',
        active: true,
        is_prn: false,
        schedule_times: ['22:00'],
        stock_remaining: 20,
        low_stock_threshold: 5,
      },
      {
        id: 'm5',
        name: 'Pausada',
        active: false,
        is_prn: false,
        schedule_times: ['08:00'],
        stock_remaining: 0,
        low_stock_threshold: 5,
      },
    ]);

    expect(alerts.map((a) => a.medicationId)).toEqual(['m3', 'm2', 'm1']);
    expect(alerts[0]).toMatchObject({
      medicationId: 'm3',
      severity: 'out_of_stock',
      estimatedDaysRemaining: null,
    });
    expect(alerts[1]).toMatchObject({
      medicationId: 'm2',
      severity: 'low',
      estimatedDaysRemaining: 3,
    });
    expect(alerts[2]).toMatchObject({
      medicationId: 'm1',
      severity: 'low',
      estimatedDaysRemaining: 3,
    });
  });
});
