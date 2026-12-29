import { describe, expect, it, vi } from 'vitest';
import {
  cancelShiftSwapRequest,
  createShiftSwapRequest,
  getShiftSwapStatusLabel,
  hasActiveSwapForEvent,
  listOrgShiftSwaps,
  resolveShiftSwapApprovalRequest,
  resolveSwapTargetCandidates,
  respondShiftSwapRequest,
  evaluateSwapAcceptRestImpact,
  type ShiftSwapRequestRow,
} from '@/lib/services/shiftSwapService';
import {
  createShiftSwapSchema,
  resolveShiftSwapApprovalSchema,
  respondShiftSwapSchema,
} from '@/lib/validation/shiftSwaps';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_A = '22222222-2222-4222-8222-222222222222';
const USER_B = '33333333-3333-4333-8333-333333333333';
const EVENT_A = '44444444-4444-4444-8444-444444444444';
const EVENT_B = '55555555-5555-4555-8555-555555555555';
const SWAP_ID = '66666666-6666-4666-8666-666666666666';

function makeSwap(overrides: Partial<ShiftSwapRequestRow> = {}): ShiftSwapRequestRow {
  return {
    id: SWAP_ID,
    organization_id: ORG_ID,
    requester_user_id: USER_A,
    requester_event_id: EVENT_A,
    target_user_id: USER_B,
    target_event_id: EVENT_B,
    status: 'pending_peer',
    note: '¿Podemos cambiar el martes?',
    peer_responded_at: null,
    manager_reviewed_by: null,
    manager_reviewed_at: null,
    created_at: '2026-12-29T08:00:00.000Z',
    updated_at: '2026-12-29T08:00:00.000Z',
    ...overrides,
  };
}

describe('validación Zod de shiftSwaps', () => {
  it('acepta una solicitud válida con target_event_id opcional y recorta la nota', () => {
    const parsed = createShiftSwapSchema.safeParse({
      organization_id: ORG_ID,
      requester_event_id: EVENT_A,
      target_user_id: USER_B,
      note: '  Cambio por cita médica  ',
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.target_event_id).toBeNull();
      expect(parsed.data.note).toBe('Cambio por cita médica');
    }
  });

  it('rechaza notas de más de 300 caracteres y UUIDs inválidos', () => {
    const parsed = createShiftSwapSchema.safeParse({
      organization_id: 'no-uuid',
      requester_event_id: EVENT_A,
      target_user_id: USER_B,
      note: 'x'.repeat(301),
    });
    expect(parsed.success).toBe(false);
  });

  it('valida respondShiftSwapSchema y resolveShiftSwapApprovalSchema', () => {
    expect(respondShiftSwapSchema.safeParse({ swap_id: SWAP_ID, accept: true }).success).toBe(true);
    expect(resolveShiftSwapApprovalSchema.safeParse({ swap_id: SWAP_ID, approve: false }).success).toBe(true);
    expect(respondShiftSwapSchema.safeParse({ swap_id: 'bad', accept: true }).success).toBe(false);
  });
});

