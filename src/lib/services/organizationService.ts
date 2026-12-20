import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, OrganizationRole } from '@/types/database';
import type { Result } from '@/lib/types/result';

export type OrganizationRow = Database['public']['Tables']['organizations']['Row'];
export type MembershipRow = Database['public']['Tables']['memberships']['Row'];
export type OvertimeEntryRow = Database['public']['Tables']['overtime_entries']['Row'];
export type OrganizationInviteRow = Database['public']['Tables']['organization_invites']['Row'];

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Genera un código de invitación legible con formato DBK-XXXXXX (sin O/0/I/1).
 */
export function generateInviteCode(): string {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(Math.random() * INVITE_ALPHABET.length);
    suffix += INVITE_ALPHABET[idx];
  }
  return `DBK-${suffix}`;
}

export interface OrganizationWithRole extends OrganizationRow {
  role: OrganizationRole;
}

/**
 * Convierte un nombre de organización en un slug limpio, sin tildes ni caracteres especiales.
 */
export function normalizeOrgSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Detecta si un error de Supabase indica que falta crear la tabla (migración pendiente)
 * y no un bloqueo de permisos RLS u otro error de ejecución.
 */
export function isMissingRelationError(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = (err.message ?? '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('could not find the table');
}

export async function listUserOrganizations(
  supabase: SupabaseClient<Database>,
): Promise<Result<OrganizationWithRole[]>> {
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { ok: false, error: 'Usuario no autenticado.' };
  }

  const { data: memberships, error: memError } = await supabase
    .from('memberships')
    .select('organization_id, role')
    .eq('user_id', user.id);

  if (memError) {
    return {
      ok: false,
      error: memError.message
        ? `No se pudieron cargar las membresías (${memError.code ?? 'RLS'}: ${memError.message}).`
        : 'No se pudieron cargar las membresías.',
      code: isMissingRelationError(memError) ? 'MISSING_SCHEMA' : (memError.code ?? 'QUERY_ERROR'),
    };
  }

  if (!memberships || memberships.length === 0) {
    return { ok: true, data: [] };
  }

  const orgIds = memberships.map((m) => m.organization_id);
  const roleByOrg = new Map<string, OrganizationRole>();
  for (const m of memberships) {
    roleByOrg.set(m.organization_id, m.role);
  }

  const { data: organizations, error: orgError } = await supabase
    .from('organizations')
    .select('*')
    .in('id', orgIds)
    .order('created_at', { ascending: true });

  if (orgError) {
    return {
      ok: false,
      error: orgError.message
        ? `No se pudieron cargar las organizaciones (${orgError.code ?? 'RLS'}: ${orgError.message}).`
        : 'No se pudieron cargar las organizaciones.',
      code: isMissingRelationError(orgError) ? 'MISSING_SCHEMA' : (orgError.code ?? 'QUERY_ERROR'),
    };
  }

  const result: OrganizationWithRole[] = (organizations ?? []).map((org) => ({
    ...org,
    role: roleByOrg.get(org.id) ?? 'employee',
  }));

  return { ok: true, data: result };
}

export async function createOrganization(
  supabase: SupabaseClient<Database>,
  name: string,
): Promise<Result<OrganizationRow>> {
  const trimmedName = name.trim();
  if (trimmedName.length < 2 || trimmedName.length > 80) {
    return { ok: false, error: 'El nombre debe tener entre 2 y 80 caracteres.' };
  }

  const slug = normalizeOrgSlug(trimmedName);
  if (!slug) {
    return { ok: false, error: 'El nombre no genera un identificador válido.' };
  }

  const { data, error } = await supabase.rpc('create_organization', {
    org_name: trimmedName,
    org_slug: slug,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'No se pudo crear la organización.' };
  }

  return { ok: true, data };
}

export async function listOrgMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<MembershipRow[]>> {
  const { data, error } = await supabase
    .from('memberships')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });

  if (error) {
    return { ok: false, error: 'No se pudieron cargar los miembros del equipo.' };
  }

  return { ok: true, data: data ?? [] };
}

export async function listOrgOvertimeEntries(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<OvertimeEntryRow[]>> {
  const { data, error } = await supabase
    .from('overtime_entries')
    .select('*')
    .eq('organization_id', organizationId)
    .order('entry_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) {
    return { ok: false, error: 'No se pudieron cargar las horas extras de la empresa.' };
  }

  return { ok: true, data: data ?? [] };
}

export async function listOrgInvites(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<OrganizationInviteRow[]>> {
  const { data, error } = await supabase
    .from('organization_invites')
    .select('*')
    .eq('organization_id', organizationId)
    .is('used_at', null)
    .order('created_at', { ascending: false });

  if (error) {
    return { ok: false, error: 'No se pudieron cargar las invitaciones pendientes.' };
  }

  return { ok: true, data: data ?? [] };
}

export async function createOrgInvite(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    role: 'manager' | 'employee';
    invitedEmail?: string | null;
    createdBy: string;
  },
): Promise<Result<OrganizationInviteRow>> {
  const inviteCode = generateInviteCode();
  const normalizedEmail = params.invitedEmail?.trim().toLowerCase() || null;

  const { data, error } = await supabase
    .from('organization_invites')
    .insert({
      organization_id: params.organizationId,
      invite_code: inviteCode,
      invited_email: normalizedEmail,
      role: params.role,
      created_by: params.createdBy,
    })
    .select('*')
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'No se pudo generar la invitación.' };
  }

  return { ok: true, data };
}

export async function revokeOrgInvite(
  supabase: SupabaseClient<Database>,
  inviteId: string,
): Promise<Result<void>> {
  const { error } = await supabase
    .from('organization_invites')
    .delete()
    .eq('id', inviteId);

  if (error) {
    return { ok: false, error: 'No se pudo revocar la invitación.' };
  }

  return { ok: true, data: undefined };
}

export async function joinOrganizationByCode(
  supabase: SupabaseClient<Database>,
  code: string,
): Promise<Result<OrganizationRow>> {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) {
    return { ok: false, error: 'Introduce un código de invitación válido.' };
  }

  const { data, error } = await supabase.rpc('join_organization_by_code', {
    p_code: normalizedCode,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'Código de invitación inválido o caducado.' };
  }

  return { ok: true, data };
}
