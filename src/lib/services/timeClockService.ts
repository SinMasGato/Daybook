import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { Result } from '@/lib/types/result';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  adjustTimeClockSchema,
  breakActionSchema,
  clockInSchema,
  clockOutSchema,
  voidOvertimeSchema,
  type AdjustTimeClockInput,
  type BreakActionInput,
  type ClockInInput,
  type ClockOutInput,
  type VoidOvertimeInput,
} from '@/lib/validation/timeClock';

export type TimeClockEntryRow = Database['public']['Tables']['time_clock_entries']['Row'];
type OvertimeEntryRow = Database['public']['Tables']['overtime_entries']['Row'];

const TIME_CLOCK_FULL_SELECT =
  'id, organization_id, user_id, employee_id, shift_id, clock_in, clock_out, planned_start, planned_end, worked_minutes, overtime_generated_minutes, generated_overtime_id, status, notes, external_provider, external_id, external_synced_at, voided_at, break_started_at, break_minutes_accumulated, adjusted_at, adjusted_by, adjustment_reason, created_at';
const TIME_CLOCK_PRE_031_SELECT =
  'id, organization_id, user_id, employee_id, shift_id, clock_in, clock_out, planned_start, planned_end, worked_minutes, overtime_generated_minutes, generated_overtime_id, status, notes, external_provider, external_id, external_synced_at, voided_at, created_at';

/**
 * Calcula los minutos netos trabajados descontando las pausas acumuladas.
 */
export function computeNetWorkedMinutes(params: {
  clockInIso: string;
  clockOutIso: string;
  breakMinutes?: number | null;
}): number {
  const clockInMs = new Date(params.clockInIso).getTime();
  const clockOutMs = new Date(params.clockOutIso).getTime();
  if (!Number.isFinite(clockInMs) || !Number.isFinite(clockOutMs) || clockOutMs <= clockInMs) {
    return 0;
  }
  const grossMinutes = Math.floor((clockOutMs - clockInMs) / 60000);
  const safeBreak = Math.max(0, Math.min(480, Math.trunc(params.breakMinutes ?? 0)));
  return Math.max(0, grossMinutes - safeBreak);
}

/**
 * Calcula los minutos extra generados al comparar el fin planificado vs. la salida real
 * aplicando el margen de cortesía. Si no hay fin planificado o no supera el margen, devuelve 0.
 */
export function computePlannedVsActualOvertime(params: {
  plannedEndIso: string | null | undefined;
  clockOutIso: string;
  graceMinutes: number;
}): number {
  if (!params.plannedEndIso) return 0;
  const plannedEndMs = new Date(params.plannedEndIso).getTime();
  const clockOutMs = new Date(params.clockOutIso).getTime();
  if (!Number.isFinite(plannedEndMs) || !Number.isFinite(clockOutMs)) return 0;

  const diffMinutes = Math.floor((clockOutMs - plannedEndMs) / 60000);
  const safeGrace = Math.max(0, Math.trunc(params.graceMinutes));
  if (diffMinutes > safeGrace && diffMinutes >= 1) {
    return Math.min(960, diffMinutes);
  }
  return 0;
}

export async function getActiveClockEntry(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<Result<TimeClockEntryRow | null>> {
  let { data, error } = await supabase
    .from('time_clock_entries')
    .select(TIME_CLOCK_FULL_SELECT)
    .eq('user_id', userId)
    .is('clock_out', null)
    .order('clock_in', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('time_clock_entries')
      .select(TIME_CLOCK_PRE_031_SELECT)
      .eq('user_id', userId)
      .is('clock_out', null)
      .order('clock_in', { ascending: false })
      .limit(1)
      .maybeSingle();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'El módulo de fichaje requiere aplicar la migración 011.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error.message ?? 'No se pudo comprobar el fichaje activo.',
      code: error.code ?? 'QUERY_ERROR',
    };
  }

  return { ok: true, data: data ?? null };
}

export async function listTimeClockEntries(
  supabase: SupabaseClient<Database>,
  params?: {
    userId?: string;
    organizationId?: string | null;
    sinceIso?: string;
    limit?: number;
  },
): Promise<Result<TimeClockEntryRow[]>> {
  let query = supabase
    .from('time_clock_entries')
    .select(TIME_CLOCK_FULL_SELECT)
    .order('clock_in', { ascending: false })
    .limit(params?.limit ?? 20);

  if (params?.userId) {
    query = query.eq('user_id', params.userId);
  }
  if (params?.organizationId !== undefined && params.organizationId !== null) {
    query = query.eq('organization_id', params.organizationId);
  }
  if (params?.sinceIso) {
    query = query.gte('clock_in', params.sinceIso);
  }

  let { data, error } = await query;

  if (error && isMissingSchemaError(error)) {
    let fallbackQuery = supabase
      .from('time_clock_entries')
      .select(TIME_CLOCK_PRE_031_SELECT)
      .order('clock_in', { ascending: false })
      .limit(params?.limit ?? 20);
    if (params?.userId) {
      fallbackQuery = fallbackQuery.eq('user_id', params.userId);
    }
    if (params?.organizationId !== undefined && params.organizationId !== null) {
      fallbackQuery = fallbackQuery.eq('organization_id', params.organizationId);
    }
    if (params?.sinceIso) {
      fallbackQuery = fallbackQuery.gte('clock_in', params.sinceIso);
    }
    const fallback = await fallbackQuery;
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'El módulo de fichaje requiere aplicar la migración 011.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error.message ?? 'No se pudo cargar el historial de fichajes.',
      code: error.code ?? 'QUERY_ERROR',
    };
  }

  return { ok: true, data: data ?? [] };
}

