import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  canManagerAccessDepartment,
  createOrganizationInvitation,
  deactivateOrganizationMember,
  getRolePermissions,
  redeemOrganizationInvitation,
} from '@/lib/services/hrService';
import {
  createInvitationSchema,
  deactivateMemberSchema,
  organizationPoliciesSchema,
} from '@/lib/validation/hr';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const DEPT_COCINA_ID = '22222222-2222-4222-8222-222222222222';
const DEPT_SALA_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '44444444-4444-4444-8444-444444444444';
const MEMBERSHIP_ID = '55555555-5555-4555-8555-555555555555';
const INVITE_ID = '66666666-6666-4666-8666-666666666666';

describe('getRolePermissions', () => {
  it('concede control total al propietario activo', () => {
    const perms = getRolePermissions('owner', 'active');
    expect(perms).toEqual({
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
    });
  });

  it('limita al encargado activo a su propio departamento sin políticas ni auditoría', () => {
    const perms = getRolePermissions('manager', 'active');
    expect(perms.canViewTeam).toBe(true);
    expect(perms.canManageAllDepartments).toBe(false);
    expect(perms.canManageOwnDepartmentOnly).toBe(true);
    expect(perms.canApproveOvertime).toBe(true);
    expect(perms.canInviteRoles).toBe(true);
    expect(perms.canManagePolicies).toBe(false);
    expect(perms.canChangeRoles).toBe(false);
    expect(perms.canOffboardMembers).toBe(false);
    expect(perms.canViewAuditLogs).toBe(false);
    expect(perms.isReadOnly).toBe(false);
  });

  it('restringe al empleado activo sin permisos de gestión', () => {
    const perms = getRolePermissions('employee', 'active');
    expect(perms.canViewTeam).toBe(false);
    expect(perms.canManageAllDepartments).toBe(false);
    expect(perms.canApproveOvertime).toBe(false);
    expect(perms.canInviteRoles).toBe(false);
    expect(perms.canViewAuditLogs).toBe(false);
    expect(perms.isReadOnly).toBe(false);
  });

  it('fuerza estrictamente solo lectura para gestoría (advisor)', () => {
    const perms = getRolePermissions('advisor', 'active');
    expect(perms.isReadOnly).toBe(true);
    expect(perms.canViewTeam).toBe(true);
    expect(perms.canViewAuditLogs).toBe(true);
    expect(perms.canManageAllDepartments).toBe(false);
    expect(perms.canManageOwnDepartmentOnly).toBe(false);
    expect(perms.canApproveOvertime).toBe(false);
    expect(perms.canManagePolicies).toBe(false);
    expect(perms.canChangeRoles).toBe(false);
    expect(perms.canOffboardMembers).toBe(false);
    expect(perms.canInviteRoles).toBe(false);
  });

  it('bloquea todos los permisos cuando la membresía está inactiva', () => {
    const perms = getRolePermissions('owner', 'inactive');
    expect(perms).toEqual({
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
    });
  });
});

describe('canManagerAccessDepartment', () => {
  it('permite al propietario acceder a cualquier departamento', () => {
    expect(canManagerAccessDepartment(null, DEPT_COCINA_ID, 'owner')).toBe(true);
    expect(canManagerAccessDepartment(DEPT_SALA_ID, DEPT_COCINA_ID, 'owner')).toBe(true);
    expect(canManagerAccessDepartment(null, null, 'owner')).toBe(true);
  });

  it('permite al encargado acceder únicamente a su propio departamento', () => {
    expect(canManagerAccessDepartment(DEPT_COCINA_ID, DEPT_COCINA_ID, 'manager')).toBe(true);
    expect(canManagerAccessDepartment(DEPT_COCINA_ID, DEPT_SALA_ID, 'manager')).toBe(false);
    expect(canManagerAccessDepartment(DEPT_COCINA_ID, null, 'manager')).toBe(false);
    expect(canManagerAccessDepartment(null, null, 'manager')).toBe(true);
  });

  it('deniega gestión de departamento a empleado y gestoría', () => {
    expect(canManagerAccessDepartment(DEPT_COCINA_ID, DEPT_COCINA_ID, 'employee')).toBe(false);
    expect(canManagerAccessDepartment(DEPT_COCINA_ID, DEPT_COCINA_ID, 'advisor')).toBe(false);
  });
});

describe('esquemas de validación HR (Zod)', () => {
  it('valida organizationPoliciesSchema dentro de los rangos permitidos', () => {
    expect(
      organizationPoliciesSchema.safeParse({
        min_rest_hours: 12,
        clock_grace_minutes: 10,
        overtime_alert_threshold_minutes: 900,
        require_manager_2fa: true,
      }).success,
    ).toBe(true);

    expect(
      organizationPoliciesSchema.safeParse({
        min_rest_hours: 6,
        clock_grace_minutes: 10,
        overtime_alert_threshold_minutes: 900,
        require_manager_2fa: true,
      }).success,
    ).toBe(false);

    expect(
      organizationPoliciesSchema.safeParse({
        min_rest_hours: 12,
        clock_grace_minutes: 90,
        overtime_alert_threshold_minutes: 900,
        require_manager_2fa: true,
      }).success,
    ).toBe(false);
  });

  it('valida createInvitationSchema con valores por defecto y rechaza email inválido', () => {
    const valid = createInvitationSchema.safeParse({
      organization_id: ORG_ID,
      invited_name: 'Lucía Pérez',
      invited_email: 'lucia@restaurante.es',
      role: 'employee',
      department_id: DEPT_COCINA_ID,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.weekly_contract_hours).toBe(40);
      expect(valid.data.expires_in_hours).toBe(48);
    }

    const invalid = createInvitationSchema.safeParse({
      organization_id: ORG_ID,
      invited_name: 'A',
      invited_email: 'correo-malo',
      role: 'employee',
    });
    expect(invalid.success).toBe(false);
  });

  it('valida deactivateMemberSchema exigiendo motivo de al menos 3 caracteres', () => {
    expect(
      deactivateMemberSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        reason: 'Fin de contrato temporal',
      }).success,
    ).toBe(true);

    expect(
      deactivateMemberSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        reason: 'ok',
      }).success,
    ).toBe(false);
  });
});

