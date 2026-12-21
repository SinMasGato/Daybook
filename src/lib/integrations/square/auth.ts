import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import type { OrganizationRole } from '@/types/database';

export interface OrgAdminAuthResult {
  ok: true;
  userId: string;
  role: OrganizationRole;
  supabase: Awaited<ReturnType<typeof createClient>>;
}

export interface OrgAdminAuthError {
  ok: false;
  response: NextResponse;
}

/**
 * Exige sesión autenticada real (`getUser()`), verificación MFA `aal2`
 * y membresía activa en la organización con uno de los roles permitidos.
 */
export async function requireOrgAdminMfa(params: {
  organizationId: string;
  allowedRoles: readonly OrganizationRole[];
}): Promise<OrgAdminAuthResult | OrgAdminAuthError> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Sesión no autenticada.' }, { status: 401 }),
    };
  }

  const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if ((aalData?.currentLevel ?? 'aal1') !== 'aal2') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Se requiere verificación en dos pasos (2FA / aal2) para esta operación.' },
        { status: 403 },
      ),
    };
  }

  const { data: membership, error: membershipError } = await supabase
    .from('memberships')
    .select('role, status')
    .eq('organization_id', params.organizationId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (membershipError || !membership) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No perteneces a la organización indicada.' },
        { status: 403 },
      ),
    };
  }

  if ((membership.status ?? 'active') !== 'active') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Tu membresía en esta organización está inactiva.' },
        { status: 403 },
      ),
    };
  }

  if (!params.allowedRoles.includes(membership.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No tienes permisos suficientes para gestionar esta integración.' },
        { status: 403 },
      ),
    };
  }

  return {
    ok: true,
    userId: user.id,
    role: membership.role,
    supabase,
  };
}