export async function clockInShift(
  supabase: SupabaseClient<Database>,
  input: ClockInInput,
): Promise<Result<TimeClockEntryRow>> {
  const parsed = clockInSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revisa los datos del fichaje.',
      code: 'VALIDATION_ERROR',
    };
  }

  const rpcParams: Database['public']['Functions']['clock_in_shift']['Args'] = {
    p_organization_id: parsed.data.organizationId ?? null,
    p_shift_id: parsed.data.shiftId ?? null,
    p_notes: parsed.data.notes ?? null,
  };
  if (parsed.data.recordedAt) {
    rpcParams.p_recorded_at = parsed.data.recordedAt;
  }

  const { data, error } = await supabase.rpc('clock_in_shift', rpcParams);

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'El módulo de fichaje requiere aplicar la migración 011.',
        code: 'MISSING_SCHEMA',
      };
    }
    if (error?.code === '23505') {
      return {
        ok: false,
        error: 'Ya tienes un fichaje abierto actualmente.',
        code: 'ALREADY_CLOCKED_IN',
      };
    }
    return {
      ok: false,
      error: error?.message ?? 'No se pudo registrar la entrada.',
      code: error?.code ?? 'RPC_ERROR',
    };
  }

  return { ok: true, data };
}

export async function clockOutShift(
  supabase: SupabaseClient<Database>,
  input?: ClockOutInput,
): Promise<Result<TimeClockEntryRow>> {
  const parsed = clockOutSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revisa los datos del fichaje de salida.',
      code: 'VALIDATION_ERROR',
    };
  }

  const rpcParams: Database['public']['Functions']['clock_out_shift']['Args'] = {
    p_entry_id: parsed.data.entryId ?? null,
    p_notes: parsed.data.notes ?? null,
  };
  if (parsed.data.recordedAt) {
    rpcParams.p_recorded_at = parsed.data.recordedAt;
  }

  const { data, error } = await supabase.rpc('clock_out_shift', rpcParams);

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'El módulo de fichaje requiere aplicar la migración 011.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error?.message ?? 'No se pudo registrar la salida.',
      code: error?.code ?? 'RPC_ERROR',
    };
  }

  return { ok: true, data };
}

export async function voidOvertimeEntry(
  supabase: SupabaseClient<Database>,
  input: VoidOvertimeInput,
): Promise<Result<OvertimeEntryRow>> {
  const parsed = voidOvertimeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Indica un motivo de anulación válido.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase.rpc('void_overtime_entry', {
    p_entry_id: parsed.data.entryId,
    p_reason: parsed.data.reason,
  });

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'La anulación auditable requiere aplicar la migración 011.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error?.message ?? 'No se pudo anular el registro.',
      code: error?.code ?? 'RPC_ERROR',
    };
  }

  return { ok: true, data };
}


/**
 * Inicia una pausa en el fichaje abierto actual.
 */
export async function startTimeClockBreak(
  supabase: SupabaseClient<Database>,
  input?: BreakActionInput,
): Promise<Result<TimeClockEntryRow>> {
  const parsed = breakActionSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Datos de pausa no válidos.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase.rpc('start_time_clock_break', {
    p_entry_id: parsed.data.entryId ?? null,
  });

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'Las pausas de fichaje requieren aplicar la migración 031.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error?.message ?? 'No se pudo iniciar la pausa.',
      code: error?.code ?? 'RPC_ERROR',
    };
  }

  return { ok: true, data };
}

/**
 * Finaliza la pausa en curso y acumula sus minutos en el fichaje abierto.
 */
export async function endTimeClockBreak(
  supabase: SupabaseClient<Database>,
  input?: BreakActionInput,
): Promise<Result<TimeClockEntryRow>> {
  const parsed = breakActionSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Datos de pausa no válidos.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase.rpc('end_time_clock_break', {
    p_entry_id: parsed.data.entryId ?? null,
  });

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'Las pausas de fichaje requieren aplicar la migración 031.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error?.message ?? 'No se pudo reanudar el turno.',
      code: error?.code ?? 'RPC_ERROR',
    };
  }

  return { ok: true, data };
}

/**
 * Ajusta manualmente la salida de un fichaje olvidado que quedó abierto.
 */
export async function adjustForgottenTimeClockEntry(
  supabase: SupabaseClient<Database>,
  input: AdjustTimeClockInput,
): Promise<Result<TimeClockEntryRow>> {
  const parsed = adjustTimeClockSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Revisa los datos del ajuste.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase.rpc('adjust_forgotten_time_clock_entry', {
    p_entry_id: parsed.data.entryId,
    p_clock_out: parsed.data.clockOutIso,
    p_reason: parsed.data.reason,
    p_break_minutes: parsed.data.breakMinutes ?? null,
  });

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'El ajuste de fichajes olvidados requiere aplicar la migración 031.',
        code: 'MISSING_SCHEMA',
      };
    }
    return {
      ok: false,
      error: error?.message ?? 'No se pudo ajustar el fichaje.',
      code: error?.code ?? 'RPC_ERROR',
    };
  }

  return { ok: true, data };
}
