import { describe, expect, it } from 'vitest';
import {
  computeOvertimeCompensationSummary,
  computeOvertimeSummary,
  estimateGrossPayCents,
  formatPayrollPeriodLabel,
  normalizePayrollCutoffDay,
  resolvePayrollPeriodKey,
} from '@/lib/services/overtimeService';
import {
  overtimeEntrySchema,
  overtimePayrollVerifySchema,
  payrollSettingsSchema,
} from '@/lib/validation/overtime';

describe('overtime compensation & payroll cutoff', () => {
  it('mantiene computeOvertimeSummary con las 3 claves exactas', () => {
    const result = computeOvertimeSummary([
      { entry_type: 'earned', minutes: 120 },
      { entry_type: 'used', minutes: 30 },
      { entry_type: 'earned', minutes: 60, voided_at: '2026-12-01T00:00:00Z' },
      { entry_type: 'earned', minutes: 45, status: 'rejected' },
    ]);

    expect(result).toEqual({
      earnedMinutes: 120,
      usedMinutes: 30,
      netMinutes: 90,
    });
  });

  it('desglosa correctamente bolsa recuperable vs horas abonadas verificadas/pendientes', () => {
    const summary = computeOvertimeCompensationSummary([
      { entry_type: 'earned', minutes: 120, compensation_mode: 'time_off' },
      { entry_type: 'earned', minutes: 60 }, // legacy sin compensation_mode -> time_off
      {
        entry_type: 'earned',
        minutes: 90,
        compensation_mode: 'paid',
        payroll_verified: true,
      },
      {
        entry_type: 'earned',
        minutes: 45,
        compensation_mode: 'paid',
        payroll_verified: false,
      },
      { entry_type: 'used', minutes: 30 },
      // Excluidas
      {
        entry_type: 'earned',
        minutes: 100,
        compensation_mode: 'paid',
        payroll_verified: true,
        voided_at: '2026-12-10T10:00:00Z',
      },
      {
        entry_type: 'earned',
        minutes: 80,
        compensation_mode: 'time_off',
        status: 'rejected',
      },
    ]);

    expect(summary).toEqual({
      earnedMinutes: 315,
      usedMinutes: 30,
      netMinutes: 285,
      earnedTimeOffMinutes: 180,
      earnedPaidMinutes: 135,
      recoverableNetMinutes: 150,
      verifiedPaidMinutes: 90,
      unverifiedPaidMinutes: 45,
    });
  });

  it('normaliza el día de corte de nómina en el rango [1, 28]', () => {
    expect(normalizePayrollCutoffDay(undefined)).toBe(1);
    expect(normalizePayrollCutoffDay(null)).toBe(1);
    expect(normalizePayrollCutoffDay(0)).toBe(1);
    expect(normalizePayrollCutoffDay(29)).toBe(1);
    expect(normalizePayrollCutoffDay(20.9)).toBe(20);
    expect(normalizePayrollCutoffDay(15)).toBe(15);
  });

  it('resuelve claves de periodo cronológicas incluso cruzando diciembre a enero', () => {
    expect(resolvePayrollPeriodKey('invalid', 20)).toBeNull();
    expect(resolvePayrollPeriodKey('2026-12-15', 1)).toBe('2026-12');
    expect(resolvePayrollPeriodKey('2026-12-19', 20)).toBe('2026-12');
    expect(resolvePayrollPeriodKey('2026-12-20', 20)).toBe('2027-01');
    expect(resolvePayrollPeriodKey('2026-11-20', 20)).toBe('2026-12');
  });

  it('formatea etiquetas de periodo en español para corte 1 y corte > 1', () => {
    expect(formatPayrollPeriodLabel('2026-12', 1)).toBe('Diciembre de 2026');
    expect(formatPayrollPeriodLabel('2026-12', 20)).toBe('20 nov – 19 dic 2026');
    expect(formatPayrollPeriodLabel('2027-01', 20)).toBe('20 dic 2026 – 19 ene 2027');
  });

  it('estima importe bruto en céntimos de forma segura', () => {
    expect(estimateGrossPayCents(120, null)).toBeNull();
    expect(estimateGrossPayCents(120, -100)).toBeNull();
    expect(estimateGrossPayCents(0, 1500)).toBe(0);
    expect(estimateGrossPayCents(90, 1500)).toBe(2250);
  });

  it('valida los nuevos esquemas Zod de compensación, verificación y ajustes de nómina', () => {
    const entryOk = overtimeEntrySchema.safeParse({
      entry_date: '2026-12-20',
      entry_type: 'earned',
      minutes: 60,
      compensation_mode: 'paid',
    });
    expect(entryOk.success).toBe(true);

    const entryDefault = overtimeEntrySchema.safeParse({
      entry_date: '2026-12-20',
      entry_type: 'earned',
      minutes: 60,
    });
    expect(entryDefault.success).toBe(true);
    if (entryDefault.success) {
      expect(entryDefault.data.compensation_mode).toBe('time_off');
    }

    expect(
      overtimePayrollVerifySchema.safeParse({
        entryId: '11111111-1111-4111-8111-111111111111',
        payroll_verified: true,
      }).success,
    ).toBe(true);
    expect(
      overtimePayrollVerifySchema.safeParse({
        entryId: 'not-a-uuid',
        payroll_verified: true,
      }).success,
    ).toBe(false);

    expect(
      payrollSettingsSchema.safeParse({
        payroll_cutoff_day: 20,
        overtime_hourly_rate_cents: 1500,
      }).success,
    ).toBe(true);
    expect(
      payrollSettingsSchema.safeParse({
        payroll_cutoff_day: 29,
        overtime_hourly_rate_cents: null,
      }).success,
    ).toBe(false);
  });

  it('filtra correctamente registros pendientes de verificación en el periodo de corte activo', () => {
    const activePeriod = resolvePayrollPeriodKey('2026-12-20', 20);
    expect(activePeriod).toBe('2027-01');

    const entries = [
      { id: '1', entry_date: '2026-12-10', status: 'approved', voided_at: null, payroll_verified: false },
      { id: '2', entry_date: '2026-12-22', status: 'approved', voided_at: null, payroll_verified: true },
      { id: '3', entry_date: '2026-12-23', status: 'rejected', voided_at: null, payroll_verified: false },
      { id: '4', entry_date: '2026-12-24', status: 'approved', voided_at: '2026-12-24T12:00:00Z', payroll_verified: false },
      { id: '5', entry_date: '2026-12-21', status: 'approved', voided_at: null, payroll_verified: false },
    ];

    const pending = entries.filter(
      (entry) =>
        !entry.voided_at &&
        entry.status !== 'rejected' &&
        entry.payroll_verified !== true &&
        resolvePayrollPeriodKey(entry.entry_date, 20) === activePeriod,
    );
    expect(pending.map((e) => e.id)).toEqual(['5']);
  });
});

