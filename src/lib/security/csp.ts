/**
 * Genera la cabecera Content-Security-Policy (CSP) de Daybook.
 * Evita comodines como *.supabase.co incluyendo únicamente el origen exacto
 * del proyecto configurado en NEXT_PUBLIC_SUPABASE_URL.
 */
export function buildContentSecurityPolicy(
  supabaseUrl: string | undefined,
  isDev = false,
): string {
  const connectSources = new Set<string>(["'self'"]);

  if (supabaseUrl) {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        connectSources.add(parsed.origin);
        const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        connectSources.add(`${wsProtocol}//${parsed.host}`);
      }
    } catch {
      // Si la URL no es válida, mantenemos connect-src restringido a 'self'.
    }
  }

  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : "'self' 'unsafe-inline'";

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scriptSrc}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    `connect-src ${Array.from(connectSources).join(' ')}`,
  ];

  return directives.join('; ');
}
