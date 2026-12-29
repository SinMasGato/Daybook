import type { SupabaseClient } from '@supabase/supabase-js';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  evaluateRestCompliance,
  type DayShiftBlock,
  type MinRestHours,
  type RestViolationAlert,
} from '@/lib/services/scheduleService';
import { getLocalDateParts } from '@/lib/time';
import {
  createShiftSwapSchema,
  resolveShiftSwapApprovalSchema,
  respondShiftSwapSchema,
  type CreateShiftSwapInput,
  type ResolveShiftSwapApprovalInput,
  type RespondShiftSwapInput,
} from '@/lib/validation/shiftSwaps';
import type { Database, ShiftSwapStatus } from '@/types/database';

type DbClient = SupabaseClient<Database>;

export type ShiftSwapRequestRow = Database['public']['Tables']['shift_swap_requests']['Row'];

export const SHIFT_SWAP_SELECT =
  'id, organization_id, requester_user_id, requester_event_id, target_user_id, target_event_id, status, note, peer_responded_at, manager_reviewed_by, manager_reviewed_at, created_at, updated_at';

export type ShiftSwapListResult =
  | { ok: true; data: ShiftSwapRequestRow[]; schemaPending: boolean }
  | { ok: false; error: string };

export type ShiftSwapActionResult =
  | { ok: true; data: ShiftSwapRequestRow }
  | { ok: false; error: string };

export interface SwapTargetEmployeeCandidate {
  id: string;
  full_name: string;
  user_id: string | null;
  department_id?: string | null;
  color?: string | null;
  legacy_calendar_id?: string | null;
  is_active: boolean;
}

/**
 * Lista las solicitudes de cambio de turno de una organización.
 * Si la migración 027 aún no está aplicada, degrada con schemaPending=true.
 */
export async function listOrgShiftSwaps(
  supabase: DbClient,
  organizationId: string,
): Promise<ShiftSwapListResult> {
  const { data, error } = await supabase
    .from('shift_swap_requests')
    .select(SHIFT_SWAP_SELECT)
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, data: [], schemaPending: true };
    }
    return { ok: false, error: error.message };
  }

  return { ok: true, data: (data ?? []) as ShiftSwapRequestRow[], schemaPending: false };
}

/**
 * Crea una nueva solicitud de intercambio o cesión de turno en estado pending_peer.
 */
export async function createShiftSwapRequest(
  supabase: DbClient,
  input: CreateShiftSwapInput & { requester_user_id: string },
): Promise<ShiftSwapActionResult> {
  const parsed = createShiftSwapSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Datos de solicitud inválidos.' };
  }

  if (parsed.data.target_user_id === input.requester_user_id) {
    return { ok: false, error: 'No puedes solicitar un cambio de turno contigo mismo.' };
  }

  // Comprobar si ya existe una solicitud activa sobre el turno del solicitante
  const { data: existing, error: existingError } = await supabase
    .from('shift_swap_requests')
    .select('id')
    .eq('organization_id', parsed.data.organization_id)
    .eq('requester_event_id', parsed.data.requester_event_id)
    .in('status', ['pending_peer', 'pending_approval'])
    .limit(1);

  if (existingError) {
    if (isMissingSchemaError(existingError)) {
      return {
        ok: false,
        error: 'El intercambio de turnos requiere aplicar la migración 027_shift_swaps.sql.',
      };
    }
    return { ok: false, error: existingError.message };
  }

  if (existing && existing.length > 0) {
    return { ok: false, error: 'Este turno ya tiene una solicitud de cambio activa.' };
  }

  const { data, error } = await supabase
    .from('shift_swap_requests')
    .insert({
      organization_id: parsed.data.organization_id,
      requester_user_id: input.requester_user_id,
      requester_event_id: parsed.data.requester_event_id,
      target_user_id: parsed.data.target_user_id,
      target_event_id: parsed.data.target_event_id ?? null,
      status: 'pending_peer',
      note: parsed.data.note ?? null,
    })
    .select(SHIFT_SWAP_SELECT)
    .single();

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        error: 'El intercambio de turnos requiere aplicar la migración 027_shift_swaps.sql.',
      };
    }
    return { ok: false, error: error?.message ?? 'No se pudo crear la solicitud.' };
  }

  return { ok: true, data: data as ShiftSwapRequestRow };
}

