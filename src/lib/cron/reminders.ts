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

export const SHIFT_1H_MIN_MINUTES = 46;
export const SHIFT_1H_MAX_MINUTES = 75;
export const SHIFT_30M_MIN_MINUTES = 15;
export const SHIFT_30M_MAX_MINUTES = 45;

export type ShiftReminderWindow = '1h' | '30m';

/**
 * Clasifica un turno próximo en su ventana de aviso previo:
 * - '1h': entre 46 y 75 minutos antes (inclusive).
 * - '30m': entre 15 y 45 minutos antes (inclusive).
 */
export function classifyShiftReminderWindow(
  startIso: string,
  nowMs: number,
): ShiftReminderWindow | null {
  if (isUpcomingInWindow(startIso, nowMs, SHIFT_1H_MIN_MINUTES, SHIFT_1H_MAX_MINUTES)) {
    return '1h';
  }
  if (isUpcomingInWindow(startIso, nowMs, SHIFT_30M_MIN_MINUTES, SHIFT_30M_MAX_MINUTES)) {
    return '30m';
  }
  return null;
}

/**
 * Normaliza un nombre de cuadrante quitando acentos, pasando a minúsculas
 * y colapsando espacios repetidos.
 */
export function normalizeRosterKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function tokenizeNormalized(value: string): string[] {
  return value.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Comprueba si `rosterName` aparece como palabra(s) contigua(s) en `title`,
 * evitando falsos positivos por subcadena (ej. "Ana" no coincide con "Mañana").
 */
export function matchesRosterWord(title: string, rosterName: string): boolean {
  const normalizedTitle = normalizeRosterKey(title);
  const normalizedRoster = normalizeRosterKey(rosterName);
  if (!normalizedTitle || !normalizedRoster) return false;

  const titleTokens = tokenizeNormalized(normalizedTitle);
  const rosterTokens = tokenizeNormalized(normalizedRoster);
  if (rosterTokens.length === 0 || titleTokens.length < rosterTokens.length) return false;

  for (let i = 0; i <= titleTokens.length - rosterTokens.length; i += 1) {
    let matches = true;
    for (let j = 0; j < rosterTokens.length; j += 1) {
      if (titleTokens[i + j] !== rosterTokens[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }

  return false;
}

export interface WorkEventCandidate {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  user_id?: string | null;
  organization_id?: string | null;
  calendar_id?: string | null;
  employee_id?: string | null;
}

/**
 * Filtra eventos de trabajo aplicando reglas estrictas de aislamiento por usuario:
 * 1. Evento propio en un calendario de trabajo del usuario (sin organización).
 * 2. Evento asignado a un empleado vinculado al usuario o a su calendario legado.
 * 3. Evento de una organización activa que pertenezca a un empleado sin `user_id`
 *    cuyo nombre coincida con el cuadrante, o sin `employee_id` cuyo título coincida
 *    por palabra exacta con `rosterName`.
 */
export function filterWorkEventsForUser(params: {
  events: WorkEventCandidate[];
  userId: string;
  ownWorkCalendarIds: Set<string>;
  activeOrgIds: Set<string>;
  linkedEmployeeIds: Set<string>;
  linkedLegacyCalendarIds: Set<string>;
  rosterEmployeeIds: Set<string>;
  rosterName?: string | null;
}): WorkEventCandidate[] {
  const uniqueById = new Map<string, WorkEventCandidate>();
  const trimmedRosterName = params.rosterName?.trim() ?? '';

  for (const ev of params.events) {
    if (uniqueById.has(ev.id)) continue;

    const inActiveOrg = Boolean(ev.organization_id && params.activeOrgIds.has(ev.organization_id));

    const isOwnWorkEvent =
      !ev.organization_id &&
      ev.user_id === params.userId &&
      Boolean(ev.calendar_id && params.ownWorkCalendarIds.has(ev.calendar_id));

    const isLinkedEmployeeEvent =
      Boolean(ev.employee_id && params.linkedEmployeeIds.has(ev.employee_id)) &&
      (!ev.organization_id || inActiveOrg);

    const isLinkedLegacyCalendarEvent =
      Boolean(ev.calendar_id && params.linkedLegacyCalendarIds.has(ev.calendar_id)) &&
      (!ev.organization_id || inActiveOrg);

    const isActiveOrgRosterEvent =
      inActiveOrg &&
      (Boolean(ev.employee_id && params.rosterEmployeeIds.has(ev.employee_id)) ||
        (!ev.employee_id &&
          Boolean(trimmedRosterName) &&
          matchesRosterWord(ev.title, trimmedRosterName)));

    if (
      isOwnWorkEvent ||
      isLinkedEmployeeEvent ||
      isLinkedLegacyCalendarEvent ||
      isActiveOrgRosterEvent
    ) {
      uniqueById.set(ev.id, ev);
    }
  }

  return Array.from(uniqueById.values());
}
