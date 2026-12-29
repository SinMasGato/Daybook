import { describe, expect, it, vi } from 'vitest';
import { resolveMemberDisplayName } from '@/lib/services/hrService';
import {
  linkEmployeeToMember,
  linkEmployeeToMemberSchema,
} from '@/lib/services/organizationService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const EMP_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';

describe('resolveMemberDisplayName', () => {
  it('prioriza el nombre de la ficha activa sobre el prefijo del correo', () => {
    const result = resolveMemberDisplayName({
      member: {
        user_id: USER_ID,
        full_name: 'juan.perez',
        email: 'juan.perez@restaurante.es',
      },
      employees: [
        {
          id: EMP_ID,
          full_name: 'Juan Pérez',
          user_id: USER_ID,
          is_active: true,
        },
      ],
    });

    expect(result.primaryName).toBe('Juan Pérez');
    expect(result.secondaryLabel).toBe('juan.perez@restaurante.es');
    expect(result.linkedEmployee?.id).toBe(EMP_ID);
  });

  it('usa el nombre del miembro cuando no hay ficha vinculada', () => {
    const result = resolveMemberDisplayName({
      member: {
        user_id: USER_ID,
        full_name: 'María López',
        email: 'maria@restaurante.es',
      },
      employees: [],
    });

    expect(result.primaryName).toBe('María López');
    expect(result.linkedEmployee).toBeNull();
  });
});

describe('linkEmployeeToMemberSchema y linkEmployeeToMember', () => {
  it('valida el esquema Zod', () => {
    const ok = linkEmployeeToMemberSchema.safeParse({
      organizationId: ORG_ID,
      employeeId: EMP_ID,
      targetUserId: USER_ID,
    });
    expect(ok.success).toBe(true);

    const bad = linkEmployeeToMemberSchema.safeParse({
      organizationId: 'no-uuid',
      employeeId: EMP_ID,
      targetUserId: USER_ID,
    });
    expect(bad.success).toBe(false);
  });

  it('rechaza ALREADY_LINKED si la ficha ya pertenece a otro miembro y allowReassign es false', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: EMP_ID,
        organization_id: ORG_ID,
        user_id: OTHER_USER_ID,
        is_active: true,
      },
      error: null,
    });
    const supabase = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle,
      }),
    } as unknown as Parameters<typeof linkEmployeeToMember>[0];

    const res = await linkEmployeeToMember(supabase, {
      organizationId: ORG_ID,
      employeeId: EMP_ID,
      targetUserId: USER_ID,
      allowReassign: false,
      syncCalendarEvents: true,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('ALREADY_LINKED');
    }
  });
});