/**
 * Cancela una solicitud propia pendiente.
 */
export async function cancelShiftSwapRequest(
  supabase: DbClient,
  params: { swapId: string; userId: string },
): Promise<ShiftSwapActionResult> {
  const { data, error } = await supabase
    .from('shift_swap_requests')
    .update({ status: 'cancelled' })
    .eq('id', params.swapId)
    .eq('requester_user_id', params.userId)
    .select(SHIFT_SWAP_SELECT)
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'No se pudo cancelar la solicitud.' };
  }

  return { ok: true, data: data as ShiftSwapRequestRow };
}

/**
 * Responde a una solicitud recibida (aceptar o rechazar) mediante RPC atómica.
 */
export async function respondShiftSwapRequest(
  supabase: DbClient,
  params: { swapId: string; accept: boolean },
): Promise<ShiftSwapActionResult> {
  const parsed = respondShiftSwapSchema.safeParse({
    swap_id: params.swapId,
    accept: params.accept,
  } satisfies RespondShiftSwapInput);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Parámetros inválidos.' };
  }

  const { data, error } = await supabase.rpc('respond_shift_swap', {
    p_swap_id: parsed.data.swap_id,
    p_accept: parsed.data.accept,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'No se pudo responder la solicitud.' };
  }

  return { ok: true, data: data as ShiftSwapRequestRow };
}

/**
 * Resuelve la aprobación de dirección en organizaciones en modo company.
 */
export async function resolveShiftSwapApprovalRequest(
  supabase: DbClient,
  params: { swapId: string; approve: boolean },
): Promise<ShiftSwapActionResult> {
  const parsed = resolveShiftSwapApprovalSchema.safeParse({
    swap_id: params.swapId,
    approve: params.approve,
  } satisfies ResolveShiftSwapApprovalInput);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Parámetros inválidos.' };
  }

  const { data, error } = await supabase.rpc('resolve_shift_swap_approval', {
    p_swap_id: parsed.data.swap_id,
    p_approve: parsed.data.approve,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'No se pudo resolver la aprobación.' };
  }

  return { ok: true, data: data as ShiftSwapRequestRow };
}

/**
 * Filtra las compañeras elegibles para recibir una solicitud de intercambio.
 */
export function resolveSwapTargetCandidates<T extends SwapTargetEmployeeCandidate>(params: {
  employees: T[];
  currentUserId: string | null | undefined;
}): Array<T & { user_id: string }> {
  if (!params.currentUserId) return [];
  return params.employees.filter(
    (emp): emp is T & { user_id: string } =>
      emp.is_active && typeof emp.user_id === 'string' && emp.user_id.length > 0 && emp.user_id !== params.currentUserId,
  );
}

/**
 * Indica si un evento tiene ya una solicitud de intercambio/cesión activa.
 */
export function hasActiveSwapForEvent(params: {
  swaps: ShiftSwapRequestRow[];
  eventId: string;
}): boolean {
  return params.swaps.some(
    (swap) =>
      (swap.status === 'pending_peer' || swap.status === 'pending_approval') &&
      (swap.requester_event_id === params.eventId || swap.target_event_id === params.eventId),
  );
}

/**
 * Devuelve la etiqueta legible en español del estado de una solicitud de cambio.
 */
export function getShiftSwapStatusLabel(status: ShiftSwapStatus): string {
  switch (status) {
    case 'pending_peer':
      return 'Pendiente de compañera';
    case 'pending_approval':
      return 'Pendiente de aprobación';
    case 'approved':
      return 'Aprobado';
    case 'rejected':
      return 'Rechazado';
    case 'cancelled':
      return 'Cancelado';
  }
}

