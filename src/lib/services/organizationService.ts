import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, OrganizationMode, OrganizationRole } from '@/types/database';
import type { Result } from '@/lib/types/result';

export type OrganizationRow = Database['public']['Tables']['organizations']['Row'];
export type MembershipRow = Database['public']['Tables']['memberships']['Row'];
export type OvertimeEntryRow = Database['public']['Tables']['overtime_entries']['Row'];
export type OrganizationInviteRow = Database['public']['Tables']['organization_invites']['Row'];
export type DepartmentRow = Database['public']['Tables']['departments']['Row'];
export type EmployeeRow = Database['public']['Tables']['employees']['Row'];

export const ORG_FULL_SELECT =
  'id, name, slug, created_by, mode, min_rest_hours, clock_grace_minutes, overtime_alert_threshold_minutes, require_manager_2fa, created_at';
export const ORG_BASE_SELECT = 'id, name, slug, created_by, created_at';

export const MEMBERSHIP_FULL_SELECT =
  'id, organization_id, user_id, role, department_id, job_title, weekly_contract_hours, status, deactivated_at, deactivated_by, created_at';
export const MEMBERSHIP_BASE_SELECT = 'id, organization_id, user_id, role, created_at';

export const OVERTIME_FULL_SELECT =
  'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, minutes, multiplier, notes, status, reviewed_by, reviewed_at, voided_at, voided_by, void_reason, created_at';
export const OVERTIME_BASE_SELECT =
  'id, user_id, organization_id, event_id, entry_date, entry_type, minutes, notes, status, reviewed_by, reviewed_at, created_at';

export const ORG_INVITE_SELECT =
  'id, organization_id, invite_code, invited_email, role, created_by, used_by, used_at, created_at';

export const DEPARTMENT_FULL_SELECT =
  'id, organization_id, name, color, sort_order, manager_id, created_at';
export const DEPARTMENT_BASE_SELECT = 'id, organization_id, name, color, sort_order, created_at';

export const EMPLOYEE_FULL_SELECT =
  'id, organization_id, department_id, user_id, legacy_calendar_id, full_name, color, is_active, external_provider, external_id, external_synced_at, created_at';
export const EMPLOYEE_BASE_SELECT =
  'id, organization_id, department_id, user_id, legacy_calendar_id, full_name, color, is_active, created_at';

const DEFAULT_DEPARTMENTS: ReadonlyArray<{ name: string; color: string; sort_order: number }> = [
  { name: 'Cocina', color: '#DC2626', sort_order: 10 },
  { name: 'Sala', color: '#2563EB', sort_order: 20 },
  { name: 'Barra', color: '#D97706', sort_order: 30 },
  { name: 'Recepción', color: '#7C3AED', sort_order: 40 },
  { name: 'Pisos', color: '#059669', sort_order: 50 },
];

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
 * Indica si una organización funciona en modo "Grupo de compañeras" (cuadrante compartido, horas privadas).
 */
export function isCoworkerGroupOrg(
  org: Pick<OrganizationRow, 'mode'> | null | undefined,
): boolean {
  return org?.mode === 'coworker_group';
}

/**
 * Indica si el usuario pertenece al menos a una organización y todas son "Grupo de compañeras".
 */
