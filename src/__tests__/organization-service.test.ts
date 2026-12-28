import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  createOrganization,
  generateInviteCode,
  isMissingRelationError,
  joinOrganizationByCode,
  listUserOrganizations,
  normalizeOrgSlug,
  switchOrganizationMode,
} from '@/lib/services/organizationService';

describe('normalizeOrgSlug', () => {
  it('elimina tildes, mayúsculas, espacios y caracteres especiales', () => {
    expect(normalizeOrgSlug('  Restaurante El Rincón & Cía!  ')).toBe(
      'restaurante-el-rincon-cia',
    );
    expect(normalizeOrgSlug('Cocina_Norte 2026')).toBe('cocina-norte-2026');
    expect(normalizeOrgSlug('ÁÉÍÓÚ ñ')).toBe('aeiou-n');
  });

  it('devuelve cadena vacía si no hay caracteres alfanuméricos', () => {
    expect(normalizeOrgSlug('---!!!---')).toBe('');
  });
});

describe('createOrganization', () => {
  it('rechaza nombres demasiado cortos sin llamar a Supabase', async () => {
    const rpc = vi.fn();
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await createOrganization(mockSupabase, 'A');
    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('genera slug limpio y llama a rpc create_organization', async () => {
    const fakeOrg = {
      id: 'org-1',
      name: 'Café Central',
      slug: 'cafe-central',
      created_by: 'user-1',
      created_at: '2026-12-20T09:00:00Z',
    };
    const rpc = vi.fn().mockResolvedValue({ data: fakeOrg, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await createOrganization(mockSupabase, '  Café Central  ');
    expect(rpc).toHaveBeenCalledWith('create_organization', {
      org_name: 'Café Central',
      org_slug: 'cafe-central',
    });
    expect(result).toEqual({ ok: true, data: fakeOrg });
  });

  it('envía org_mode cuando se crea un Grupo de compañeras', async () => {
    const fakeGroup = {
      id: 'org-group-1',
      name: 'Equipo Tarde',
      slug: 'equipo-tarde',
      mode: 'coworker_group',
      created_by: 'user-1',
      created_at: '2026-12-21T09:00:00Z',
    };
    const rpc = vi.fn().mockResolvedValue({ data: fakeGroup, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await createOrganization(mockSupabase, 'Equipo Tarde', 'coworker_group');
    expect(rpc).toHaveBeenCalledWith('create_organization', {
      org_name: 'Equipo Tarde',
      org_slug: 'equipo-tarde',
      org_mode: 'coworker_group',
    });
    expect(result).toEqual({ ok: true, data: fakeGroup });
  });
});

describe('listUserOrganizations', () => {
  it('devuelve error si no hay sesión', async () => {
    const mockSupabase = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      },
    } as unknown as SupabaseClient<Database>;

    const result = await listUserOrganizations(mockSupabase);
    expect(result.ok).toBe(false);
  });

  it('combina organizaciones con el rol del usuario', async () => {
    const orgRow = {
      id: 'org-1',
      name: 'Restaurante Sur',
      slug: 'restaurante-sur',
      created_by: 'user-1',
      created_at: '2026-12-20T09:00:00Z',
    };

    const from = vi.fn((table: string) => {
      if (table === 'memberships') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({
              data: [{ organization_id: 'org-1', role: 'owner' }],
              error: null,
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({
              data: [orgRow],
              error: null,
            }),
          }),
        }),
      };
    });

    const mockSupabase = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1' } },
          error: null,
        }),
      },
      from,
    } as unknown as SupabaseClient<Database>;

    const result = await listUserOrganizations(mockSupabase);
    expect(result).toEqual({
      ok: true,
      data: [{ ...orgRow, role: 'owner' }],
    });
  });

  it('distingue error de tabla inexistente (42P01/PGRST205) frente a error de permisos RLS (42501)', () => {
    expect(isMissingRelationError({ code: '42P01', message: 'relation does not exist' })).toBe(true);
    expect(isMissingRelationError({ code: 'PGRST205', message: 'Could not find the table' })).toBe(true);
    expect(
      isMissingRelationError({ code: '42501', message: 'permission denied for table mfa_factors' }),
    ).toBe(false);
  });
});

