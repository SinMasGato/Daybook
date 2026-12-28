import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  DEFAULT_ANNUAL_VACATION_DAYS,
  annualAllowanceInputSchema,
  computeAnnualHolidaySummary,
  isMissingSchemaError,
  leaveHolidayEntryInputSchema,
  loadAnnualHolidayBalance,
} from '@/lib/services/holidayBalanceService';

describe('validación Zod de vacaciones y festivos', () => {
  it('valida annualAllowanceInputSchema con enteros y medios días', () => {
    expect(
      annualAllowanceInputSchema.safeParse({ year: 2026, annual_allowance_days: 22.5 }).success,
    ).toBe(true);
    expect(
      annualAllowanceInputSchema.safeParse({ year: 2026, annual_allowance_days: 22.3 }).success,
    ).toBe(false);
    expect(
      annualAllowanceInputSchema.safeParse({ year: 2026, annual_allowance_days: -1 }).success,
    ).toBe(false);
  });

  it('valida leaveHolidayEntryInputSchema', () => {
    expect(
      leaveHolidayEntryInputSchema.safeParse({
        entry_date: '2026-12-25',
        entry_type: 'worked_holiday',
        days: 0.5,
        label: 'Navidad',
      }).success,
    ).toBe(true);
    expect(
      leaveHolidayEntryInputSchema.safeParse({
        entry_date: '25-12-2026',
        entry_type: 'vacation',
        days: 1,
      }).success,
    ).toBe(false);
    expect(
      leaveHolidayEntryInputSchema.safeParse({
        entry_date: '2026-08-10',
        entry_type: 'vacation',
        days: 2,
      }).success,
    ).toBe(false);
  });
});

describe('computeAnnualHolidaySummary', () => {
  it('calcula saldo de vacaciones con medios días y filtra por año', () => {
    const summary = computeAnnualHolidaySummary({
      year: 2026,
      annualAllowanceDays: 22,
      entries: [
        { entry_date: '2026-08-03', entry_type: 'vacation', days: 1 },
        { entry_date: '2026-08-04', entry_type: 'vacation', days: 0.5 },
        { entry_date: '2025-08-04', entry_type: 'vacation', days: 1 },
        { entry_date: '2026-12-25', entry_type: 'worked_holiday', days: 1 },
        { entry_date: '2026-12-26', entry_type: 'worked_holiday', days: 0.5 },
        { entry_date: '2026-12-30', entry_type: 'compensated_holiday', days: 0.5 },
      ],
    });

    expect(summary.vacationUsedDays).toBe(1.5);
    expect(summary.vacationRemainingDays).toBe(20.5);
    expect(summary.workedHolidayDays).toBe(1.5);
    expect(summary.compensatedHolidayDays).toBe(0.5);
    expect(summary.pendingHolidayCompensationDays).toBe(1);
  });

  it('mantiene festivos pendientes en cero cuando se compensa todo o más', () => {
    const summary = computeAnnualHolidaySummary({
      year: 2026,
      annualAllowanceDays: 20,
      entries: [
        { entry_date: '2026-01-01', entry_type: 'worked_holiday', days: 1 },
        { entry_date: '2026-01-10', entry_type: 'compensated_holiday', days: 1 },
      ],
    });

    expect(summary.pendingHolidayCompensationDays).toBe(0);
  });
});

describe('isMissingSchemaError y loadAnnualHolidayBalance', () => {
  it('detecta PGRST205 y 42P01', () => {
    expect(isMissingSchemaError({ code: 'PGRST205' })).toBe(true);
    expect(isMissingSchemaError({ code: '42P01' })).toBe(true);
    expect(isMissingSchemaError({ code: '23505', message: 'duplicate key' })).toBe(false);
  });

  it('devuelve schemaPending: true si falta la tabla en Supabase', async () => {
    const mockFrom = vi.fn(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: null,
              error: { code: 'PGRST205', message: 'Could not find the table' },
            }),
          }),
          gte: () => ({
            lte: () => ({
              order: () => ({
                order: async () => ({
                  data: null,
                  error: { code: '42P01', message: 'relation does not exist' },
                }),
              }),
            }),
          }),
        }),
      }),
    }));

    const supabase = { from: mockFrom } as unknown as SupabaseClient<Database>;
    const result = await loadAnnualHolidayBalance(supabase, 'user-1', 2026);

    expect(result.schemaPending).toBe(true);
    expect(result.error).toBeNull();
    expect(result.entries).toEqual([]);
    expect(result.summary.annualAllowanceDays).toBe(DEFAULT_ANNUAL_VACATION_DAYS);
  });
});