export function isCoworkerGroupOnlyView(organizations: OrganizationWithRole[]): boolean {
  return organizations.length > 0 && organizations.every((org) => org.mode === 'coworker_group');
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
 * Detecta si un error de Supabase indica que falta crear la tabla o columna (migración pendiente)
 * y no un bloqueo de permisos RLS u otro error de ejecución.
 */
export function isMissingSchemaError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  if (
    err.code === '42P01' ||
    err.code === '42703' ||
    err.code === 'PGRST202' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST205'
  ) {
    return true;
  }
  const msg = (err.message ?? '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('could not find');
}

/**
 * Alias de compatibilidad para código existente que comprobaba relaciones ausentes.
 */
export const isMissingRelationError = isMissingSchemaError;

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

  let { data: organizations, error: orgError } = await supabase
    .from('organizations')
    .select(ORG_FULL_SELECT)
    .in('id', orgIds)
    .order('created_at', { ascending: true });

  if (orgError && isMissingSchemaError(orgError)) {
    const fallback = await supabase
      .from('organizations')
      .select(ORG_BASE_SELECT)
      .in('id', orgIds)
      .order('created_at', { ascending: true });
    organizations = fallback.data as typeof organizations;
    orgError = fallback.error;
  }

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
  mode: OrganizationMode = 'company',
): Promise<Result<OrganizationRow>> {
  const trimmedName = name.trim();
  if (trimmedName.length < 2 || trimmedName.length > 80) {
    return { ok: false, error: 'El nombre debe tener entre 2 y 80 caracteres.' };
  }

  const slug = normalizeOrgSlug(trimmedName);
  if (!slug) {
    return { ok: false, error: 'El nombre no genera un identificador válido.' };
  }

  // En modo 'company' conservamos la llamada de 2 argumentos para compatibilidad total con migraciones y tests.
  const { data, error } =
    mode === 'coworker_group'
      ? await supabase.rpc('create_organization', {
          org_name: trimmedName,
          org_slug: slug,
          org_mode: 'coworker_group',
        })
      : await supabase.rpc('create_organization', {
          org_name: trimmedName,
          org_slug: slug,
        });

  if (error || !data) {
    return {
      ok: false,
      error:
        mode === 'coworker_group' && isMissingSchemaError(error)
          ? 'Falta aplicar la migración 014 para crear un Grupo de compañeras.'
          : (error?.message ?? 'No se pudo crear la organización.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'RPC_ERROR'),
    };
  }

  return { ok: true, data };
}

/**
 * Cambia el modo de una organización a `coworker_group` (solo propietario activo).
 * Registra el cambio en `audit_logs` de forma best-effort sin revertir la operación.
 */
export async function switchOrganizationMode(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    targetMode: 'coworker_group';
    actorUserId: string;
  },
): Promise<Result<OrganizationRow>> {
  const organizationId = params.organizationId.trim();
  const actorUserId = params.actorUserId.trim();
  if (!organizationId || !actorUserId) {
    return {
      ok: false,
      error: 'Faltan datos obligatorios para cambiar el modo del grupo.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data: membership, error: membershipError } = await supabase
    .from('memberships')
    .select('role, status')
    .eq('organization_id', organizationId)
    .eq('user_id', actorUserId)
    .maybeSingle();

  if (
    membershipError ||
    !membership ||
    membership.role !== 'owner' ||
    (membership.status ?? 'active') !== 'active'
  ) {
    return {
      ok: false,
      error: 'Solo el propietario puede cambiar el modo del grupo.',
      code: 'FORBIDDEN',
    };
  }

  const { data, error } = await supabase
    .from('organizations')
    .update({ mode: params.targetMode })
    .eq('id', organizationId)
    .select(ORG_FULL_SELECT)
    .single();

  if (error || !data) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        code: 'MISSING_SCHEMA',
        error: 'Falta aplicar la migración 014 para convertir el espacio a Grupo compartido.',
      };
    }
    return {
      ok: false,
      code: error?.code ?? 'UPDATE_ERROR',
      error: error?.message ?? 'No se pudo actualizar el modo de la organización.',
    };
  }

  try {
    await supabase.from('audit_logs').insert({
      organization_id: organizationId,
      actor_id: actorUserId,
      action: 'organization_mode_switched',
      entity_type: 'organization',
      entity_id: organizationId,
      target_type: 'organization',
      target_id: organizationId,
      metadata: { target_mode: params.targetMode },
    });
  } catch {
    // Registro de auditoría best-effort: no revierte el cambio de modo ya aplicado.
  }

  return { ok: true, data };
}

export async function listOrgMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<MembershipRow[]>> {
  let { data, error } = await supabase
    .from('memberships')
    .select(MEMBERSHIP_FULL_SELECT)
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('memberships')
      .select(MEMBERSHIP_BASE_SELECT)
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: true });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    return { ok: false, error: 'No se pudieron cargar los miembros del equipo.' };
  }

  return { ok: true, data: data ?? [] };
}

