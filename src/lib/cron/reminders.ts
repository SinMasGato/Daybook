import crypto from 'node:crypto';

/**
 * Valida la cabecera `Authorization: Bearer <secret>` usando comparación en tiempo constante.
 */
export function isAuthorizedCronHeader(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !secret) return false;
  const token = authHeader.slice(7);
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Convierte una hora `HH:MM` (24h) a minutos desde medianoche (0..1439).
 */
export function getMinutesOfDay(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Comprueba si `targetTime` cae dentro de los `windowMinutes` anteriores a `nowTime`,
 * soportando el cruce de medianoche (ej. target `23:55`, now `00:03` -> diff 8 min).
 */
export function isTimeInWindow(targetTime: string, nowTime: string, windowMinutes: number): boolean {
  const target = getMinutesOfDay(targetTime);
  const now = getMinutesOfDay(nowTime);
  const rawDiff = now - target;
  const diff = rawDiff < 0 ? rawDiff + 1440 : rawDiff;
  return diff >= 0 && diff <= windowMinutes;
}

/**
 * Comprueba si una fecha ISO futura cae dentro de la ventana `[minMinutesAhead, maxMinutesAhead]`
 * respecto a `nowMs` (en minutos, inclusive).
 */
export function isUpcomingInWindow(
  startIso: string,
  nowMs: number,
  minMinutesAhead = 15,
  maxMinutesAhead = 45,
): boolean {
  const startMs = Date.parse(startIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return false;
  const diffMinutes = (startMs - nowMs) / 60_000;
  return diffMinutes >= minMinutesAhead && diffMinutes <= maxMinutesAhead;
}
