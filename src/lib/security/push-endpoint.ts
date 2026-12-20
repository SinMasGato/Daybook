const IPV4_LITERAL_REGEX = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * Valida que el endpoint de una suscripción Web Push sea una URL HTTPS externa
 * y segura frente a ataques SSRF hacia localhost, IPs privadas o metadatos cloud.
 */
export function isSafePushEndpoint(rawUrl: string): boolean {
  if (rawUrl.length < 1 || rawUrl.length > 2048) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  if (parsed.port !== '' && parsed.port !== '443') {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || !hostname.includes('.')) {
    return false;
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return false;
  }

  // Bloquea literales IPv6 e IPv4 para evitar acceso a redes internas o loopback.
  if (hostname.startsWith('[') || hostname.includes(':')) {
    return false;
  }

  if (IPV4_LITERAL_REGEX.test(hostname)) {
    return false;
  }

  return true;
}