describe('flujos de hrService con mocks de Supabase', () => {
  it('createOrganizationInvitation inserta invitación y registra auditoría', async () => {
    const insertedRow = {
      id: INVITE_ID,
      organization_id: ORG_ID,
      code: 'DBK-ABC234',
      invited_name: 'Carlos Ruiz',
      invited_email: 'carlos@restaurante.es',
      role: 'employee' as const,
      department_id: DEPT_SALA_ID,
      job_title: 'Camarero',
      weekly_contract_hours: 30,
      expires_at: new Date(Date.now() + 48 * 3600_000).toISOString(),
      used_at: null,
      used_by: null,
      revoked_at: null,
      created_by: ACTOR_ID,
      created_at: new Date().toISOString(),
    };

    const auditInsert = vi.fn().mockResolvedValue({ error: null });
    const inviteSingle = vi.fn().mockResolvedValue({ data: insertedRow, error: null });
    const inviteSelect = vi.fn().mockReturnValue({ single: inviteSingle });
    const inviteInsert = vi.fn().mockReturnValue({ select: inviteSelect });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'organization_invitations') return { insert: inviteInsert };
        if (table === 'audit_logs') return { insert: auditInsert };
        throw new Error(`Tabla inesperada: ${table}`);
      }),
    } as unknown as SupabaseClient<Database>;

    const result = await createOrganizationInvitation(
      supabase,
      {
        organization_id: ORG_ID,
        invited_name: 'Carlos Ruiz',
        invited_email: 'CARLOS@Restaurante.es',
        role: 'employee',
        department_id: DEPT_SALA_ID,
        job_title: 'Camarero',
        weekly_contract_hours: 30,
      },
      ACTOR_ID,
    );

    expect(result.ok).toBe(true);
    expect(inviteInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: ORG_ID,
        invited_name: 'Carlos Ruiz',
        invited_email: 'carlos@restaurante.es',
        role: 'employee',
        department_id: DEPT_SALA_ID,
        created_by: ACTOR_ID,
      }),
    );
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'invitation_created',
        organization_id: ORG_ID,
        actor_id: ACTOR_ID,
        target_type: 'organization_invitation',
        target_id: INVITE_ID,
      }),
    );
  });

  it('redeemOrganizationInvitation normaliza código y maneja errores de caducidad/revocación', async () => {
    const orgRow = {
      id: ORG_ID,
      name: 'Bistro Norte',
      slug: 'bistro-norte',
      created_by: ACTOR_ID,
      created_at: new Date().toISOString(),
    };
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: orgRow, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'P0001', message: 'Esta invitación ha caducado' },
      })
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'P0001', message: 'Esta invitación ha sido revocada' },
      });

    const supabase = { rpc } as unknown as SupabaseClient<Database>;

    const emptyRes = await redeemOrganizationInvitation(supabase, '   ');
    expect(emptyRes.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();

    const okRes = await redeemOrganizationInvitation(supabase, ' dbk-abc234 ');
    expect(okRes.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('redeem_organization_invitation', { p_code: 'DBK-ABC234' });

    const expiredRes = await redeemOrganizationInvitation(supabase, 'DBK-EXP999');
    expect(expiredRes.ok).toBe(false);
    if (!expiredRes.ok) expect(expiredRes.error).toContain('caducado');

    const revokedRes = await redeemOrganizationInvitation(supabase, 'DBK-REV888');
    expect(revokedRes.ok).toBe(false);
    if (!revokedRes.ok) expect(revokedRes.error).toContain('revocada');
  });

  it('deactivateOrganizationMember valida motivo e invoca el RPC transaccional', async () => {
    const updatedMember = {
      id: MEMBERSHIP_ID,
      organization_id: ORG_ID,
      user_id: ACTOR_ID,
      role: 'employee' as const,
      status: 'inactive' as const,
      created_at: new Date().toISOString(),
    };
    const rpc = vi.fn().mockResolvedValue({ data: updatedMember, error: null });
    const supabase = { rpc } as unknown as SupabaseClient<Database>;

    const badRes = await deactivateOrganizationMember(supabase, MEMBERSHIP_ID, 'no');
    expect(badRes.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();

    const okRes = await deactivateOrganizationMember(
      supabase,
      MEMBERSHIP_ID,
      'Baja voluntaria del trabajador',
    );
    expect(okRes.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('deactivate_organization_member', {
      p_membership_id: MEMBERSHIP_ID,
      p_reason: 'Baja voluntaria del trabajador',
    });
  });
});
