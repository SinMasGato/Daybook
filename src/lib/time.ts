/**
 * Utilidades de fecha y hora sin dependencias pesadas.
 */

export interface LocalDateParts {
  dateStr: string;
  timeStr: string;
}

/**
 * Formatea una cantidad de minutos en horas y minutos.
 * Ejemplos: 90 -> "1h 30m", -45 -> "-0h 45m".
 */
export function formatMinutesToHoursMinutes(totalMinutes: number): string {
  const safeMinutes = Math.trunc(totalMinutes);
  const sign = safeMinutes < 0 ? '-' : '';
  const abs = Math.abs(safeMinutes);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `${sign}${hours}h ${minutes}m`;
}

/**
 * Formatea duración compacta de turno (ej. 480 -> "8h", 450 -> "7h 30m", 45 -> "45m").
 */
export function formatDurationMinutesCompact(totalMinutes: number): string {
  const safe = Math.max(0, Math.trunc(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

/**
 * Convierte una fecha ISO `YYYY-MM-DD` en formato español corto legible: `20 dic 2026`.
 */
export function formatShortDateEs(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [year, month, day] = dateStr.split('-').map(Number);
  const formatted = new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day, 12, 0, 0)));
  return formatted.replace(/\./g, '').trim();
}

/**
 * Formatea mes y año con gramática española correcta: `Diciembre de 2026` (sin `De`).
 */
export function formatMonthYearEs(year: number, month: number): string {
  const raw = new Intl.DateTimeFormat('es-ES', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 15, 12, 0, 0)));
  if (!raw) return '';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Obtiene la fecha (`YYYY-MM-DD`) y hora (`HH:MM`) en una zona horaria IANA.
 */
export function getLocalDateParts(date: Date, timeZone: string): LocalDateParts {
  const dateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const dateStr = dateFormatter.format(date);
  const rawTime = timeFormatter.format(date);
  const timeStr = rawTime.startsWith('24:') ? `00:${rawTime.slice(3)}` : rawTime;

  return { dateStr, timeStr };
}

/**
 * Formatea un timestamp ISO en `HH:MM` (24h) para la zona horaria indicada.
 */
export function formatTimeInZone(isoString: string, timeZone: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return '--:--';
  return getLocalDateParts(parsed, timeZone).timeStr;
}

/**
 * Suma (o resta) días a una fecha ISO `YYYY-MM-DD` sin depender de la zona horaria local.
 */
export function addDaysToIsoDate(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  const y = String(utc.getUTCFullYear()).padStart(4, '0');
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Devuelve el día de la semana ISO (1 = Lunes .. 7 = Domingo) para una fecha `YYYY-MM-DD`.
 * Devuelve 0 si la cadena no representa una fecha gregoriana válida.
 */
export function getIsoWeekdayFromDateStr(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return 0;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return 0;
  }
  const jsDay = utc.getUTCDay(); // 0 = Domingo .. 6 = Sábado
  return jsDay === 0 ? 7 : jsDay;
}

/**
 * Indica si una medicación está pautada para la fecha ISO `YYYY-MM-DD`.
 * `null`, `undefined` o array vacío significan "todos los días" por retrocompatibilidad.
 */
export function isMedicationScheduledOnDate(
  daysOfWeek: number[] | null | undefined,
  dateStr: string,
): boolean {
  if (!daysOfWeek || daysOfWeek.length === 0) return true;
  const isoDay = getIsoWeekdayFromDateStr(dateStr);
  return isoDay >= 1 && daysOfWeek.includes(isoDay);
}