describe('resolvePayrollPeriodBounds y computePeriodPlannedVsActualPayroll', () => {
  it('calcula límites exactos para corte día 1 (febrero bisiesto, no bisiesto y meses 30/31)', async () => {
    const { resolvePayrollPeriodBounds } = await import('@/lib/services/overtimeService');

    expect(resolvePayrollPeriodBounds('2024-02-15', 1)).toEqual({
      periodKey: '2024-02',
      periodLabel: expect.any(String),
      periodStartDate: '2024-02-01',
      periodEndDate: '2024-02-29',
      periodDays: 29,
    });

    expect(resolvePayrollPeriodBounds('2025-02-15', 1)).toEqual({
      periodKey: '2025-02',
      periodLabel: expect.any(String),
      periodStartDate: '2025-02-01',
      periodEndDate: '2025-02-28',
      periodDays: 28,
    });

    expect(resolvePayrollPeriodBounds('2026-04-10', 1)).toEqual({
      periodKey: '2026-04',
      periodLabel: expect.any(String),
      periodStartDate: '2026-04-01',
      periodEndDate: '2026-04-30',
      periodDays: 30,
    });
  });

  it('calcula límites exactos para corte día 25 cruzando cambio de año (dic -> ene)', async () => {
    const { resolvePayrollPeriodBounds } = await import('@/lib/services/overtimeService');

    expect(resolvePayrollPeriodBounds('2026-12-29', 25)).toEqual({
      periodKey: '2027-01',
      periodLabel: expect.any(String),
      periodStartDate: '2026-12-25',
      periodEndDate: '2027-01-24',
      periodDays: 31,
    });
  });

  it('unifica contrato prorrateado, planificado neto, fichado real y extra abonable', async () => {
    const { computePeriodPlannedVsActualPayroll } = await import('@/lib/services/overtimeService');

    const baseParams = {
      todayDateStr: '2026-11-15',
      timeZone: 'Europe/Madrid',
      payrollCutoffDay: 1,
      weeklyContractHours: 40,
      workEvents: [
        {
          id: 'ev-1',
          title: 'Turno 1',
          start_time: '2026-11-10T08:00:00.000Z',
          end_time: '2026-11-10T16:30:00.000Z',
          break_minutes: 30,
        },
        {
          id: 'ev-out',
          title: 'Fuera de periodo',
          start_time: '2026-10-31T08:00:00.000Z',
          end_time: '2026-10-31T16:00:00.000Z',
          break_minutes: 0,
        },
      ],
      clockEntries: [
        {
          clock_in: '2026-11-10T08:00:00.000Z',
          clock_out: '2026-11-10T16:45:00.000Z',
          worked_minutes: 495,
        },
        {
          clock_in: '2026-11-11T08:00:00.000Z',
          clock_out: null,
          worked_minutes: null,
        },
      ],
      overtimeEntries: [
        {
          entry_date: '2026-11-10',
          entry_type: 'earned' as const,
          compensation_mode: 'paid' as const,
          minutes: 60,
          status: 'approved',
          voided_at: null,
        },
        {
          entry_date: '2026-11-11',
          entry_type: 'earned' as const,
          compensation_mode: 'time_off' as const,
          minutes: 30,
          status: 'pending',
          voided_at: null,
        },
        {
          entry_date: '2026-11-12',
          entry_type: 'used' as const,
          compensation_mode: 'time_off' as const,
          minutes: 15,
          status: 'approved',
          voided_at: null,
        },
      ],
    };

    const withoutRate = computePeriodPlannedVsActualPayroll({
      ...baseParams,
      hourlyRateCents: null,
    });
    expect(withoutRate).not.toBeNull();
    expect(withoutRate?.periodDays).toBe(30);
    expect(withoutRate?.contractMinutes).toBe(Math.round((40 * 60 * 30) / 7));
    expect(withoutRate?.plannedMinutes).toBe(480);
    expect(withoutRate?.actualClockedMinutes).toBe(495);
    expect(withoutRate?.deltaActualVsPlannedMinutes).toBe(15);
    expect(withoutRate?.earnedApprovedMinutes).toBe(60);
    expect(withoutRate?.earnedPendingMinutes).toBe(30);
    expect(withoutRate?.earnedPaidMinutes).toBe(60);
    expect(withoutRate?.usedMinutes).toBe(15);
    expect(withoutRate?.netOvertimeMinutes).toBe(45);
    expect(withoutRate?.estimatedOvertimeGrossPayCents).toBeNull();

    const withRate = computePeriodPlannedVsActualPayroll({
      ...baseParams,
      hourlyRateCents: 1500,
    });
    expect(withRate?.estimatedOvertimeGrossPayCents).toBe(1500);
  });
});
