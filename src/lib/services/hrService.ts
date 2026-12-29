import { normalizeRosterKey } from '@/lib/rosterMatching';
import type { RosterEmployeeCandidate } from '@/lib/services/scheduleService';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, MembershipStatus, OrganizationRole } from '@/types/database';
import type { Result } from '@/lib/types/result';
import { recordAuditEvent } from '@/lib/services/auditService';
import {
  MEMBERSHIP_BASE_SELECT,
  MEMBERSHIP_FULL_SELECT,
  ORG_FULL_SELECT,
  generateInviteCode,
  isMissingSchemaError,
  type MembershipRow,
  type OrganizationRow,
  type OrganizationWithRole,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';

const PROFILE_SELECT = 'id, full_name, email, phone, created_at, updated_at';
const ORG_INVITATION_SELECT =
  'id, organization_id, code, invited_name, invited_email, role, department_id, job_title, weekly_contract_hours, expires_at, used_at, used_by, revoked_at, created_by, created_at';
const AUDIT_LOG_FULL_SELECT =
  'id, organization_id, actor_id, action, entity_type, entity_id, target_type, target_id, metadata, created_at';
const AUDIT_LOG_BASE_SELECT =
  'id, organization_id, actor_id, action, entity_type, entity_id, metadata, created_at';
import {
  createInvitationSchema,
  deactivateMemberSchema,
  organizationPoliciesSchema,
  updateMemberHrSchema,
  type CreateInvitationInput,
  type OrganizationPoliciesInput,
} from '@/lib/validation/hr';

export type ProfileRow = Database['public']['Tables']['profiles']['Row'];
export type OrganizationInvitationRow =
  Database['public']['Tables']['organization_invitations']['Row'];
export type AuditLogRow = Database['public']['Tables']['audit_logs']['Row'];

export interface RolePermissions {
  canViewTeam: boolean;
  canManageAllDepartments: boolean;
  canManageOwnDepartmentOnly: boolean;
  canApproveOvertime: boolean;
  canManagePolicies: boolean;
  canChangeRoles: boolean;
  canOffboardMembers: boolean;
  canInviteRoles: boolean;
  canViewAuditLogs: boolean;
  isReadOnly: boolean;
}

export interface MemberWithProfile extends MembershipRow {
  full_name: string;
  email: string | null;
  phone: string | null;
}

/**
 * Devuelve true cuando el usuario pertenece al menos a una organización
 * y en todas ellas tiene modo empresa ('company') con rol estrictamente 'employee'.
 * En un 'coworker_group' los miembros sí acceden al cuadrante compartido y a "Compañeros".
 */
export function isEmployeeOnlyView(organizations: OrganizationWithRole[]): boolean {
  return (
    organizations.length > 0 &&
    organizations.every((org) => (org.mode ?? 'company') === 'company' && org.role === 'employee')
  );
}

/**
 * Calcula los permisos efectivos según el rol y estado de la membresía.
 * Cualquier usuario inactivo queda bloqueado y el rol 'advisor' es estrictamente de solo lectura.
 */
export function getRolePermissions(
  role: OrganizationRole,
  status: MembershipStatus = 'active',
): RolePermissions {
  if (status !== 'active') {
    return {
      canViewTeam: false,
      canManageAllDepartments: false,
      canManageOwnDepartmentOnly: false,
      canApproveOvertime: false,
      canManagePolicies: false,
      canChangeRoles: false,
      canOffboardMembers: false,
      canInviteRoles: false,
      canViewAuditLogs: false,
      isReadOnly: true,
    };
  }

  switch (role) {
    case 'owner':
      return {
        canViewTeam: true,
        canManageAllDepartments: true,
        canManageOwnDepartmentOnly: false,
        canApproveOvertime: true,
        canManagePolicies: true,
        canChangeRoles: true,
        canOffboardMembers: true,
        canInviteRoles: true,
        canViewAuditLogs: true,
        isReadOnly: false,
      };
    case 'manager':
      return {
        canViewTeam: true,
        canManageAllDepartments: false,
        canManageOwnDepartmentOnly: true,
        canApproveOvertime: true,
        canManagePolicies: false,
        canChangeRoles: false,
        canOffboardMembers: false,
        canInviteRoles: true,
        canViewAuditLogs: false,
        isReadOnly: false,
      };
    case 'advisor':
      return {
        canViewTeam: true,
        canManageAllDepartments: false,
        canManageOwnDepartmentOnly: false,
        canApproveOvertime: false,
        canManagePolicies: false,
        canChangeRoles: false,
        canOffboardMembers: false,
        canInviteRoles: false,
        canViewAuditLogs: true,
        isReadOnly: true,
      };
    case 'employee':
    default:
      return {
        canViewTeam: false,
        canManageAllDepartments: false,
        canManageOwnDepartmentOnly: false,
        canApproveOvertime: false,
        canManagePolicies: false,
        canChangeRoles: false,
        canOffboardMembers: false,
        canInviteRoles: false,
        canViewAuditLogs: false,
        isReadOnly: false,
      };
  }
}

/**
 * Comprueba si un responsable puede actuar sobre un departamento concreto.
 * Un propietario accede a todos los departamentos; un encargado solo al suyo.
 */
export function canManagerAccessDepartment(
  managerDeptId: string | null,
  targetDeptId: string | null,
  role: OrganizationRole,
): boolean {
  if (role === 'owner') return true;
  if (role !== 'manager') return false;
  if (managerDeptId === null) return targetDeptId === null;
  return managerDeptId === targetDeptId;
}

/**
 * Lista los miembros de una empresa enriquecidos con su perfil (nombre, correo y teléfono reales).
 */
export async function listOrgMembersWithProfiles(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<MemberWithProfile[]>> {
  let { data: memberships, error: memError } = await supabase
    .from('memberships')
    .select(MEMBERSHIP_FULL_SELECT)
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });

  if (memError && isMissingSchemaError(memError)) {
    const fallback = await supabase
      .from('memberships')
      .select(MEMBERSHIP_BASE_SELECT)
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: true });
    memberships = fallback.data as typeof memberships;
    memError = fallback.error;
  }

  if (memError) {
    return {
      ok: false,
      error: memError.message ?? 'No se pudieron cargar los miembros del equipo.',
      code: isMissingSchemaError(memError) ? 'MISSING_SCHEMA' : (memError.code ?? 'QUERY_ERROR'),
    };
  }

  const rows = memberships ?? [];
  if (rows.length === 0) {
    return { ok: true, data: [] };
  }

  const userIds = Array.from(new Set(rows.map((m) => m.user_id)));
  const profileMap = new Map<string, ProfileRow>();

  const { data: profiles, error: profError } = await supabase
    .from('profiles')
    .select(PROFILE_SELECT)
    .in('id', userIds);

  if (!profError && profiles) {
    for (const p of profiles) {
      profileMap.set(p.id, p);
    }
  } else if (profError && !isMissingSchemaError(profError)) {
    return {
      ok: false,
      error: profError.message ?? 'No se pudieron cargar los perfiles del equipo.',
      code: profError.code ?? 'QUERY_ERROR',
    };
  }

  const enriched: MemberWithProfile[] = rows.map((m) => {
    const profile = profileMap.get(m.user_id);
    return {
      ...m,
      full_name: profile?.full_name?.trim() || 'Sin nombre',
      email: profile?.email ?? null,
      phone: profile?.phone ?? null,
    };
  });

  return { ok: true, data: enriched };
}