describe('generateInviteCode', () => {
  it('genera código DBK-XXXXXX sin caracteres ambiguos (O, 0, I, 1)', () => {
    for (let i = 0; i < 20; i += 1) {
      const code = generateInviteCode();
      expect(code).toMatch(/^DBK-[A-HJ-NP-Z2-9]{6}$/);
    }
  });
});

describe('joinOrganizationByCode', () => {
  it('rechaza códigos vacíos sin llamar a Supabase', async () => {
    const rpc = vi.fn();
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await joinOrganizationByCode(mockSupabase, '   ');
    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('llama a rpc join_organization_by_code en mayúsculas y sin espacios', async () => {
    const fakeOrg = {
      id: 'org-2',
      name: 'Bistro Norte',
      slug: 'bistro-norte',
      created_by: 'user-owner',
      created_at: '2026-12-20T10:00:00Z',
    };
    const rpc = vi.fn().mockResolvedValue({ data: fakeOrg, error: null });
    const mockSupabase = { rpc } as unknown as SupabaseClient<Database>;

    const result = await joinOrganizationByCode(mockSupabase, '  dbk-ab34cd  ');
    expect(rpc).toHaveBeenCalledWith('join_organization_by_code', {
      p_code: 'DBK-AB34CD',
    });
    expect(result).toEqual({ ok: true, data: fakeOrg });
  });
});

describe('switchOrganizationMode', () => {
  it('bloquea con FORBIDDEN si el actor no es owner activo', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { role: 'manager', status: 'active' },
      error: null,
    });
    const eq2 = vi.fn().mockReturnValue({ maybeSingle });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    const from = vi.fn((table: string) => {
      if (table === 'memberships') {
        return { select: vi.fn().mockReturnValue({ eq: eq1 }) };
      }
      throw new Error(`No debería llamarse a ${table}`);
    });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await switchOrganizationMode(mockSupabase, {
      organizationId: 'org-1',
      targetMode: 'coworker_group',
      actorUserId: 'user-manager',
    });

    expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('actualiza mode a coworker_group y registra audit_logs cuando el actor es owner activo', async () => {
    const updatedOrg = {
      id: 'org-1',
      name: 'Bistro',
      slug: 'bistro',
      mode: 'coworker_group',
      created_by: 'user-owner',
      created_at: '2026-12-20T10:00:00Z',
    };
    const auditInsert = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn((table: string) => {
      if (table === 'memberships') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { role: 'owner', status: 'active' },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'organizations') {
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: updatedOrg, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'audit_logs') {
        return { insert: auditInsert };
      }
      throw new Error(`Tabla inesperada: ${table}`);
    });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await switchOrganizationMode(mockSupabase, {
      organizationId: 'org-1',
      targetMode: 'coworker_group',
      actorUserId: 'user-owner',
    });

    expect(result).toEqual({ ok: true, data: updatedOrg });
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: 'org-1',
        actor_id: 'user-owner',
        action: 'organization_mode_switched',
        metadata: { target_mode: 'coworker_group' },
      }),
    );
  });

  it('devuelve MISSING_SCHEMA si falta la columna mode (migración 014)', async () => {
    const from = vi.fn((table: string) => {
      if (table === 'memberships') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { role: 'owner', status: 'active' },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'organizations') {
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: '42703', message: 'column "mode" does not exist' },
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Tabla inesperada: ${table}`);
    });
    const mockSupabase = { from } as unknown as SupabaseClient<Database>;

    const result = await switchOrganizationMode(mockSupabase, {
      organizationId: 'org-1',
      targetMode: 'coworker_group',
      actorUserId: 'user-owner',
    });

    expect(result).toMatchObject({ ok: false, code: 'MISSING_SCHEMA' });
  });
});
