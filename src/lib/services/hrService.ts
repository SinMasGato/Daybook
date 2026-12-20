import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, MembershipStatus, OrganizationRole } from '@/types/database';
import type { Result } from '@/lib/types/result';
import { recordAuditEvent } from '@/lib/services/auditService';
import {
  generateInviteCode,
  isMissingSchemaError,
  type MembershipRow,
  type OrganizationRow,
} from '@/lib/services/organizationService';
import {
  createInvitationSchema,
  deactivateMemberSchema,
  organizationPoliciesSchema,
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
  const { data: memberships, error: memError } = await supabase
    .from('memberships')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: true });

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
    .select('*')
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
    .select('*')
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
    .select('*')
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
  limit = 50,
): Promise<Result<AuditLogRow[]>> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const { data, error } = await supabase
    .from('audit_logs')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(safeLimit);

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
