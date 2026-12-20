import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { Database } from '@/types/database';
import { getSupabasePublicEnv } from '@/lib/env';
import { buildContentSecurityPolicy } from '@/lib/security/csp';
import { sanitizeNextPath } from '@/lib/security/redirect';

type CookieToSet = { name: string; value: string; options: CookieOptions };

const PUBLIC_PATHS = [
  '/login',
  '/privacy',
  '/terms',
  '/api/health',
  '/api/cron/reminders',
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

  // Los endpoints de cron, páginas legales y assets públicos no requieren sesión de usuario.
  if (
    pathname === '/privacy' ||
    pathname === '/terms' ||
    pathname === '/api/health' ||
    pathname === '/api/cron/reminders' ||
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
    const nextPath = sanitizeNextPath(`${pathname}${search}`);
    loginUrl.search = nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '';
    return applySecurityHeaders(NextResponse.redirect(loginUrl));
  }

  if (user && pathname === '/login') {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = '/';
    homeUrl.search = '';
    return applySecurityHeaders(NextResponse.redirect(homeUrl));
  }

  return applySecurityHeaders(response);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
