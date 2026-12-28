import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  buildOvertimeCsv,
  computeMonthlyOvertimeSummaries,
  computeOvertimeSummary,
  partitionWorkEventsForDate,
  resolveOvertimeInsertStatus,
  reviewOvertimeEntry,
  reviewOvertimeWithAudit,
  sanitizeCsvCell,
  shouldLoadTimeClockForOvertime,
  type WorkEventOption,
} from '../lib/services/overtimeService';
import type { OrganizationWithRole } from '../lib/services/organizationService';

describe('shouldLoadTimeClockForOvertime', () => {
  const baseOrg = {
    created_at: '2026-12-01T00:00:00Z',
    created_by: 'user-1',
    slug: 'org-test',
    role: 'employee' as const,
  };

  it('devuelve false solo cuando todas las organizaciones son coworker_group', () => {
    const coworkerOrg: OrganizationWithRole = {
      ...baseOrg,
      id: 'org-coworker',
      name: 'Compañeras',
      mode: 'coworker_group',
    };
    const companyOrg: OrganizationWithRole = {
      ...baseOrg,
      id: 'org-company',
      name: 'Empresa',
      mode: 'company',
    };

    expect(shouldLoadTimeClockForOvertime([coworkerOrg])).toBe(false);
    expect(shouldLoadTimeClockForOvertime([])).toBe(true);
    expect(shouldLoadTimeClockForOvertime([companyOrg])).toBe(true);
    expect(shouldLoadTimeClockForOvertime([coworkerOrg, companyOrg])).toBe(true);
  });
});

describe('resolveOvertimeInsertStatus', () => {
  it('devuelve approved para personal o coworker_group y pending para company o desconocida', () => {
    const orgs = [
      { id: 'org-coworker', mode: 'coworker_group' as const },
      { id: 'org-company', mode: 'company' as const },
    ];

    expect(resolveOvertimeInsertStatus(orgs, null)).toBe('approved');
    expect(resolveOvertimeInsertStatus(orgs, undefined)).toBe('approved');
    expect(resolveOvertimeInsertStatus(orgs, '')).toBe('approved');
    expect(resolveOvertimeInsertStatus(orgs, 'org-coworker')).toBe('approved');
    expect(resolveOvertimeInsertStatus(orgs, 'org-company')).toBe('pending');
    expect(resolveOvertimeInsertStatus(orgs, 'org-unknown')).toBe('pending');
  });
});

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

describe('computeMonthlyOvertimeSummaries', () => {
  it('agrupa por YYYY-MM y excluye anuladas, rechazadas o fechas inválidas', () => {
    const result = computeMonthlyOvertimeSummaries([
      { entry_date: '2026-12-20', entry_type: 'earned', minutes: 90, status: 'approved' },
      { entry_date: '2026-12-21', entry_type: 'used', minutes: 30, status: 'pending' },
      { entry_date: '2026-12-22', entry_type: 'earned', minutes: 120, status: 'rejected' },
      {
        entry_date: '2026-12-23',
        entry_type: 'earned',
        minutes: 60,
        status: 'approved',
        voided_at: '2026-12-23T12:00:00Z',
      },
      { entry_date: '2026-11-10', entry_type: 'used', minutes: 45, status: 'approved' },
      { entry_date: 'invalid', entry_type: 'earned', minutes: 100, status: 'approved' },
    ]);

    expect(result).toEqual({
      '2026-12': { earnedMinutes: 90, usedMinutes: 30, netMinutes: 60 },
      '2026-11': { earnedMinutes: 0, usedMinutes: 45, netMinutes: -45 },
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

describe('partitionWorkEventsForDate', () => {
  it('separa turnos del día (ascendente) y otros recientes (descendente) con formato completo y selección', () => {
    const workEvents: WorkEventOption[] = [
      {
        id: 'ev-other-old',
        title: 'Turno antiguo',
        start_time: '2026-12-18T09:00:00+01:00',
        end_time: '2026-12-18T17:00:00+01:00',
        organization_id: null,
      },
      {
        id: 'ev-day-afternoon',
        title: 'Turno tarde',
        start_time: '2026-12-20T16:00:00+01:00',
        end_time: '2026-12-20T22:00:00+01:00',
        organization_id: 'org-1',
      },
      {
        id: 'ev-day-morning',
        title: 'Turno mañana',
        start_time: '2026-12-20T08:00:00+01:00',
        end_time: '2026-12-20T14:00:00+01:00',
        organization_id: 'org-1',
      },
      {
        id: 'ev-other-new',
        title: 'Turno reciente',
        start_time: '2026-12-21T10:00:00+01:00',
        end_time: '2026-12-21T18:00:00+01:00',
        organization_id: null,
      },
    ];

    const result = partitionWorkEventsForDate({
      workEvents,
      entryDate: '2026-12-20',
      timeZone: 'Europe/Madrid',
      selectedEventId: 'ev-day-afternoon',
    });

    expect(result.sameDayEvents.map((e) => e.id)).toEqual(['ev-day-morning', 'ev-day-afternoon']);
    expect(result.otherRecentEvents.map((e) => e.id)).toEqual(['ev-other-new', 'ev-other-old']);
    expect(result.sameDayEvents[0]).toMatchObject({
      localDate: '2026-12-20',
      startTimeLabel: '08:00',
      endTimeLabel: '14:00',
      timeRangeLabel: '08:00 - 14:00',
      optionLabel: '20 dic 2026 · Turno mañana (08:00 - 14:00)',
    });
    expect(result.selectedEvent?.id).toBe('ev-day-afternoon');
    expect(result.selectedEvent?.optionLabel).toBe('20 dic 2026 · Turno tarde (16:00 - 22:00)');
  });

  it('soporta turnos nocturnos, transiciones DST y descarta fechas inválidas sin romper', () => {
    const workEvents: WorkEventOption[] = [
      {
        id: 'ev-night',
        title: 'Turno noche',
        start_time: '2026-03-28T22:00:00+01:00',
        end_time: '2026-03-29T06:00:00+02:00',
        organization_id: 'org-1',
      },
      {
        id: 'ev-dst-spring',
        title: 'Apertura DST',
        start_time: '2026-03-29T01:00:00Z',
        end_time: '2026-03-29T07:00:00Z',
        organization_id: null,
      },
      {
        id: 'ev-bad-start',
        title: 'Fecha corrupta',
        start_time: 'not-a-date',
        end_time: '2026-03-29T10:00:00Z',
      },
      {
        id: 'ev-bad-end',
        title: 'Fin corrupto',
        start_time: '2026-03-29T08:00:00Z',
        end_time: 'invalid',
      },
    ];

    const result = partitionWorkEventsForDate({
      workEvents,
      entryDate: '2026-03-28',
      timeZone: 'Europe/Madrid',
      selectedEventId: 'ev-bad-start',
    });

    expect(result.sameDayEvents).toHaveLength(1);
    expect(result.sameDayEvents[0]).toMatchObject({
      id: 'ev-night',
      localDate: '2026-03-28',
      startTimeLabel: '22:00',
      endTimeLabel: '06:00',
      timeRangeLabel: '22:00 - 06:00',
    });
    expect(result.otherRecentEvents).toHaveLength(1);
    expect(result.otherRecentEvents[0]).toMatchObject({
      id: 'ev-dst-spring',
      localDate: '2026-03-29',
      // 01:00Z -> 03:00 CEST (salto de 02:00 a 03:00), 07:00Z -> 09:00 CEST
      startTimeLabel: '03:00',
      endTimeLabel: '09:00',
    });
    expect(result.selectedEvent).toBeNull();
  });
});