describe('helpers puros de shiftSwapService', () => {
  it('resolveSwapTargetCandidates filtra activos con user_id distinto al actual', () => {
    const candidates = resolveSwapTargetCandidates({
      currentUserId: USER_A,
      employees: [
        { id: 'e1', full_name: 'Yo', user_id: USER_A, is_active: true },
        { id: 'e2', full_name: 'Ana', user_id: USER_B, is_active: true },
        { id: 'e3', full_name: 'Inactiva', user_id: '77777777-7777-4777-8777-777777777777', is_active: false },
        { id: 'e4', full_name: 'Sin cuenta', user_id: null, is_active: true },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0].full_name).toBe('Ana');
  });

  it('hasActiveSwapForEvent detecta solicitudes pending_peer o pending_approval', () => {
    const swaps = [
      makeSwap({ status: 'rejected', requester_event_id: EVENT_A }),
      makeSwap({ status: 'pending_approval', requester_event_id: EVENT_B, target_event_id: EVENT_A }),
    ];

    expect(hasActiveSwapForEvent({ swaps, eventId: EVENT_A })).toBe(true);
    expect(hasActiveSwapForEvent({ swaps, eventId: '99999999-9999-4999-8999-999999999999' })).toBe(false);
  });

  it('getShiftSwapStatusLabel devuelve etiquetas en español', () => {
    expect(getShiftSwapStatusLabel('pending_peer')).toBe('Pendiente de compañera');
    expect(getShiftSwapStatusLabel('pending_approval')).toBe('Pendiente de aprobación');
    expect(getShiftSwapStatusLabel('approved')).toBe('Aprobado');
    expect(getShiftSwapStatusLabel('rejected')).toBe('Rechazado');
    expect(getShiftSwapStatusLabel('cancelled')).toBe('Cancelado');
  });
});

describe('operaciones de shiftSwapService con Supabase simulado', () => {
  it('listOrgShiftSwaps degrada con schemaPending=true si falta la tabla 027', async () => {
    const limit = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '42P01', message: 'relation "public.shift_swap_requests" does not exist' },
    });
    const order = vi.fn().mockReturnValue({ limit });
    const eq = vi.fn().mockReturnValue({ order });
    const select = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ select });

    const res = await listOrgShiftSwaps({ from } as never, ORG_ID);
    expect(res).toEqual({ ok: true, data: [], schemaPending: true });
  });

  it('createShiftSwapRequest rechaza auto-intercambio y duplicados activos', async () => {
    const selfRes = await createShiftSwapRequest({} as never, {
      organization_id: ORG_ID,
      requester_user_id: USER_A,
      requester_event_id: EVENT_A,
      target_user_id: USER_A,
    });
    expect(selfRes.ok).toBe(false);

    const limit = vi.fn().mockResolvedValue({ data: [{ id: SWAP_ID }], error: null });
    const inFn = vi.fn().mockReturnValue({ limit });
    const eq2 = vi.fn().mockReturnValue({ in: inFn });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    const select = vi.fn().mockReturnValue({ eq: eq1 });
    const from = vi.fn().mockReturnValue({ select });

    const dupRes = await createShiftSwapRequest({ from } as never, {
      organization_id: ORG_ID,
      requester_user_id: USER_A,
      requester_event_id: EVENT_A,
      target_user_id: USER_B,
    });
    expect(dupRes).toEqual({
      ok: false,
      error: 'Este turno ya tiene una solicitud de cambio activa.',
    });
  });

  it('respondShiftSwapRequest y resolveShiftSwapApprovalRequest invocan las RPCs esperadas', async () => {
    const pendingApproval = makeSwap({ status: 'pending_approval' });
    const approved = makeSwap({ status: 'approved' });
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: pendingApproval, error: null })
      .mockResolvedValueOnce({ data: approved, error: null });

    const r1 = await respondShiftSwapRequest({ rpc } as never, { swapId: SWAP_ID, accept: true });
    expect(rpc).toHaveBeenNthCalledWith(1, 'respond_shift_swap', {
      p_swap_id: SWAP_ID,
      p_accept: true,
    });
    expect(r1).toEqual({ ok: true, data: pendingApproval });

    const r2 = await resolveShiftSwapApprovalRequest({ rpc } as never, {
      swapId: SWAP_ID,
      approve: true,
    });
    expect(rpc).toHaveBeenNthCalledWith(2, 'resolve_shift_swap_approval', {
      p_swap_id: SWAP_ID,
      p_approve: true,
    });
    expect(r2).toEqual({ ok: true, data: approved });
  });

  it('cancelShiftSwapRequest actualiza status a cancelled para el solicitante', async () => {
    const cancelled = makeSwap({ status: 'cancelled' });
    const single = vi.fn().mockResolvedValue({ data: cancelled, error: null });
    const select = vi.fn().mockReturnValue({ single });
    const eq2 = vi.fn().mockReturnValue({ select });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    const update = vi.fn().mockReturnValue({ eq: eq1 });
    const from = vi.fn().mockReturnValue({ update });

    const res = await cancelShiftSwapRequest({ from } as never, { swapId: SWAP_ID, userId: USER_A });
    expect(update).toHaveBeenCalledWith({ status: 'cancelled' });
    expect(res).toEqual({ ok: true, data: cancelled });
  });

  it('evaluateSwapAcceptRestImpact detecta incumplimiento < 12h al recibir turno de mañana tras noche previa', () => {
    const impact = evaluateSwapAcceptRestImpact({
      swap: {
        requester_event_id: EVENT_A,
        target_event_id: null,
      },
      receiverEmployeeId: 'emp-b',
      timezone: 'Europe/Madrid',
      minRestHours: 12,
      events: [
        {
          id: 'ev-prev-night',
          employee_id: 'emp-b',
          start_time: '2026-12-10T15:00:00.000Z',
          end_time: '2026-12-10T23:00:00.000Z', // 00:00 CET del 11
        },
        {
          id: EVENT_A,
          employee_id: 'emp-a',
          start_time: '2026-12-11T07:00:00.000Z', // 08:00 CET -> 8h de descanso (< 12h)
          end_time: '2026-12-11T15:00:00.000Z',
        },
      ],
    });

    expect(impact.hasInsufficientData).toBe(false);
    expect(impact.alerts.length).toBeGreaterThan(0);
    expect(impact.alerts[0]?.severity).toBe('critical');
    expect(impact.summary).toContain('8h');
  });

  it('evaluateSwapAcceptRestImpact degrada de forma segura cuando falta receiverEmployeeId o evento en ventana', () => {
    const noEmployee = evaluateSwapAcceptRestImpact({
      swap: { requester_event_id: EVENT_A, target_event_id: null },
      receiverEmployeeId: null,
      events: [],
    });
    expect(noEmployee).toEqual({ hasInsufficientData: true, alerts: [], summary: null });

    const missingEvent = evaluateSwapAcceptRestImpact({
      swap: { requester_event_id: EVENT_A, target_event_id: null },
      receiverEmployeeId: 'emp-b',
      events: [],
    });
    expect(missingEvent).toEqual({ hasInsufficientData: true, alerts: [], summary: null });
  });
});
