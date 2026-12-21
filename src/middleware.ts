import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { Database } from '@/types/database';
import { getSupabasePublicEnv } from '@/lib/env';
import { buildContentSecurityPolicy } from '@/lib/security/csp';
import { evaluateMfaGate } from '@/lib/security/mfa';
import { sanitizeNextPath } from '@/lib/security/redirect';
import { isMissingSchemaError } from '@/lib/services/organizationService';

type CookieToSet = { name: string; value: string; options: CookieOptions };

const PUBLIC_PATHS = [
  '/login',
  '/auth/update-password',
  '/privacy',
  '/terms',
  '/api/health',
  '/api/cron/reminders',
  '/api/calendar/ics',
  '/api/webhooks/square',
  '/manifest.webmanifest',
  '/sw.js',
  '/favicon.ico',
];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.includes(pathname)) return true;
  if (pathname.startsWith('/_next/')) return true;
  if (pathname.startsWith('/icons/')) return true;
  return false;
}

/**
 * Aplica la política Content-Security-Policy con origen exacto de Supabase.
 */
function applySecurityHeaders(res: NextResponse): NextResponse {
  const csp = buildContentSecurityPolicy(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NODE_ENV === 'development',
  );
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const { pathname, search } = request.nextUrl;

  // Los endpoints públicos (cron, feed iCal por token, páginas legales y assets) no usan cookie de sesión.
  if (
    pathname === '/privacy' ||
    pathname === '/terms' ||
    pathname === '/api/health' ||
    pathname === '/api/cron/reminders' ||
    pathname === '/api/calendar/ics' ||
    pathname === '/api/webhooks/square' ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js' ||
    pathname === '/favicon.ico'
  ) {
    return applySecurityHeaders(response);
  }

  const { url, anonKey } = getSupabasePublicEnv();

  const supabase = createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Validación real contra Auth de Supabase (nunca getSession en servidor).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublicPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    const nextPath =
      pathname === '/mfa-verify' || pathname === '/settings/mfa-setup'
        ? '/'
        : sanitizeNextPath(`${pathname}${search}`);
    loginUrl.search = nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '';
    return applySecurityHeaders(NextResponse.redirect(loginUrl));
  }

  if (user) {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const hasVerifiedFactor = Boolean(
      user.factors?.some((factor) => factor.status === 'verified'),
    );

    let isManager = false;
    if ((aalData?.currentLevel ?? 'aal1') !== 'aal2' && aalData?.nextLevel !== 'aal2' && !hasVerifiedFactor) {
      const { data: companyManagerMemberships, error: companyManagerError } = await supabase
        .from('memberships')
        .select('id, organizations!inner(mode)')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .in('role', ['owner', 'manager'])
        .eq('organizations.mode', 'company')
        .limit(1);

      if (!companyManagerError) {
        isManager = (companyManagerMemberships?.length ?? 0) > 0;
      } else if (isMissingSchemaError(companyManagerError)) {
        // Fallback seguro si aún no se ha aplicado la migración 014 (columna mode).
        const { data: managerMemberships, error: managerCheckError } = await supabase
          .from('memberships')
          .select('id')
          .eq('user_id', user.id)
          .in('role', ['owner', 'manager'])
          .limit(1);
        isManager = !managerCheckError && (managerMemberships?.length ?? 0) > 0;
      }
    }

    const mfaGate = evaluateMfaGate({
      currentLevel: aalData?.currentLevel,
      nextLevel: aalData?.nextLevel,
      hasVerifiedFactor,
      isManager,
    });

    if (mfaGate === 'verify') {
      if (pathname.startsWith('/api/')) {
        return applySecurityHeaders(
          NextResponse.json(
            { error: 'Se requiere verificación en dos pasos (MFA).' },
            { status: 403 },
          ),
        );
      }
      if (pathname !== '/mfa-verify') {
        const verifyUrl = request.nextUrl.clone();
        verifyUrl.pathname = '/mfa-verify';
        const nextPath =
          pathname === '/login' || pathname === '/settings/mfa-setup'
            ? '/'
            : sanitizeNextPath(`${pathname}${search}`);
        verifyUrl.search = nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '';
        return applySecurityHeaders(NextResponse.redirect(verifyUrl));
      }
      return applySecurityHeaders(response);
    }

    if (mfaGate === 'enroll') {
      if (pathname.startsWith('/api/')) {
        return applySecurityHeaders(
          NextResponse.json(
            { error: 'Las cuentas de encargado deben configurar 2FA antes de operar.' },
            { status: 403 },
          ),
        );
      }
      if (pathname !== '/settings/mfa-setup') {
        const setupUrl = request.nextUrl.clone();
        setupUrl.pathname = '/settings/mfa-setup';
        const nextPath =
          pathname === '/login' || pathname === '/mfa-verify'
            ? '/'
            : sanitizeNextPath(`${pathname}${search}`);
        setupUrl.search = nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '';
        return applySecurityHeaders(NextResponse.redirect(setupUrl));
      }
      return applySecurityHeaders(response);
    }

    if (
      pathname === '/login' ||
      pathname === '/mfa-verify' ||
      pathname === '/settings/mfa-setup'
    ) {
      const homeUrl = request.nextUrl.clone();
      homeUrl.pathname = '/';
      homeUrl.search = '';
      return applySecurityHeaders(NextResponse.redirect(homeUrl));
    }
  }

  return applySecurityHeaders(response);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
