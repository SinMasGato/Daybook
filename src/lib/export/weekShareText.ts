import {
  addDaysToIsoDate,
  formatDurationMinutesCompact,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

export interface WeekShareEventInput {
  start_time: string;
  end_time: string;
  organization_id?: string | null;
}

export interface BuildWeekShareTextParams {
  weekStartDate: string;
  timeZone: string;
  events: WeekShareEventInput[];
  employeeName?: string | null;
  organizationName?: string | null;
}

export interface WeekShareTextResult {
  text: string;
  totalMinutes: number;
  workDaysCount: number;
}

const WEEKDAY_SHORT_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;

function sanitizeHeaderLabel(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Construye texto limpio y sin PII/notas para compartir el horario semanal propio
 * por WhatsApp o portapapeles.
 */
export function buildWeekShareText(params: BuildWeekShareTextParams): WeekShareTextResult {
  const { weekStartDate, timeZone, events, organizationName } = params;
  const weekDates = Array.from({ length: 7 }, (_, i) => addDaysToIsoDate(weekStartDate, i));
  const weekEndDate = weekDates[6];
  const weekSet = new Set(weekDates);

  const buckets = new Map<
    string,
    Array<{ startMs: number; endMs: number; startLabel: string; endLabel: string }>
  >();

  let totalMinutes = 0;

  for (const ev of events) {
    const startMs = Date.parse(ev.start_time);
    const endMs = Date.parse(ev.end_time);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    const dateStr = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    if (!weekSet.has(dateStr)) {
      continue;
    }

    const duration = Math.round((endMs - startMs) / 60_000);
    totalMinutes += duration;

    const list = buckets.get(dateStr) ?? [];
    list.push({
      startMs,
      endMs,
      startLabel: formatTimeInZone(ev.start_time, timeZone),
      endLabel: formatTimeInZone(ev.end_time, timeZone),
    });
    buckets.set(dateStr, list);
  }

  const cleanOrg = sanitizeHeaderLabel(organizationName);
  const headerRange = `${formatShortDateEs(weekStartDate)} – ${formatShortDateEs(weekEndDate)}`;
  const header = cleanOrg
    ? `Mi horario · ${cleanOrg} (${headerRange})`
    : `Mi horario (${headerRange})`;

  let workDaysCount = 0;
  const dayLines = weekDates.map((dateStr, idx) => {
    const dayNum = Number(dateStr.slice(8, 10));
    const prefix = `${WEEKDAY_SHORT_ES[idx]} ${dayNum}`;
    const segments = buckets.get(dateStr);
    if (!segments || segments.length === 0) {
      return `${prefix}: Libre`;
    }
    workDaysCount += 1;
    segments.sort((a, b) => a.startMs - b.startMs);
    const rangeText = segments.map((seg) => `${seg.startLabel}–${seg.endLabel}`).join(' / ');
    return `${prefix}: ${rangeText}`;
  });

  const footer = `Total semanal: ${formatDurationMinutesCompact(totalMinutes)}`;
  const text = [header, ...dayLines, footer].join('\n');

  return {
    text,
    totalMinutes,
    workDaysCount,
  };
}
