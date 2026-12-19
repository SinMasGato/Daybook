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
