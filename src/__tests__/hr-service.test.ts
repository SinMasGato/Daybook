import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  buildWhatsAppInviteUrl,
  canManagerAccessDepartment,
  classifyApprovalRequest,
  computeMemberOvertimeBalances,
  createOrganizationInvitation,
  deactivateOrganizationMember,
  filterApprovalsForActor,
  filterRosterMembers,
  formatRemainingExpiryEs,
  getInvitationStatus,
  getRolePermissions,
  isEmployeeOnlyView,
  redeemOrganizationInvitation,
  updateMemberHr,
  type MemberWithProfile,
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

describe('isEmployeeOnlyView', () => {
  const baseOrg = {
    id: ORG_ID,
    name: 'Restaurante Norte',
    slug: 'restaurante-norte',
    created_by: ACTOR_ID,
    created_at: '2026-01-01T00:00:00Z',
  };

  it('devuelve true solo cuando hay organizaciones y todas tienen rol employee', () => {
    expect(isEmployeeOnlyView([{ ...baseOrg, role: 'employee' }])).toBe(true);
    expect(
      isEmployeeOnlyView([
        { ...baseOrg, id: 'org-a', role: 'employee' },
        { ...baseOrg, id: 'org-b', role: 'employee' },
      ]),
    ).toBe(true);
  });

  it('devuelve false si no hay organizaciones o alguna tiene rol de gestión/gestoría', () => {
    expect(isEmployeeOnlyView([])).toBe(false);
    expect(isEmployeeOnlyView([{ ...baseOrg, role: 'owner' }])).toBe(false);
    expect(isEmployeeOnlyView([{ ...baseOrg, role: 'manager' }])).toBe(false);
    expect(isEmployeeOnlyView([{ ...baseOrg, role: 'advisor' }])).toBe(false);
    expect(
      isEmployeeOnlyView([
        { ...baseOrg, id: 'org-a', role: 'employee' },
        { ...baseOrg, id: 'org-b', role: 'manager' },
      ]),
    ).toBe(false);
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

  it('computeMemberOvertimeBalances suma ganadas, resta disfrutadas, ignora rechazadas y separa pendientes', () => {
    const balances = computeMemberOvertimeBalances([
      { user_id: 'u1', entry_type: 'earned', minutes: 120, status: 'approved' },
      { user_id: 'u1', entry_type: 'used', minutes: 30, status: 'approved' },
      { user_id: 'u1', entry_type: 'earned', minutes: 60, status: 'pending' },
      { user_id: 'u1', entry_type: 'earned', minutes: 90, status: 'rejected' },
      { user_id: 'u2', entry_type: 'used', minutes: 45, status: 'approved' },
    ]);

    expect(balances.get('u1')).toEqual({ netMinutes: 150, pendingMinutes: 60 });
    expect(balances.get('u2')).toEqual({ netMinutes: -45, pendingMinutes: 0 });
  });

  it('filterRosterMembers filtra por búsqueda, departamento y bajas históricas', () => {
    const members: MemberWithProfile[] = [
      {
        id: 'm1',
        organization_id: ORG_ID,
        user_id: 'u1',
        role: 'manager',
        department_id: DEPT_COCINA_ID,
        job_title: 'Jefe de cocina',
        weekly_contract_hours: 40,
        status: 'active',
        created_at: '2026-01-01T00:00:00Z',
        full_name: 'Elena Vargas',
        email: 'elena@bistro.es',
        phone: null,
      },
      {
        id: 'm2',
        organization_id: ORG_ID,
        user_id: 'u2',
        role: 'employee',
        department_id: DEPT_SALA_ID,
        job_title: 'Camarero',
        weekly_contract_hours: 30,
        status: 'inactive',
        created_at: '2026-01-02T00:00:00Z',
        full_name: 'Pedro Soto',
        email: 'pedro@bistro.es',
        phone: null,
      },
      {
        id: 'm3',
        organization_id: ORG_ID,
        user_id: 'u3',
        role: 'advisor',
        department_id: null,
        job_title: 'Asesor laboral',
        weekly_contract_hours: 10,
        status: 'active',
        created_at: '2026-01-03T00:00:00Z',
        full_name: 'Gestoría Norte',
        email: 'fiscal@asesoria.es',
        phone: null,
      },
    ];

    expect(
      filterRosterMembers(members, { search: '', departmentId: 'all', showInactive: false }).map(
        (m) => m.id,
      ),
    ).toEqual(['m1', 'm3']);

    expect(
      filterRosterMembers(members, { search: '', departmentId: 'all', showInactive: true }).map(
        (m) => m.id,
      ),
    ).toEqual(['m1', 'm2', 'm3']);

    expect(
      filterRosterMembers(members, {
        search: 'cocina',
        departmentId: DEPT_COCINA_ID,
        showInactive: false,
      }).map((m) => m.id),
    ).toEqual(['m1']);

    expect(
      filterRosterMembers(members, { search: '', departmentId: 'none', showInactive: false }).map(
        (m) => m.id,
      ),
    ).toEqual(['m3']);
  });

  it('updateMemberHr valida con Zod, sincroniza employees y registra auditoría', async () => {
    const updatedRow = {
      id: MEMBERSHIP_ID,
      organization_id: ORG_ID,
      user_id: ACTOR_ID,
      role: 'manager' as const,
      department_id: DEPT_COCINA_ID,
      job_title: 'Jefe de partida',
      weekly_contract_hours: 38,
      status: 'active' as const,
      created_at: '2026-01-01T00:00:00Z',
    };

    const single = vi.fn().mockResolvedValue({ data: updatedRow, error: null });
    const select = vi.fn().mockReturnValue({ single });
    const memEq2 = vi.fn().mockReturnValue({ select });
    const memEq1 = vi.fn().mockReturnValue({ eq: memEq2 });
    const memUpdate = vi.fn().mockReturnValue({ eq: memEq1 });

    const empEq2 = vi.fn().mockResolvedValue({ error: null });
    const empEq1 = vi.fn().mockReturnValue({ eq: empEq2 });
    const empUpdate = vi.fn().mockReturnValue({ eq: empEq1 });

    const auditInsert = vi.fn().mockResolvedValue({ error: null });

    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'memberships') return { update: memUpdate };
        if (table === 'employees') return { update: empUpdate };
        if (table === 'audit_logs') return { insert: auditInsert };
        throw new Error(`Tabla inesperada: ${table}`);
      }),
    } as unknown as SupabaseClient<Database>;

    const invalidRes = await updateMemberHr(supabase, {
      membershipId: MEMBERSHIP_ID,
      organizationId: ORG_ID,
      actorId: ACTOR_ID,
      userId: ACTOR_ID,
      weekly_contract_hours: 120,
    });
    expect(invalidRes.ok).toBe(false);
    expect(memUpdate).not.toHaveBeenCalled();

    const okRes = await updateMemberHr(supabase, {
      membershipId: MEMBERSHIP_ID,
      organizationId: ORG_ID,
      actorId: ACTOR_ID,
      userId: ACTOR_ID,
      department_id: DEPT_COCINA_ID,
      job_title: 'Jefe de partida',
      weekly_contract_hours: 38,
      role: 'manager',
    });

    expect(okRes.ok).toBe(true);
    expect(empUpdate).toHaveBeenCalledWith({ department_id: DEPT_COCINA_ID });
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'member_updated',
        organization_id: ORG_ID,
        actor_id: ACTOR_ID,
        target_type: 'membership',
        target_id: MEMBERSHIP_ID,
      }),
    );
  });

  it('getInvitationStatus y formatRemainingExpiryEs clasifican correctamente cada estado', () => {
    const now = Date.parse('2026-12-20T12:00:00.000Z');
    const in47h = new Date(now + 47 * 3600_000).toISOString();
    const in35m = new Date(now + 35 * 60_000).toISOString();
    const past = new Date(now - 60_000).toISOString();

    expect(getInvitationStatus({ used_at: null, revoked_at: null, expires_at: in47h }, now)).toBe(
      'pending',
    );
    expect(
      getInvitationStatus({ used_at: '2026-12-20T10:00:00Z', revoked_at: null, expires_at: in47h }, now),
    ).toBe('used');
    expect(
      getInvitationStatus({ used_at: null, revoked_at: '2026-12-20T10:00:00Z', expires_at: in47h }, now),
    ).toBe('revoked');
    expect(getInvitationStatus({ used_at: null, revoked_at: null, expires_at: past }, now)).toBe(
      'expired',
    );

    expect(formatRemainingExpiryEs(in47h, now)).toBe('Caduca en 47h');
    expect(formatRemainingExpiryEs(in35m, now)).toBe('Caduca en 35m');
    expect(formatRemainingExpiryEs(past, now)).toBe('Caducada');
  });

  it('buildWhatsAppInviteUrl codifica el nombre del local, invitado y código DBK', () => {
    const url = buildWhatsAppInviteUrl({
      organizationName: 'Bistró Central',
      invitedName: 'Ana Pérez',
      code: 'DBK-XYZ789',
      appUrl: 'https://daybook.app/team',
    });

    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    const decoded = decodeURIComponent(url.replace('https://wa.me/?text=', ''));
    expect(decoded).toContain('Bistró Central');
    expect(decoded).toContain('Ana Pérez');
    expect(decoded).toContain('DBK-XYZ789');
    expect(decoded).toContain('https://daybook.app/team?code=DBK-XYZ789');
  });

  it('classifyApprovalRequest y filterApprovalsForActor separan tipos y aíslan por departamento', () => {
    expect(classifyApprovalRequest({ entry_type: 'earned', notes: 'Cierre de caja' })).toBe(
      'overtime',
    );
    expect(classifyApprovalRequest({ entry_type: 'used', notes: 'Día personal' })).toBe('time_off');
    expect(
      classifyApprovalRequest({ entry_type: 'earned', notes: 'Solicitud cambio de turno domingo' }),
    ).toBe('shift_change');

    const entries = [
      {
        id: 'e1',
        user_id: 'u-cocina',
        event_id: null,
        entry_date: '2026-12-20',
        entry_type: 'earned' as const,
        minutes: 60,
        notes: 'Extra',
        created_at: '2026-12-20T10:00:00Z',
        status: 'pending' as const,
      },
      {
        id: 'e2',
        user_id: 'u-sala',
        event_id: null,
        entry_date: '2026-12-20',
        entry_type: 'used' as const,
        minutes: 120,
        notes: 'Libre',
        created_at: '2026-12-20T10:00:00Z',
        status: 'pending' as const,
      },
    ];
    const deptMap = new Map<string, string | null>([
      ['u-cocina', DEPT_COCINA_ID],
      ['u-sala', DEPT_SALA_ID],
    ]);

    expect(
      filterApprovalsForActor({
        entries,
        memberDeptByUserId: deptMap,
        actorRole: 'owner',
        actorDepartmentId: null,
      }).map((e) => e.id),
    ).toEqual(['e1', 'e2']);

    expect(
      filterApprovalsForActor({
        entries,
        memberDeptByUserId: deptMap,
        actorRole: 'manager',
        actorDepartmentId: DEPT_COCINA_ID,
      }).map((e) => e.id),
    ).toEqual(['e1']);

    expect(
      filterApprovalsForActor({
        entries,
        memberDeptByUserId: deptMap,
        actorRole: 'advisor',
        actorDepartmentId: null,
      }),
    ).toEqual([]);

    expect(
      filterApprovalsForActor({
        entries,
        memberDeptByUserId: deptMap,
        actorRole: 'employee',
        actorDepartmentId: DEPT_COCINA_ID,
      }),
    ).toEqual([]);
  });
});