/**
 * Actualiza las políticas laborales de la organización y registra el cambio en auditoría.
 */
export async function updateOrganizationPolicies(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  input: OrganizationPoliciesInput,
  actorId: string,
): Promise<Result<OrganizationRow>> {
  const parsed = organizationPoliciesSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Las políticas indicadas no son válidas.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase
    .from('organizations')
    .update({
      min_rest_hours: parsed.data.min_rest_hours,
      clock_grace_minutes: parsed.data.clock_grace_minutes,
      overtime_alert_threshold_minutes: parsed.data.overtime_alert_threshold_minutes,
      require_manager_2fa: parsed.data.require_manager_2fa,
    })
    .eq('id', organizationId)
    .select(ORG_FULL_SELECT)
    .single();

  if (error || !data) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'Falta aplicar la migración 010 de RRHH para guardar las políticas de empresa.'
        : (error?.message ?? 'No se pudieron actualizar las políticas de la empresa.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'UPDATE_ERROR'),
    };
  }

  await recordAuditEvent(supabase, {
    organizationId,
    actorId,
    action: 'organization_policies_updated',
    entityType: 'organization',
    entityId: organizationId,
    targetType: 'organization',
    targetId: organizationId,
    metadata: parsed.data,
  });

  return { ok: true, data };
}

