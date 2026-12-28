import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database, LeaveHolidayEntryType } from '@/types/database';

export type LeaveHolidayEntryRow = Database['public']['Tables']['leave_and_holiday_entries']['Row'];
export type AnnualLeaveBalanceRow = Database['public']['Tables']['annual_leave_balances']['Row'];

export const DEFAULT_ANNUAL_VACATION_DAYS = 22;

export const leaveHolidayEntryTypeSchema = z.enum([
  'vacation',
  'worked_holiday',
  'compensated_holiday',
]);

export const annualAllowanceInputSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  annual_allowance_days: z
    .number()
    .min(0, 'Los días asignados no pueden ser negativos.')
    .max(365, 'No puede superar los 365 días.')
    .refine((v) => Math.round(v * 2) === v * 2, 'Usa días enteros o medios días (0.5).'),
});

export const leaveHolidayEntryInputSchema = z.object({
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (YYYY-MM-DD).'),
  entry_type: leaveHolidayEntryTypeSchema,
  days: z.union([z.literal(0.5), z.literal(1)]).default(1),
  label: z
    .string()
    .trim()
    .max(120, 'La etiqueta no puede superar los 120 caracteres.')
    .optional(),
});

export interface AnnualHolidaySummary {
  year: number;
  annualAllowanceDays: number;
  vacationUsedDays: number;
  vacationRemainingDays: number;
  workedHolidayDays: number;
  compensatedHolidayDays: number;
  pendingHolidayCompensationDays: number;
}

export interface HolidayBalanceLoadResult {
  summary: AnnualHolidaySummary;
  entries: LeaveHolidayEntryRow[];
  schemaPending: boolean;
  error: string | null;
}

/**
 * Detecta errores de tabla/esquema aún no aplicado en Supabase (PGRST205 / 42P01).
 */
export function isMissingSchemaError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  const msg = (error.message ?? '').toLowerCase();
  return msg.includes('could not find the table') || msg.includes('does not exist');
}

function roundHalfDay(value: number): number {
  return Math.round(value * 2) / 2;
}

/**
 * Calcula el resumen anual de vacaciones y festivos para un año concreto,
 * soportando medios días (`0.5`) y filtrando estrictamente por `year`.
 */
export function computeAnnualHolidaySummary(params: {
  year: number;
  annualAllowanceDays: number;
  entries: Array<{ entry_date: string; entry_type: LeaveHolidayEntryType; days: number }>;
}): AnnualHolidaySummary {
  const yearPrefix = `${params.year}-`;
  let vacationUsedDays = 0;
  let workedHolidayDays = 0;
  let compensatedHolidayDays = 0;

  for (const entry of params.entries) {
    if (!entry.entry_date.startsWith(yearPrefix)) continue;
    const d = Number(entry.days);
    if (!Number.isFinite(d) || d <= 0) continue;

    if (entry.entry_type === 'vacation') {
      vacationUsedDays += d;
    } else if (entry.entry_type === 'worked_holiday') {
      workedHolidayDays += d;
    } else if (entry.entry_type === 'compensated_holiday') {
      compensatedHolidayDays += d;
    }
  }

  const annualAllowanceDays = roundHalfDay(Math.max(0, Number(params.annualAllowanceDays) || 0));
  const used = roundHalfDay(vacationUsedDays);
  const worked = roundHalfDay(workedHolidayDays);
  const compensated = roundHalfDay(compensatedHolidayDays);

  return {
    year: params.year,
    annualAllowanceDays,
    vacationUsedDays: used,
    vacationRemainingDays: roundHalfDay(annualAllowanceDays - used),
    workedHolidayDays: worked,
    compensatedHolidayDays: compensated,
    pendingHolidayCompensationDays: roundHalfDay(Math.max(0, worked - compensated)),
  };
}

/**
 * Carga el saldo anual de vacaciones y los registros de festivos del usuario.
 * Si la migración 021 aún no está aplicada, devuelve `schemaPending: true` sin lanzar error.
 */
export async function loadAnnualHolidayBalance(
  supabase: SupabaseClient<Database>,
  userId: string,
  year: number,
): Promise<HolidayBalanceLoadResult> {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const emptySummary = computeAnnualHolidaySummary({
    year,
    annualAllowanceDays: DEFAULT_ANNUAL_VACATION_DAYS,
    entries: [],
  });

  try {
    const [balanceResult, entriesResult] = await Promise.all([
      supabase
        .from('annual_leave_balances')
        .select('id, user_id, year, annual_allowance_days, created_at, updated_at')
        .eq('user_id', userId)
        .eq('year', year)
        .maybeSingle(),
      supabase
        .from('leave_and_holiday_entries')
        .select('id, user_id, entry_date, entry_type, days, label, created_at, updated_at')
        .eq('user_id', userId)
        .gte('entry_date', yearStart)
        .lte('entry_date', yearEnd)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (isMissingSchemaError(balanceResult.error) || isMissingSchemaError(entriesResult.error)) {
      return {
        summary: emptySummary,
        entries: [],
        schemaPending: true,
        error: null,
      };
    }

    if (balanceResult.error || entriesResult.error) {
      return {
        summary: emptySummary,
        entries: [],
        schemaPending: false,
        error: 'No se pudo cargar el saldo de vacaciones y festivos.',
      };
    }

    const allowance =
      balanceResult.data?.annual_allowance_days !== undefined
        ? Number(balanceResult.data.annual_allowance_days)
        : DEFAULT_ANNUAL_VACATION_DAYS;
    const entries = (entriesResult.data ?? []).map((row) => ({
      ...row,
      days: Number(row.days),
    }));

    return {
      summary: computeAnnualHolidaySummary({
        year,
        annualAllowanceDays: allowance,
        entries,
      }),
      entries,
      schemaPending: false,
      error: null,
    };
  } catch {
    return {
      summary: emptySummary,
      entries: [],
      schemaPending: false,
      error: 'Error de conexión al cargar el saldo de vacaciones y festivos.',
    };
  }
}
