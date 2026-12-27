export interface IcalEventInput {
  id: string;
  title: string;
  notes?: string | null;
  calendarName?: string | null;
  start_time: string;
  end_time: string;
  created_at?: string;
}

export interface MembershipForIcalAccess {
  role: string;
  status?: string | null;
  organizationMode?: string | null;
}

const ICAL_TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * Valida formato y entropía mínima del token secreto para el feed iCal de solo lectura.
 */
export function isValidIcalToken(token: string | null | undefined): token is string {
  if (!token) return false;
  return ICAL_TOKEN_REGEX.test(token.trim());
}

/**
 * Determina si el usuario es responsable activo (`owner` o `manager`) en alguna organización
 * de modo empresa (`company` o esquema antiguo sin `mode`). En grupos `coworker_group` devuelve `false`.
 */
export function isCompanyManager(memberships: MembershipForIcalAccess[]): boolean {
  return memberships.some((membership) => {
    const isActive = !membership.status || membership.status === 'active';
    const isManagerRole = membership.role === 'owner' || membership.role === 'manager';
    const isCompanyMode =
      membership.organizationMode === 'company' || membership.organizationMode == null;
    return isActive && isManagerRole && isCompanyMode;
  });
}

/**
 * Deduplica eventos por `id`, descarta los de calendarios inactivos/en papelera, oculta notas
 * de otros usuarios cuando corresponde y ordena ascendentemente por `start_time`.
 */
export function filterIcalEventsForFeed<
  T extends {
    id: string;
    calendar_id?: string | null;
    user_id?: string | null;
    notes?: string | null;
    start_time: string;
  },
>(params: {
  events: T[];
  viewerUserId: string;
  activeCalendarIds?: ReadonlySet<string>;
  stripOtherUserNotes: boolean;
}): T[] {
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (const ev of params.events) {
    if (seenIds.has(ev.id)) continue;
    if (
      params.activeCalendarIds &&
      (!ev.calendar_id || !params.activeCalendarIds.has(ev.calendar_id))
    ) {
      continue;
    }
    seenIds.add(ev.id);

    if (params.stripOtherUserNotes && ev.user_id !== params.viewerUserId) {
      result.push({ ...ev, notes: null });
    } else {
      result.push(ev);
    }
  }

  result.sort((a, b) => a.start_time.localeCompare(b.start_time));
  return result;
}

/**
 * Escapa caracteres reservados por RFC 5545 en propiedades TEXT de iCalendar.
 */
export function escapeIcalText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Convierte un timestamp ISO en formato UTC iCalendar (`YYYYMMDDTHHMMSSZ`).
 */
export function formatIcalUtcTimestamp(isoString: string): string | null {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/**
 * Genera un calendario completo RFC 5545 listo para Apple Calendar o Google Calendar.
 */
export function buildIcalCalendar(params: {
  calendarName: string;
  events: IcalEventInput[];
  now?: Date;
}): string {
  const stamp = formatIcalUtcTimestamp((params.now ?? new Date()).toISOString()) ?? '20260101T000000Z';
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Daybook//Calendario Operativo//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcalText(params.calendarName)}`,
  ];

  for (const ev of params.events) {
    const dtStart = formatIcalUtcTimestamp(ev.start_time);
    const dtEnd = formatIcalUtcTimestamp(ev.end_time);
    if (!dtStart || !dtEnd) continue;

    const summary = ev.calendarName
      ? `${ev.title} (${ev.calendarName})`
      : ev.title;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@daybook.app`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${dtStart}`);
    lines.push(`DTEND:${dtEnd}`);
    lines.push(`SUMMARY:${escapeIcalText(summary)}`);
    if (ev.notes?.trim()) {
      lines.push(`DESCRIPTION:${escapeIcalText(ev.notes.trim())}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}