export interface SwapRestImpactResult {
  hasInsufficientData: boolean;
  alerts: RestViolationAlert[];
  summary: string | null;
}

export interface SwapRestImpactEventCandidate {
  id: string;
  start_time: string;
  end_time: string;
  employee_id?: string | null;
}

/**
 * Evalúa si aceptar un intercambio/cesión de turno provocaría un incumplimiento
 * del descanso mínimo legal para el empleado receptor.
 * Si falta información en memoria, degrada de forma segura sin bloquear.
 */
export function evaluateSwapAcceptRestImpact(params: {
  swap: Pick<ShiftSwapRequestRow, 'requester_event_id' | 'target_event_id'>;
  receiverEmployeeId: string | null | undefined;
  events: SwapRestImpactEventCandidate[];
  timezone?: string;
  minRestHours?: MinRestHours;
}): SwapRestImpactResult {
  const { swap, receiverEmployeeId, events, timezone = 'Europe/Madrid', minRestHours = 12 } = params;

  if (!receiverEmployeeId) {
    return { hasInsufficientData: true, alerts: [], summary: null };
  }

  const requesterEvent = events.find((ev) => ev.id === swap.requester_event_id);
  if (!requesterEvent) {
    return { hasInsufficientData: true, alerts: [], summary: null };
  }

  const targetEvent = swap.target_event_id
    ? events.find((ev) => ev.id === swap.target_event_id)
    : null;
  if (swap.target_event_id && !targetEvent) {
    return { hasInsufficientData: true, alerts: [], summary: null };
  }

  const receiverEvents = events.filter(
    (ev) => ev.employee_id === receiverEmployeeId && ev.id !== swap.target_event_id,
  );
  const simulatedEvents: SwapRestImpactEventCandidate[] = [
    ...receiverEvents.filter((ev) => ev.id !== requesterEvent.id),
    { ...requesterEvent, employee_id: receiverEmployeeId },
  ];

  const blocksByDate = new Map<string, DayShiftBlock>();
  for (const ev of simulatedEvents) {
    const startMs = Date.parse(ev.start_time);
    const endMs = Date.parse(ev.end_time);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const date = getLocalDateParts(new Date(startMs), timezone).dateStr;
    const existing = blocksByDate.get(date);
    if (!existing) {
      blocksByDate.set(date, {
        employeeId: receiverEmployeeId,
        localDate: date,
        segments: [],
        workdayStartMs: startMs,
        workdayEndMs: endMs,
        totalMinutes: Math.round((endMs - startMs) / 60_000),
        nightMinutes: 0,
        isSplit: false,
        isNight: false,
        matrixCode: 'T',
        displayLabel: '',
      });
    } else {
      const nextStart = Math.min(existing.workdayStartMs, startMs);
      const nextEnd = Math.max(existing.workdayEndMs, endMs);
      blocksByDate.set(date, {
        ...existing,
        workdayStartMs: nextStart,
        workdayEndMs: nextEnd,
        totalMinutes: existing.totalMinutes + Math.round((endMs - startMs) / 60_000),
        isSplit: true,
      });
    }
  }

  const requesterDate = getLocalDateParts(new Date(Date.parse(requesterEvent.start_time)), timezone).dateStr;
  const allAlerts = evaluateRestCompliance(Array.from(blocksByDate.values()), minRestHours * 60);
  const alerts = allAlerts.filter(
    (alert) => alert.previousDate === requesterDate || alert.nextDate === requesterDate,
  );

  if (alerts.length === 0) {
    return { hasInsufficientData: false, alerts: [], summary: null };
  }

  const first = alerts[0];
  const restHours = (first.restMinutes / 60).toFixed(1).replace(/\.0$/, '');
  const summary = `Si aceptas este turno, tu descanso entre ${first.previousDate} y ${first.nextDate} sería de ${restHours}h (por debajo del mínimo de ${minRestHours}h).`;

  return { hasInsufficientData: false, alerts, summary };
}