/**
 * Crea una invitación con pre-alta y caducidad configurable (por defecto 48 horas).
 */
export async function createOrganizationInvitation(
  supabase: SupabaseClient<Database>,
  input: CreateInvitationInput,
  actorId: string,
): Promise<Result<OrganizationInvitationRow>> {
  const parsed = createInvitationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Los datos de la invitación no son válidos.',
      code: 'VALIDATION_ERROR',
    };
  }

  const code = generateInviteCode();
  const expiresAt = new Date(Date.now() + parsed.data.expires_in_hours * 3600_000).toISOString();
  const normalizedEmail = parsed.data.invited_email?.trim().toLowerCase() || null;

  const { data, error } = await supabase
    .from('organization_invitations')
    .insert({
      organization_id: parsed.data.organization_id,
      code,
      invited_name: parsed.data.invited_name,
      invited_email: normalizedEmail,
      role: parsed.data.role,
      department_id: parsed.data.department_id ?? null,
      job_title: parsed.data.job_title ?? null,
      weekly_contract_hours: parsed.data.weekly_contract_hours,
      expires_at: expiresAt,
      created_by: actorId,
    })
    .select(ORG_INVITATION_SELECT)
    .single();

  if (error || !data) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'Falta aplicar la migración 010 de RRHH para crear invitaciones avanzadas.'
        : (error?.message ?? 'No se pudo crear la invitación.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'INSERT_ERROR'),
    };
  }

  await recordAuditEvent(supabase, {
    organizationId: parsed.data.organization_id,
    actorId,
    action: 'invitation_created',
    entityType: 'organization_invitation',
    entityId: data.id,
    targetType: 'organization_invitation',
    targetId: data.id,
    metadata: {
      code: data.code,
      role: data.role,
      department_id: data.department_id,
      expires_at: data.expires_at,
    },
  });

  return { ok: true, data };
}

/**
 * Revoca una invitación pendiente marcando revoked_at y registrando auditoría.
 */
export async function revokeOrganizationInvitation(
  supabase: SupabaseClient<Database>,
  invitationId: string,
  organizationId: string,
  actorId: string,
): Promise<Result<void>> {
  const { error } = await supabase
    .from('organization_invitations')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', invitationId)
    .eq('organization_id', organizationId);

  if (error) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'Falta aplicar la migración 010 de RRHH para revocar invitaciones.'
        : (error.message ?? 'No se pudo revocar la invitación.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error.code ?? 'UPDATE_ERROR'),
    };
  }

  await recordAuditEvent(supabase, {
    organizationId,
    actorId,
    action: 'invitation_revoked',
    entityType: 'organization_invitation',
    entityId: invitationId,
    targetType: 'organization_invitation',
    targetId: invitationId,
  });

  return { ok: true, data: undefined };
}

/**
 * Canjea un código de invitación mediante el RPC atómico redeem_organization_invitation.
 */
export async function redeemOrganizationInvitation(
  supabase: SupabaseClient<Database>,
  code: string,
): Promise<Result<OrganizationRow>> {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) {
    return {
      ok: false,
      error: 'Introduce un código de invitación válido.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase.rpc('redeem_organization_invitation', {
    p_code: normalizedCode,
  });

  if (error || !data) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'Falta aplicar la migración 010 de RRHH para canjear invitaciones avanzadas.'
        : (error?.message ?? 'El código de invitación no es válido o ha caducado.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'RPC_ERROR'),
    };
  }

  return { ok: true, data };
}

