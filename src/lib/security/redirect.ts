const SAFE_ORIGIN = 'http://localhost';

/**
 * Sanea el parámetro de redirección `next` para impedir redirecciones abiertas.
 * Solo permite rutas internas relativas que comiencen por `/` y sin caracteres peligrosos.
 */
export function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/';
  if (raw.includes('\\') || raw.includes('\r') || raw.includes('\n')) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';

  try {
    const parsed = new URL(raw, SAFE_ORIGIN);
    if (parsed.origin !== SAFE_ORIGIN) return '/';
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) {
      return '/';
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}
