import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { encryptSecret } from '@/lib/security/encryption';
import { requireOrgAdminMfa } from '@/lib/integrations/square/auth';
import {
  getSquareConfig,
  isSquareConfigured,
  SQUARE_DEFAULT_SCOPES,
} from '@/lib/integrations/square/config';
import {
  exchangeSquareOAuthCode,
  getSquareMerchantMe,
  listSquareLocations,
  verifySquareOAuthState,
} from '@/lib/integrations/square/client';
import { syncSquareOrganization } from '@/lib/integrations/square/squareService';
import { recordAuditEvent } from '@/lib/services/auditService';

export const dynamic = 'force-dynamic';

const OAUTH_NONCE_COOKIE = 'daybook_square_oauth_nonce';

function redirectTeamWithStatus(request: NextRequest, status: 'connected' | 'error', orgId?: string) {
  const url = new URL('/team', request.nextUrl.origin);
  if (orgId) url.searchParams.set('org', orgId);
  url.searchParams.set('square', status);
  const res = NextResponse.redirect(url);
  res.cookies.delete({
    name: OAUTH_NONCE_COOKIE,
    path: '/api/integrations/square/callback',
  });
  return res;
}

export async function GET(request: NextRequest) {
  if (!isSquareConfigured()) {
    return redirectTeamWithStatus(request, 'error');
  }

  const config = getSquareConfig();
  const code = request.nextUrl.searchParams.get('code');
  const stateParam = request.nextUrl.searchParams.get('state');
  const errorParam = request.nextUrl.searchParams.get('error');

  if (errorParam || !code || !stateParam) {
    return redirectTeamWithStatus(request, 'error');
  }

  const state = verifySquareOAuthState(stateParam, config.appSecret);
  if (!state) {
    return redirectTeamWithStatus(request, 'error');
  }

  const nonceCookie = request.cookies.get(OAUTH_NONCE_COOKIE)?.value;
  if (!nonceCookie || nonceCookie !== state.nonce) {
    return redirectTeamWithStatus(request, 'error', state.organizationId);
  }

  const auth = await requireOrgAdminMfa({
    organizationId: state.organizationId,
    allowedRoles: ['owner'],
  });
  if (!auth.ok || auth.userId !== state.userId) {
    return redirectTeamWithStatus(request, 'error', state.organizationId);
  }

  try {
    const callbackUrl = new URL('/api/integrations/square/callback', request.nextUrl.origin);
    const tokenRes = await exchangeSquareOAuthCode(config, {
      code,
      redirectUri: callbackUrl.toString(),
    });

    const merchant = await getSquareMerchantMe(config, tokenRes.access_token);
    const locations = await listSquareLocations(config, tokenRes.access_token);
    const locationIds = locations.filter((l) => l.status !== 'INACTIVE').map((l) => l.id);

    const adminClient = createAdminClient();
    const accessTokenEnc = encryptSecret(tokenRes.access_token, config.encryptionKey);
    const refreshTokenEnc = tokenRes.refresh_token
      ? encryptSecret(tokenRes.refresh_token, config.encryptionKey)
      : null;

    const { data: saved, error: upsertError } = await adminClient
      .from('organization_integrations')
      .upsert(
        {
          organization_id: state.organizationId,
          provider: 'square',
          merchant_id: tokenRes.merchant_id || merchant.id,
          location_ids: locationIds,
          access_token_enc: accessTokenEnc,
          refresh_token_enc: refreshTokenEnc,
          token_expires_at: tokenRes.expires_at ?? null,
          scopes: [...SQUARE_DEFAULT_SCOPES],
          connected_by: auth.userId,
          last_error: null,
        },
        { onConflict: 'organization_id,provider' },
      )
      .select('id')
      .single();

    if (upsertError) {
      return redirectTeamWithStatus(request, 'error', state.organizationId);
    }

    await recordAuditEvent(adminClient, {
      organizationId: state.organizationId,
      actorId: auth.userId,
      action: 'square_connected',
      entityType: 'organization_integration',
      entityId: saved?.id ?? null,
      targetType: 'organization_integration',
      targetId: saved?.id ?? null,
      metadata: {
        merchant_id: tokenRes.merchant_id || merchant.id,
        location_count: locationIds.length,
      },
    });

    // Sincronización inicial mejor esfuerzo para poblar turnos/empleados sin bloquear el callback.
    await syncSquareOrganization(adminClient, state.organizationId, {
      daysBack: 14,
      daysAhead: 14,
      actorId: auth.userId,
    }).catch(() => {});

    return redirectTeamWithStatus(request, 'connected', state.organizationId);
  } catch {
    return redirectTeamWithStatus(request, 'error', state.organizationId);
  }
}