/**
 * Da de baja lógica a un miembro de la organización conservando su histórico legal de 4 años.
 */
export async function deactivateOrganizationMember(
  supabase: SupabaseClient<Database>,
  membershipId: string,
  reason: string,
): Promise<Result<MembershipRow>> {
  const parsed = deactivateMemberSchema.safeParse({ membership_id: membershipId, reason });
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Los datos de baja no son válidos.',
      code: 'VALIDATION_ERROR',
    };
  }

  const { data, error } = await supabase.rpc('deactivate_organization_member', {
    p_membership_id: parsed.data.membership_id,
    p_reason: parsed.data.reason,
  });

  if (error || !data) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'Falta aplicar la migración 010 de RRHH para dar de baja miembros.'
        : (error?.message ?? 'No se pudo dar de baja al miembro.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'RPC_ERROR'),
    };
  }

  return { ok: true, data };
}

/**
 * Obtiene los registros recientes de auditoría de una organización (solo owner y advisor).
 */
export async function listOrgAuditLogs(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 100,
): Promise<Result<AuditLogRow[]>> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
  let { data, error } = await supabase
    .from('audit_logs')
    .select(AUDIT_LOG_FULL_SELECT)
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('audit_logs')
      .select(AUDIT_LOG_BASE_SELECT)
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, data: [] };
    }
    return {
      ok: false,
      error: error.message ?? 'No se pudo cargar el registro de auditoría.',
      code: error.code ?? 'QUERY_ERROR',
    };
  }

  return { ok: true, data: data ?? [] };
}

/**
 * Calcula el saldo neto de horas extras y los minutos pendientes por usuario.
 * Ignora entradas rechazadas y separa el acumulado pendiente del saldo neto.
 */
export function computeMemberOvertimeBalances(
  entries: Array<{
    user_id: string;
    entry_type: 'earned' | 'used';
    minutes: number;
    status?: string;
  }>,
): Map<string, { netMinutes: number; pendingMinutes: number }> {
  const balances = new Map<string, { netMinutes: number; pendingMinutes: number }>();

  for (const entry of entries) {
    if (entry.status === 'rejected') continue;
    const current = balances.get(entry.user_id) ?? { netMinutes: 0, pendingMinutes: 0 };
    const signedMinutes = entry.entry_type === 'earned' ? entry.minutes : -entry.minutes;
    current.netMinutes += signedMinutes;
    if (entry.status === 'pending') {
      current.pendingMinutes += entry.minutes;
    }
    balances.set(entry.user_id, current);
  }

  return balances;
}

/**
 * Filtra la plantilla por búsqueda (nombre, correo o puesto), departamento y bajas históricas.
 */
export function filterRosterMembers(
  members: MemberWithProfile[],
  filters: { search: string; departmentId: string; showInactive: boolean },
): MemberWithProfile[] {
  const query = filters.search.trim().toLowerCase();

  return members.filter((member) => {
    const status = member.status ?? 'active';
    if (!filters.showInactive && status === 'inactive') {
      return false;
    }

    if (filters.departmentId === 'none' && member.department_id) {
      return false;
    }
    if (
      filters.departmentId !== 'all' &&
      filters.departmentId !== 'none' &&
      member.department_id !== filters.departmentId
    ) {
      return false;
    }

    if (!query) return true;
    const nameMatch = member.full_name.toLowerCase().includes(query);
    const emailMatch = (member.email ?? '').toLowerCase().includes(query);
    const titleMatch = (member.job_title ?? '').toLowerCase().includes(query);
    return nameMatch || emailMatch || titleMatch;
  });
}

/**
 * Actualiza los datos RRHH de una membresía, sincroniza employees.department_id y audita el cambio.
 */
