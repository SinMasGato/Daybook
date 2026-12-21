import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  buildOvertimeCsv,
  computeOvertimeSummary,
  reviewOvertimeEntry,
  reviewOvertimeWithAudit,
  sanitizeCsvCell,
} from '../lib/services/overtimeService';

describe('computeOvertimeSummary', () => {
  it('devuelve ceros cuando no hay registros', () => {
    expect(computeOvertimeSummary([])).toEqual({
      earnedMinutes: 0,
      usedMinutes: 0,
      netMinutes: 0,
    });
  });

  it('calcula saldo neto positivo correctamente', () => {
    expect(
      computeOvertimeSummary([
        { entry_type: 'earned', minutes: 90 },
        { entry_type: 'earned', minutes: 45 },
        { entry_type: 'used', minutes: 30 },
      ]),
    ).toEqual({
      earnedMinutes: 135,
      usedMinutes: 30,
      netMinutes: 105,
    });
  });

  it('calcula saldo neto negativo correctamente', () => {
    expect(
      computeOvertimeSummary([
        { entry_type: 'earned', minutes: 30 },
        { entry_type: 'used', minutes: 120 },
      ]),
    ).toEqual({
      earnedMinutes: 30,
      usedMinutes: 120,
      netMinutes: -90,
    });
  });

  it('excluye entradas rechazadas y anuladas (voided_at) del saldo neto', () => {
    expect(
      computeOvertimeSummary([
        { entry_type: 'earned', minutes: 60, status: 'approved' },
        { entry_type: 'earned', minutes: 120, status: 'rejected' },
        { entry_type: 'earned', minutes: 90, status: 'approved', voided_at: '2026-12-21T10:00:00Z' },
        { entry_type: 'used', minutes: 30, status: 'rejected' },
        { entry_type: 'used', minutes: 15, status: 'pending' },
      ]),
    ).toEqual({
      earnedMinutes: 60,
      usedMinutes: 15,
      netMinutes: 45,
    });
  });
});

describe('sanitizeCsvCell', () => {
  it('neutraliza intentos de inyección de fórmulas y escapa comillas', () => {
    expect(sanitizeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(sanitizeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(sanitizeCsvCell('-5')).toBe('"\'-5"');
    expect(sanitizeCsvCell('@cmd')).toBe('"\'@cmd"');
    expect(sanitizeCsvCell('Nota "especial"')).toBe('"Nota ""especial"""');
  });
});

describe('buildOvertimeCsv', () => {
  it('genera CSV con BOM UTF-8, separador punto y coma y filas seguras', () => {
    const csv = buildOvertimeCsv([
      {
        entry_date: '2026-12-20',
        entry_type: 'earned',
        minutes: 90,
        status: 'pending',
        notes: '=HYPERLINK("http://evil")',
      },
      {
        entry_date: '2026-12-19',
        entry_type: 'used',
        minutes: 30,
        status: 'rejected',
        notes: null,
      },
      {
        entry_date: '2026-12-18',
        entry_type: 'earned',
        minutes: 120,
        status: 'approved',
        voided_at: '2026-12-20T09:00:00Z',
        notes: 'Anulada',
      },
    ]);

    expect(csv.startsWith('\uFEFFFecha;Tipo;Duracion;Minutos;Estado;Notas\n')).toBe(true);
    const lines = csv.slice(1).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('"2026-12-20";"Ganadas";"\'+1h 30m";"90";"Pendiente";"\'=HYPERLINK(""http://evil"")"');
    expect(lines[2]).toBe('"2026-12-19";"Disfrutadas";"\'-0h 30m";"\'-30";"Rechazada";""');
  });
});

describe('reviewOvertimeEntry', () => {
  it('actualiza estado y devuelve ok true cuando Supabase responde sin error', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ update });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await reviewOvertimeEntry(mockSupabase, 'entry-1', 'approved', 'manager-1');
    expect(result).toEqual({ ok: true, data: undefined });
    expect(from).toHaveBeenCalledWith('overtime_entries');
    expect(eq).toHaveBeenCalledWith('id', 'entry-1');
  });

  it('devuelve ok false cuando Supabase devuelve un error', async () => {
    const eq = vi.fn().mockResolvedValue({ error: { message: 'RLS denied' } });
    const update = vi.fn().mockReturnValue({ eq });
    const from = vi.fn().mockReturnValue({ update });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await reviewOvertimeEntry(mockSupabase, 'entry-1', 'rejected', 'manager-1');
    expect(result.ok).toBe(false);
  });
});

describe('reviewOvertimeWithAudit', () => {
  it('rechaza sin motivo válido (< 3 caracteres)', async () => {
    const from = vi.fn();
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await reviewOvertimeWithAudit(mockSupabase, {
      entryId: 'entry-1',
      organizationId: 'org-1',
      status: 'rejected',
      reviewerId: 'manager-1',
      reason: 'no',
    });

    expect(result.ok).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });

  it('registra rechazo con motivo en overtime_entries y audit_logs con organization_id', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    const auditInsert = vi.fn().mockResolvedValue({ error: null });

    const from = vi.fn((table: string) => {
      if (table === 'overtime_entries') return { update };
      if (table === 'audit_logs') return { insert: auditInsert };
      throw new Error(`Tabla inesperada: ${table}`);
    });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await reviewOvertimeWithAudit(mockSupabase, {
      entryId: 'entry-1',
      organizationId: 'org-1',
      status: 'rejected',
      reviewerId: 'manager-1',
      reason: 'No estaba autorizada',
      existingNotes: 'Cierre terraza',
    });

    expect(result).toEqual({ ok: true, data: undefined });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'rejected',
        notes: 'Cierre terraza\n[Rechazada: No estaba autorizada]',
      }),
    );
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: 'org-1',
        actor_id: 'manager-1',
        action: 'overtime_rejected',
        target_type: 'overtime_entry',
        target_id: 'entry-1',
      }),
    );
  });

  it('registra ajuste de minutos (overtime_adjusted) en overtime_entries y audit_logs', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    const auditInsert = vi.fn().mockResolvedValue({ error: null });

    const from = vi.fn((table: string) => {
      if (table === 'overtime_entries') return { update };
      if (table === 'audit_logs') return { insert: auditInsert };
      throw new Error(`Tabla inesperada: ${table}`);
    });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await reviewOvertimeWithAudit(mockSupabase, {
      entryId: 'entry-2',
      organizationId: 'org-1',
      status: 'approved',
      reviewerId: 'manager-1',
      previousMinutes: 120,
      adjustedMinutes: 90,
      reason: 'Descuento de pausa',
    });

    expect(result).toEqual({ ok: true, data: undefined });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'approved',
        minutes: 90,
        notes: '[Ajustada de 2h 0m a 1h 30m: Descuento de pausa]',
      }),
    );
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: 'org-1',
        action: 'overtime_adjusted',
        metadata: expect.objectContaining({
          previous_minutes: 120,
          adjusted_minutes: 90,
          reason: 'Descuento de pausa',
        }),
      }),
    );
  });
});
