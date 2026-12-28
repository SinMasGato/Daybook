import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { Result } from '@/lib/types/result';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  clockInSchema,
  clockOutSchema,
  voidOvertimeSchema,
  type ClockInInput,
  type ClockOutInput,
  type VoidOvertimeInput,
} from '@/lib/validation/timeClock';

export type TimeClockEntryRow = Database['public']['Tables']['time_clock_entries']['Row'];
type OvertimeEntryRow = Database['public']['Tables']['overtime_entries']['Row'];

const TIME_CLOCK_FULL_SELECT =
  'id, organization_id, user_id, employee_id, shift_id, clock_in, clock_out, planned_start, planned_end, worked_minutes, overtime_generated_minutes, generated_overtime_id, status, notes, external_provider, external_id, external_synced_at, voided_at, created_at';
const TIME_CLOCK_BASE_SELECT =
  'id, organization_id, user_id, employee_id, shift_id, clock_in, clock_out, planned_start, planned_end, worked_minutes, overtime_generated_minutes, generated_overtime_id, status, notes, created_at';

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
      .select(TIME_CLOCK_BASE_SELECT)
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
      .select(TIME_CLOCK_BASE_SELECT)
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

  const { data, error } = await supabase.rpc('clock_in_shift', {
    p_organization_id: parsed.data.organizationId ?? null,
    p_shift_id: parsed.data.shiftId ?? null,
    p_notes: parsed.data.notes ?? null,
  });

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

  const { data, error } = await supabase.rpc('clock_out_shift', {
    p_entry_id: parsed.data.entryId ?? null,
    p_notes: parsed.data.notes ?? null,
  });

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