export async function listOrgOvertimeEntries(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<OvertimeEntryRow[]>> {
  let { data, error } = await supabase
    .from('overtime_entries')
    .select(OVERTIME_FULL_SELECT)
    .eq('organization_id', organizationId)
    .order('entry_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('overtime_entries')
      .select(OVERTIME_BASE_SELECT)
      .eq('organization_id', organizationId)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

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
    .select(ORG_INVITE_SELECT)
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
    .select(ORG_INVITE_SELECT)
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

export async function listOrgDepartments(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<DepartmentRow[]>> {
  let { data, error } = await supabase
    .from('departments')
    .select(DEPARTMENT_FULL_SELECT)
    .eq('organization_id', organizationId)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('departments')
      .select(DEPARTMENT_BASE_SELECT)
      .eq('organization_id', organizationId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, data: [] };
    }
    return {
      ok: false,
      error: 'No se pudieron cargar los departamentos.',
      code: error.code ?? 'QUERY_ERROR',
    };
  }

  return { ok: true, data: data ?? [] };
}

export async function createDepartment(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    name: string;
    color?: string;
    sortOrder?: number;
    managerId?: string | null;
  },
): Promise<Result<DepartmentRow>> {
  const trimmedName = params.name.trim();
  if (!trimmedName || trimmedName.length > 80) {
    return { ok: false, error: 'El nombre del departamento debe tener entre 1 y 80 caracteres.' };
  }

  const insertPayload: Database['public']['Tables']['departments']['Insert'] = {
    organization_id: params.organizationId,
    name: trimmedName,
    color: params.color ?? '#3B82F6',
    sort_order: params.sortOrder ?? 0,
  };
  if (params.managerId !== undefined) {
    insertPayload.manager_id = params.managerId;
  }

  let { data, error } = await supabase
    .from('departments')
    .insert(insertPayload)
    .select(DEPARTMENT_FULL_SELECT)
    .single();

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('departments')
      .insert(insertPayload)
      .select(DEPARTMENT_BASE_SELECT)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || !data) {
    return {
      ok: false,
      error: error?.message ?? 'No se pudo crear el departamento.',
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'INSERT_ERROR'),
    };
  }

  return { ok: true, data };
}

export async function updateDepartment(
  supabase: SupabaseClient<Database>,
  departmentId: string,
  params: {
    name?: string;
    color?: string;
    sortOrder?: number;
    managerId?: string | null;
  },
): Promise<Result<DepartmentRow>> {
  const updates: Database['public']['Tables']['departments']['Update'] = {};
  if (params.name !== undefined) {
    const trimmed = params.name.trim();
    if (!trimmed || trimmed.length > 80) {
      return { ok: false, error: 'El nombre del departamento debe tener entre 1 y 80 caracteres.' };
    }
    updates.name = trimmed;
  }
  if (params.color !== undefined) updates.color = params.color;
  if (params.sortOrder !== undefined) updates.sort_order = params.sortOrder;
  if (params.managerId !== undefined) updates.manager_id = params.managerId;

  let { data, error } = await supabase
    .from('departments')
    .update(updates)
    .eq('id', departmentId)
    .select(DEPARTMENT_FULL_SELECT)
    .single();

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('departments')
      .update(updates)
      .eq('id', departmentId)
      .select(DEPARTMENT_BASE_SELECT)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || !data) {
    return {
      ok: false,
      error: error?.message ?? 'No se pudo actualizar el departamento.',
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'UPDATE_ERROR'),
    };
  }

  return { ok: true, data };
}

export async function deleteDepartment(
  supabase: SupabaseClient<Database>,
  departmentId: string,
): Promise<Result<void>> {
  const { error } = await supabase.from('departments').delete().eq('id', departmentId);

  if (error) {
    return {
      ok: false,
      error: error.message ?? 'No se pudo eliminar el departamento.',
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error.code ?? 'DELETE_ERROR'),
    };
  }

  return { ok: true, data: undefined };
}

export async function ensureDefaultDepartments(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<DepartmentRow[]>> {
  const existing = await listOrgDepartments(supabase, organizationId);
  if (!existing.ok) return existing;
  if (existing.data.length > 0) return existing;

  const inserts = DEFAULT_DEPARTMENTS.map((dept) => ({
    organization_id: organizationId,
    name: dept.name,
    color: dept.color,
    sort_order: dept.sort_order,
  }));

  let { data, error } = await supabase
    .from('departments')
    .insert(inserts)
    .select(DEPARTMENT_FULL_SELECT);

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('departments')
      .insert(inserts)
      .select(DEPARTMENT_BASE_SELECT);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, data: [] };
    }
    return {
      ok: false,
      error: error.message ?? 'No se pudieron crear los departamentos por defecto.',
      code: error.code ?? 'INSERT_ERROR',
    };
  }

  return { ok: true, data: data ?? [] };
}

