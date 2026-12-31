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
  'sick_leave',
  'justified_absence',
]);

export function isAbsenceEntryType(entryType: string): entryType is 'sick_leave' | 'justified_absence' {
  return entryType === 'sick_leave' || entryType === 'justified_absence';
}

/**
 * Expande un rango inclusivo de fechas `YYYY-MM-DD` en UTC seguro hasta `maxDays`.
 */
export function expandDateRangeIso(
  startDate: string,
  endDate: string,
  maxDays = 60,
): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return [];
  }
  if (endDate < startDate) return [];

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  const diffDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
  if (diffDays <= 0 || diffDays > maxDays) return [];

  const dates: string[] = [];
  for (let i = 0; i < diffDays; i += 1) {
    const dt = new Date(startMs + i * 86_400_000);
    dates.push(dt.toISOString().slice(0, 10));
  }
  return dates;
}

export const absenceRangeInputSchema = z
  .object({
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de inicio inválida (YYYY-MM-DD).'),
    end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de fin inválida (YYYY-MM-DD).'),
    entry_type: z.enum(['sick_leave', 'justified_absence']),
    days_per_entry: z.union([z.literal(0.5), z.literal(1)]).default(1),
    absence_hours: z
      .number()
      .min(0.25, 'Mínimo 0,25 horas.')
      .max(24, 'Máximo 24 horas.')
      .nullable()
      .optional(),
    label: z
      .string()
      .trim()
      .max(120, 'La nota no puede superar los 120 caracteres.')
      .optional(),
  })
  .refine((data) => data.end_date >= data.start_date, {
    message: 'La fecha de fin debe ser igual o posterior a la de inicio.',
    path: ['end_date'],
  })
  .refine((data) => expandDateRangeIso(data.start_date, data.end_date, 60).length > 0, {
    message: 'El rango no puede superar los 60 días.',
    path: ['end_date'],
  });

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
  sickLeaveDays: number;
  justifiedAbsenceDays: number;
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
  let sickLeaveDays = 0;
  let justifiedAbsenceDays = 0;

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
    } else if (entry.entry_type === 'sick_leave') {
      sickLeaveDays += d;
    } else if (entry.entry_type === 'justified_absence') {
      justifiedAbsenceDays += d;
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
    sickLeaveDays: roundHalfDay(sickLeaveDays),
    justifiedAbsenceDays: roundHalfDay(justifiedAbsenceDays),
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
        .select(
          'id, user_id, entry_date, entry_type, days, label, absence_hours, range_group_id, created_at, updated_at',
        )
        .eq('user_id', userId)
        .gte('entry_date', yearStart)
        .lte('entry_date', yearEnd)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    let resolvedEntriesResult = entriesResult;
    if (isMissingSchemaError(entriesResult.error)) {
      const legacyResult = await supabase
        .from('leave_and_holiday_entries')
        .select('id, user_id, entry_date, entry_type, days, label, created_at, updated_at')
        .eq('user_id', userId)
        .gte('entry_date', yearStart)
        .lte('entry_date', yearEnd)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false });

      if (!legacyResult.error) {
        resolvedEntriesResult = {
          ...legacyResult,
          data: (legacyResult.data ?? []).map((row) => ({
            ...row,
            absence_hours: null,
            range_group_id: null,
          })),
        };
      }
    }

    if (isMissingSchemaError(balanceResult.error) || isMissingSchemaError(resolvedEntriesResult.error)) {
      return {
        summary: emptySummary,
        entries: [],
        schemaPending: true,
        error: null,
      };
    }

    if (balanceResult.error || resolvedEntriesResult.error) {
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
    const entries = (resolvedEntriesResult.data ?? []).map((row) => ({
      ...row,
      days: Number(row.days),
      absence_hours: row.absence_hours != null ? Number(row.absence_hours) : null,
      range_group_id: row.range_group_id ?? null,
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

/**
 * Carga las bajas laborales y ausencias justificadas del usuario en un rango `[startDate, endDate]`.
 * Tolera entornos sin la migración 032 devolviendo `[]`.
 */
export async function loadUserAbsenceEntriesInRange(
  supabase: SupabaseClient<Database>,
  userId: string,
  startDate: string,
  endDate: string,
): Promise<LeaveHolidayEntryRow[]> {
  try {
    const { data, error } = await supabase
      .from('leave_and_holiday_entries')
      .select(
        'id, user_id, entry_date, entry_type, days, label, absence_hours, range_group_id, created_at, updated_at',
      )
      .eq('user_id', userId)
      .in('entry_type', ['sick_leave', 'justified_absence'])
      .gte('entry_date', startDate)
      .lte('entry_date', endDate)
      .order('entry_date', { ascending: false });

    if (error) {
      if (isMissingSchemaError(error)) return [];
      return [];
    }

    return (data ?? []).map((row) => ({
      ...row,
      days: Number(row.days),
      absence_hours: row.absence_hours != null ? Number(row.absence_hours) : null,
      range_group_id: row.range_group_id ?? null,
    }));
  } catch {
    return [];
  }
}