export async function updateMemberHr(
  supabase: SupabaseClient<Database>,
  params: {
    membershipId: string;
    organizationId: string;
    actorId: string;
    userId: string;
    department_id?: string | null;
    job_title?: string | null;
    weekly_contract_hours?: number;
    role?: OrganizationRole;
  },
): Promise<Result<MembershipRow>> {
  const parsed = updateMemberHrSchema.safeParse({
    department_id: params.department_id,
    job_title: params.job_title,
    weekly_contract_hours: params.weekly_contract_hours,
    role: params.role,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Los datos del empleado no son válidos.',
      code: 'VALIDATION_ERROR',
    };
  }

  const updates: Database['public']['Tables']['memberships']['Update'] = {};
  if (parsed.data.department_id !== undefined) updates.department_id = parsed.data.department_id;
  if (parsed.data.job_title !== undefined) updates.job_title = parsed.data.job_title || null;
  if (parsed.data.weekly_contract_hours !== undefined) {
    updates.weekly_contract_hours = parsed.data.weekly_contract_hours;
  }
  if (parsed.data.role !== undefined) updates.role = parsed.data.role;

  const { data, error } = await supabase
    .from('memberships')
    .update(updates)
    .eq('id', params.membershipId)
    .eq('organization_id', params.organizationId)
    .select(MEMBERSHIP_FULL_SELECT)
    .single();

  if (error || !data) {
    return {
      ok: false,
      error: isMissingSchemaError(error)
        ? 'Falta aplicar la migración 010 de RRHH para actualizar la ficha.'
        : (error?.message ?? 'No se pudo actualizar la ficha del empleado.'),
      code: isMissingSchemaError(error) ? 'MISSING_SCHEMA' : (error?.code ?? 'UPDATE_ERROR'),
    };
  }

  if (parsed.data.department_id !== undefined) {
    await supabase
      .from('employees')
      .update({ department_id: parsed.data.department_id })
      .eq('organization_id', params.organizationId)
      .eq('user_id', params.userId);
  }

  await recordAuditEvent(supabase, {
    organizationId: params.organizationId,
    actorId: params.actorId,
    action: 'member_updated',
    entityType: 'membership',
    entityId: params.membershipId,
    targetType: 'membership',
    targetId: params.membershipId,
    metadata: {
      target_user_id: params.userId,
      ...updates,
    },
  });

  return { ok: true, data };
}

/**
 * Lista todas las invitaciones recientes (pendientes, usadas, caducadas y revocadas) con fallback seguro.
 */
export async function listOrgInvitations(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<Result<OrganizationInvitationRow[]>> {
  const { data, error } = await supabase
    .from('organization_invitations')
    .select(ORG_INVITATION_SELECT)
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, data: [] };
    }
    return {
      ok: false,
      error: error.message ?? 'No se pudieron cargar las invitaciones.',
      code: error.code ?? 'QUERY_ERROR',
    };
  }

  return { ok: true, data: data ?? [] };
}

export type InvitationStatus = 'pending' | 'used' | 'expired' | 'revoked';

/**
 * Calcula el estado actual de una invitación según sus marcas de uso, revocación y caducidad.
 */