export async function listOrgEmployees(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  options?: { activeOnly?: boolean },
): Promise<Result<EmployeeRow[]>> {
  let query = supabase
    .from('employees')
    .select(EMPLOYEE_FULL_SELECT)
    .eq('organization_id', organizationId);

  if (options?.activeOnly === true) {
    query = query.eq('is_active', true);
  }

  let { data, error } = await query
    .order('is_active', { ascending: false })
    .order('full_name', { ascending: true });

  if (error && isMissingSchemaError(error)) {
    let fallbackQuery = supabase
      .from('employees')
      .select(EMPLOYEE_BASE_SELECT)
      .eq('organization_id', organizationId);
    if (options?.activeOnly === true) {
      fallbackQuery = fallbackQuery.eq('is_active', true);
    }
    const fallback = await fallbackQuery
      .order('is_active', { ascending: false })
      .order('full_name', { ascending: true });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, data: [] };
    }
    return {
      ok: false,
      error: 'No se pudieron cargar los empleados.',
      code: error.code ?? 'QUERY_ERROR',
    };
  }

  return { ok: true, data: data ?? [] };
}

export async function createEmployee(
  supabase: SupabaseClient<Database>,
  params: {
    organizationId: string;
    fullName: string;
    departmentId?: string | null;
    userId?: string | null;
    color?: string;
    legacyCalendarId?: string | null;
  },
): Promise<Result<EmployeeRow>> {
  const trimmedName = params.fullName.trim();
  if (!trimmedName || trimmedName.length > 120) {
    return { ok: false, error: 'El nombre del empleado debe tener entre 1 y 120 caracteres.' };
  }

  let legacyCalendarId = params.legacyCalendarId ?? null;
  const color = params.color ?? '#3B82F6';

  if (!legacyCalendarId) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: cal } = await supabase
        .from('calendars')
        .insert({
          user_id: user.id,
          organization_id: params.organizationId,
          name: trimmedName,
          category: 'work',
          color,
          is_visible: true,
        })
        .select('id')
        .single();
      if (cal?.id) {
        legacyCalendarId = cal.id;
      }
    }
  }

  let { data, error } = await supabase
    .from('employees')
    .insert({
      organization_id: params.organizationId,
      full_name: trimmedName,
      department_id: params.departmentId ?? null,
      user_id: params.userId ?? null,
      legacy_calendar_id: legacyCalendarId,
      color,
      is_active: true,
    })
    .select(EMPLOYEE_FULL_SELECT)
    .single();

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('employees')
      .insert({
        organization_id: params.organizationId,
        full_name: trimmedName,
        department_id: params.departmentId ?? null,
        user_id: params.userId ?? null,
        legacy_calendar_id: legacyCalendarId,
        color,
        is_active: true,
      })
      .select(EMPLOYEE_BASE_SELECT)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || !data) {
    return {
      ok: false,
      error: error?.message ?? 'No se pudo crear el empleado.',
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'INSERT_ERROR'),
    };
  }

  return { ok: true, data };
}

export async function updateEmployee(
  supabase: SupabaseClient<Database>,
  employeeId: string,
  params: {
    fullName?: string;
    departmentId?: string | null;
    userId?: string | null;
    color?: string;
    isActive?: boolean;
    legacyCalendarId?: string | null;
  },
): Promise<Result<EmployeeRow>> {
  const updates: Database['public']['Tables']['employees']['Update'] = {};
  if (params.fullName !== undefined) {
    const trimmed = params.fullName.trim();
    if (!trimmed || trimmed.length > 120) {
      return { ok: false, error: 'El nombre del empleado debe tener entre 1 y 120 caracteres.' };
    }
    updates.full_name = trimmed;
  }
  if (params.departmentId !== undefined) updates.department_id = params.departmentId;
  if (params.userId !== undefined) updates.user_id = params.userId;
  if (params.color !== undefined) updates.color = params.color;
  if (params.isActive !== undefined) updates.is_active = params.isActive;

  let { data, error } = await supabase
    .from('employees')
    .update(updates)
    .eq('id', employeeId)
    .select(EMPLOYEE_FULL_SELECT)
    .single();

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('employees')
      .update(updates)
      .eq('id', employeeId)
      .select(EMPLOYEE_BASE_SELECT)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || !data) {
    return {
      ok: false,
      error: error?.message ?? 'No se pudo actualizar el empleado.',
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'UPDATE_ERROR'),
    };
  }

  const calId = params.legacyCalendarId ?? data.legacy_calendar_id;
  if (calId && (params.fullName !== undefined || params.color !== undefined)) {
    const calUpdates: Database['public']['Tables']['calendars']['Update'] = {};
    if (updates.full_name !== undefined) calUpdates.name = updates.full_name;
    if (updates.color !== undefined) calUpdates.color = updates.color;
    await supabase.from('calendars').update(calUpdates).eq('id', calId);
  }

  return { ok: true, data };
}

