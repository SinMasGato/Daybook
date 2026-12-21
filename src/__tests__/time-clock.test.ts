import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  clockInShift,
  clockOutShift,
  computePlannedVsActualOvertime,
  voidOvertimeEntry,
} from '../lib/services/timeClockService';

describe('computePlannedVsActualOvertime', () => {
  it('devuelve 0 si no hay hora de fin planificada', () => {
    expect(
      computePlannedVsActualOvertime({
        plannedEndIso: null,
        clockOutIso: '2026-12-21T23:30:00Z',
        graceMinutes: 10,
      }),
    ).toBe(0);
  });

  it('devuelve 0 dentro del margen de cortesía y exactamente en el borde (10m)', () => {
    expect(
      computePlannedVsActualOvertime({
        plannedEndIso: '2026-12-21T22:00:00Z',
        clockOutIso: '2026-12-21T22:08:00Z',
        graceMinutes: 10,
      }),
    ).toBe(0);

    expect(
      computePlannedVsActualOvertime({
        plannedEndIso: '2026-12-21T22:00:00Z',
        clockOutIso: '2026-12-21T22:10:00Z',
        graceMinutes: 10,
      }),
    ).toBe(0);
  });

  it('genera minutos reales cuando se supera el margen de cortesía (11m)', () => {
    expect(
      computePlannedVsActualOvertime({
        plannedEndIso: '2026-12-21T22:00:00Z',
        clockOutIso: '2026-12-21T22:11:00Z',
        graceMinutes: 10,
      }),
    ).toBe(11);
  });

  it('con graceMinutes = 0 y menos de 60 segundos devuelve 0', () => {
    expect(
      computePlannedVsActualOvertime({
        plannedEndIso: '2026-12-21T22:00:00Z',
        clockOutIso: '2026-12-21T22:00:45Z',
        graceMinutes: 0,
      }),
    ).toBe(0);
  });

  it('aplica el tope máximo de 960 minutos', () => {
    expect(
      computePlannedVsActualOvertime({
        plannedEndIso: '2026-12-21T08:00:00Z',
        clockOutIso: '2026-12-22T06:00:00Z',
        graceMinutes: 10,
      }),
    ).toBe(960);
  });
});

describe('clockInShift', () => {
  it('registra la entrada mediante la RPC clock_in_shift', async () => {
    const mockRow = {
      id: '11111111-1111-4111-8111-111111111111',
      organization_id: '22222222-2222-4222-8222-222222222222',
      user_id: '33333333-3333-4333-8333-333333333333',
      employee_id: null,
      shift_id: '44444444-4444-4444-8444-444444444444',
      clock_in: '2026-12-21T09:00:00Z',
      clock_out: null,
      planned_start: '2026-12-21T09:00:00Z',
      planned_end: '2026-12-21T17:00:00Z',
      worked_minutes: null,
      overtime_generated_minutes: 0,
      generated_overtime_id: null,
      status: 'clocked_in' as const,
      notes: null,
      created_at: '2026-12-21T09:00:00Z',
    };
    const rpc = vi.fn().mockResolvedValue({ data: mockRow, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await clockInShift(mockSupabase, {
      organizationId: mockRow.organization_id,
      shiftId: mockRow.shift_id,
    });

    expect(result).toEqual({ ok: true, data: mockRow });
    expect(rpc).toHaveBeenCalledWith('clock_in_shift', {
      p_organization_id: mockRow.organization_id,
      p_shift_id: mockRow.shift_id,
      p_notes: null,
    });
  });

  it('mapea error 23505 a ALREADY_CLOCKED_IN', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await clockInShift(mockSupabase, { organizationId: null, shiftId: null });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('ALREADY_CLOCKED_IN');
      expect(result.error).toContain('fichaje abierto');
    }
  });
});

describe('clockOutShift', () => {
  it('devuelve el fichaje cerrado con generación automática de horas extras', async () => {
    const mockRow = {
      id: '11111111-1111-4111-8111-111111111111',
      organization_id: '22222222-2222-4222-8222-222222222222',
      user_id: '33333333-3333-4333-8333-333333333333',
      employee_id: null,
      shift_id: null,
      clock_in: '2026-12-21T09:00:00Z',
      clock_out: '2026-12-21T17:25:00Z',
      planned_start: '2026-12-21T09:00:00Z',
      planned_end: '2026-12-21T17:00:00Z',
      worked_minutes: 505,
      overtime_generated_minutes: 25,
      generated_overtime_id: '55555555-5555-4555-8555-555555555555',
      status: 'clocked_out' as const,
      notes: null,
      created_at: '2026-12-21T09:00:00Z',
    };
    const rpc = vi.fn().mockResolvedValue({ data: mockRow, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await clockOutShift(mockSupabase, { entryId: mockRow.id });

    expect(result).toEqual({ ok: true, data: mockRow });
    expect(rpc).toHaveBeenCalledWith('clock_out_shift', {
      p_entry_id: mockRow.id,
      p_notes: null,
    });
  });

  it('devuelve el fichaje cerrado sin generación de horas extras', async () => {
    const mockRow = {
      id: '11111111-1111-4111-8111-111111111111',
      organization_id: null,
      user_id: '33333333-3333-4333-8333-333333333333',
      employee_id: null,
      shift_id: null,
      clock_in: '2026-12-21T09:00:00Z',
      clock_out: '2026-12-21T17:05:00Z',
      planned_start: '2026-12-21T09:00:00Z',
      planned_end: '2026-12-21T17:00:00Z',
      worked_minutes: 485,
      overtime_generated_minutes: 0,
      generated_overtime_id: null,
      status: 'clocked_out' as const,
      notes: null,
      created_at: '2026-12-21T09:00:00Z',
    };
    const rpc = vi.fn().mockResolvedValue({ data: mockRow, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await clockOutShift(mockSupabase, {});

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.overtime_generated_minutes).toBe(0);
    }
  });
});

describe('voidOvertimeEntry', () => {
  it('rechaza motivos con menos de 3 caracteres sin llamar a la RPC', async () => {
    const rpc = vi.fn();
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await voidOvertimeEntry(mockSupabase, {
      entryId: '11111111-1111-4111-8111-111111111111',
      reason: 'no',
    });

    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('invoca la RPC void_overtime_entry con el motivo limpio', async () => {
    const mockRow = {
      id: '11111111-1111-4111-8111-111111111111',
      voided_at: '2026-12-21T10:00:00Z',
      void_reason: 'Registro duplicado',
    };
    const rpc = vi.fn().mockResolvedValue({ data: mockRow, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await voidOvertimeEntry(mockSupabase, {
      entryId: '11111111-1111-4111-8111-111111111111',
      reason: '  Registro duplicado  ',
    });

    expect(result).toEqual({ ok: true, data: mockRow });
    expect(rpc).toHaveBeenCalledWith('void_overtime_entry', {
      p_entry_id: '11111111-1111-4111-8111-111111111111',
      p_reason: 'Registro duplicado',
    });
  });
});