export function getInvitationStatus(
  inv: Pick<OrganizationInvitationRow, 'used_at' | 'revoked_at' | 'expires_at'>,
  nowMs = Date.now(),
): InvitationStatus {
  if (inv.revoked_at) return 'revoked';
  if (inv.used_at) return 'used';
  const expiresMs = Date.parse(inv.expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return 'expired';
  return 'pending';
}

/**
 * Formatea el tiempo restante hasta que caduque una invitación en español.
 */
export function formatRemainingExpiryEs(expiresAtIso: string, nowMs = Date.now()): string {
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return 'Caducada';

  const diffMinutes = Math.ceil((expiresMs - nowMs) / 60_000);
  if (diffMinutes < 60) {
    return `Caduca en ${diffMinutes}m`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  return `Caduca en ${diffHours}h`;
}

/**
 * Construye un enlace seguro de WhatsApp con el mensaje de invitación (sin datos sensibles).
 */
export function buildWhatsAppInviteUrl(params: {
  organizationName: string;
  invitedName: string;
  code: string;
  appUrl?: string;
}): string {
  const baseUrl = params.appUrl?.trim() ?? '';
  const codeQuery = `code=${encodeURIComponent(params.code)}`;
  const urlWithCode = baseUrl
    ? baseUrl.includes('code=')
      ? baseUrl
      : `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}${codeQuery}`
    : '';
  const link = urlWithCode ? `\nEnlace: ${urlWithCode}` : '';
  const text = `Hola ${params.invitedName}, te invitamos a unirte a ${params.organizationName} en Daybook.${link}\nEntra en Equipo -> Unirse con código e introduce: ${params.code}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export type ApprovalRequestKind = 'overtime' | 'time_off' | 'shift_change';

/**
 * Clasifica una solicitud en horas extras, día libre o cambio de turno según tipo y nota.
 */
export function classifyApprovalRequest(
  entry: Pick<OvertimeEntryRow, 'entry_type' | 'notes'>,
): ApprovalRequestKind {
  const normalizedNotes = (entry.notes ?? '').toLowerCase();
  if (normalizedNotes.includes('cambio de turno')) {
    return 'shift_change';
  }
  if (entry.entry_type === 'used') {
    return 'time_off';
  }
  return 'overtime';
}

/**
 * Filtra las solicitudes visibles para el usuario según su rol y departamento.
 * Un encargado con departamento asignado solo ve solicitudes de su propio equipo.
 */
export function filterApprovalsForActor(params: {
  entries: OvertimeEntryRow[];
  memberDeptByUserId: Map<string, string | null>;
  actorRole: OrganizationRole;
  actorDepartmentId: string | null;
}): OvertimeEntryRow[] {
  if (params.actorRole === 'owner') {
    return params.entries;
  }
  if (params.actorRole === 'manager') {
    if (params.actorDepartmentId === null) {
      return params.entries;
    }
    return params.entries.filter(
      (entry) => params.memberDeptByUserId.get(entry.user_id) === params.actorDepartmentId,
    );
  }
  return [];
}

export interface ResolvedMemberDisplayName {
  primaryName: string;
  secondaryLabel: string | null;
  linkedEmployee: (RosterEmployeeCandidate & { user_id?: string | null }) | null;
}

/**
 * Prioriza el nombre operativo de la ficha activa de `employees` sobre
 * nombres genéricos o derivados del prefijo de correo electrónico.
 */
export function resolveMemberDisplayName(params: {
  member: Pick<MemberWithProfile, 'user_id' | 'full_name' | 'email'>;
  employees: Array<RosterEmployeeCandidate & { user_id?: string | null }>;
  rosterName?: string | null;
}): ResolvedMemberDisplayName {
  const { member, employees, rosterName } = params;
  const activeEmployees = employees.filter((emp) => emp.is_active !== false);

  let linkedEmployee =
    activeEmployees.find((emp) => emp.user_id === member.user_id) ?? null;

  if (!linkedEmployee && rosterName && rosterName.trim().length > 0) {
    const normalizedRoster = normalizeRosterKey(rosterName);
    linkedEmployee =
      activeEmployees.find(
        (emp) => normalizeRosterKey(emp.full_name) === normalizedRoster,
      ) ?? null;
  }

  const rawMemberName = (member.full_name ?? '').trim();
  const emailPrefix = (member.email ?? '').split('@')[0]?.trim() ?? '';
  const isGenericOrEmailDerived =
    rawMemberName.length === 0 ||
    normalizeRosterKey(rawMemberName) === normalizeRosterKey('Sin nombre') ||
    (emailPrefix.length > 0 &&
      normalizeRosterKey(rawMemberName) === normalizeRosterKey(emailPrefix));

  if (linkedEmployee && linkedEmployee.full_name.trim().length > 0) {
    const primaryName =
      isGenericOrEmailDerived ||
      normalizeRosterKey(rawMemberName) !== normalizeRosterKey(linkedEmployee.full_name)
        ? linkedEmployee.full_name.trim()
        : rawMemberName;
    return {
      primaryName,
      secondaryLabel: member.email ?? null,
      linkedEmployee,
    };
  }

  return {
    primaryName: rawMemberName || 'Sin nombre',
    secondaryLabel: member.email ?? null,
    linkedEmployee: null,
  };
}