export const linkEmployeeToMemberSchema = z.object({
  organizationId: z.string().uuid(),
  employeeId: z.string().uuid(),
  targetUserId: z.string().uuid(),
  allowReassign: z.boolean().optional().default(false),
  syncCalendarEvents: z.boolean().optional().default(true),
});

export type LinkEmployeeToMemberInput = z.infer<typeof linkEmployeeToMemberSchema>;

export interface LinkEmployeeToMemberResult {
  employee: EmployeeRow;
  syncedEventsCount: number;
}

/**
 * Vincula una ficha de empleado de `employees` con un miembro activo de `memberships`
 * dentro de la misma organización y sincroniza eventos huérfanos de su calendario heredado.
 */
export async function linkEmployeeToMember(
  supabase: SupabaseClient<Database>,
  input: LinkEmployeeToMemberInput,
): Promise<Result<LinkEmployeeToMemberResult>> {
  const parsed = linkEmployeeToMemberSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: 'Datos de vinculación inválidos.', code: 'VALIDATION_ERROR' };
  }

  const { organizationId, employeeId, targetUserId, allowReassign, syncCalendarEvents } =
    parsed.data;

  const { data: employee, error: empError } = await supabase
    .from('employees')
    .select(EMPLOYEE_FULL_SELECT)
    .eq('id', employeeId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (empError || !employee || !employee.is_active) {
    return {
      ok: false,
      error: 'No se encontró la ficha activa en esta organización.',
      code: 'EMPLOYEE_NOT_FOUND',
    };
  }

  if (employee.user_id !== null && employee.user_id !== targetUserId && !allowReassign) {
    return {
      ok: false,
      error: 'La ficha ya está vinculada a otro miembro.',
      code: 'ALREADY_LINKED',
    };
  }

  const { data: membership, error: memError } = await supabase
    .from('memberships')
    .select('id, status')
    .eq('organization_id', organizationId)
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (memError || !membership || (membership.status && membership.status !== 'active')) {
    return {
      ok: false,
      error: 'El usuario seleccionado no es un miembro activo de esta organización.',
      code: 'MEMBER_NOT_FOUND',
    };
  }

  const { data: duplicateEmp } = await supabase
    .from('employees')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('user_id', targetUserId)
    .eq('is_active', true)
    .neq('id', employeeId)
    .maybeSingle();

  if (duplicateEmp) {
    return {
      ok: false,
      error: 'Este miembro ya tiene otra ficha activa vinculada.',
      code: 'DUPLICATE_MEMBER_LINK',
    };
  }

  const { data: updatedEmployee, error: updateError } = await supabase
    .from('employees')
    .update({ user_id: targetUserId })
    .eq('id', employeeId)
    .eq('organization_id', organizationId)
    .select(EMPLOYEE_FULL_SELECT)
    .single();

  if (updateError || !updatedEmployee) {
    return {
      ok: false,
      error: updateError?.message ?? 'No se pudo vincular la ficha al miembro.',
      code: updateError?.code ?? 'UPDATE_ERROR',
    };
  }

  let syncedEventsCount = 0;
  if (syncCalendarEvents && updatedEmployee.legacy_calendar_id) {
    const { data: syncedRows } = await supabase
      .from('events')
      .update({
        employee_id: employeeId,
        department_id: updatedEmployee.department_id ?? null,
      })
      .eq('organization_id', organizationId)
      .eq('calendar_id', updatedEmployee.legacy_calendar_id)
      .is('employee_id', null)
      .select('id');

    syncedEventsCount = syncedRows?.length ?? 0;
  }

  return {
    ok: true,
    data: {
      employee: updatedEmployee,
      syncedEventsCount,
    },
  };
}

export const ACTIVE_ORG_COOKIE_NAME = 'daybook_active_org';

/**
 * Resuelve la organización activa del usuario a partir de una preferencia (cookie/query),
 * aplicando guardia anti-IDOR: solo acepta `preferredOrgId` si pertenece a `organizations`.
 */
export function resolveActiveOrganization(
  organizations: readonly OrganizationWithRole[],
  preferredOrgId?: string | null,
): OrganizationWithRole | null {
  if (organizations.length === 0) return null;
  if (preferredOrgId) {
    const matched = organizations.find((org) => org.id === preferredOrgId);
    if (matched) return matched;
  }
  return organizations[0] ?? null;
}
