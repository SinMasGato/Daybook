import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireOrgAdminMfa } from '@/lib/integrations/square/auth';
import {
  getSquareConfig,
  isSquareConfigured,
  SQUARE_DEFAULT_SCOPES,
} from '@/lib/integrations/square/config';
import { signSquareOAuthState } from '@/lib/integrations/square/client';
import { squareConnectQuerySchema } from '@/lib/validation/square';

export const dynamic = 'force-dynamic';

const OAUTH_NONCE_COOKIE = 'daybook_square_oauth_nonce';
const OAUTH_TTL_MS = 10 * 60_000;

export async function GET(request: NextRequest) {
  const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
  const parsed = squareConnectQuerySchema.safeParse({ organizationId });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Parámetro organizationId inválido.' },
      { status: 400 },
    );
  }

  const auth = await requireOrgAdminMfa({
    organizationId: parsed.data.organizationId,
    allowedRoles: ['owner'],
  });
  if (!auth.ok) {
    return auth.response;
  }

  if (!isSquareConfigured()) {
    return NextResponse.json(
      { error: 'Falta configurar las credenciales de Square POS en el servidor.' },
      { status: 503 },
    );
  }

  const config = getSquareConfig();
  const nonce = randomBytes(24).toString('base64url');
  const state = signSquareOAuthState(
    {
      organizationId: parsed.data.organizationId,
      userId: auth.userId,
      nonce,
      exp: Date.now() + OAUTH_TTL_MS,
    },
    config.appSecret,
  );

  const callbackUrl = new URL('/api/integrations/square/callback', request.nextUrl.origin);
  const authorizeUrl = new URL('/oauth2/authorize', config.authBaseUrl);
  authorizeUrl.searchParams.set('client_id', config.appId);
  authorizeUrl.searchParams.set('scope', SQUARE_DEFAULT_SCOPES.join(' '));
  authorizeUrl.searchParams.set('session', 'false');
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('redirect_uri', callbackUrl.toString());

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/integrations/square/callback',
    maxAge: 600,
  });

  return response;
}
