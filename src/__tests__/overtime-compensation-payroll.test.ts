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
