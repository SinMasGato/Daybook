import { addDaysToIsoDate, getLocalDateParts, isMedicationScheduledOnDate } from '@/lib/time';

export interface MedicationAdherenceInputMed {
  id: string;
  name: string;
  dosage?: string | null;
  schedule_times: string[];
  days_of_week?: number[] | null;
  active: boolean;
  created_at: string;
}

export interface MedicationAdherenceInputLog {
  medication_id: string;
  log_date: string;
  taken: boolean;
}

export interface ComputeMedicationAdherenceInput {
  medications: MedicationAdherenceInputMed[];
  logs: MedicationAdherenceInputLog[];
  todayDateStr: string;
  timeZone: string;
  windowDays?: number;
}

export interface MedicationAdherenceItem {
  id: string;
  name: string;
  dosage: string | null;
  active: boolean;
  scheduledSlots: number;
  takenSlots: number;
  adherencePct: number | null;
}

export interface MedicationAdherenceSummary {
  startDateStr: string;
  endDateStr: string;
  windowDays: number;
  totalScheduled: number;
  totalTaken: number;
  overallPct: number | null;
  items: MedicationAdherenceItem[];
}

function diffCalendarDaysInclusive(startIso: string, endIso: string): number {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  if (Number.isNaN(startUtc) || Number.isNaN(endUtc) || startUtc > endUtc) {
    return 0;
  }
  return Math.floor((endUtc - startUtc) / 86_400_000) + 1;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valida y acota la fecha de registro de medicación procedente de `?date=`.
 * Solo acepta fechas gregorianas reales dentro de `[today - maxLookbackDays .. today]`.
 */
export function resolveMedsLogDate(
  rawDate: string | null | undefined,
  todayDateStr: string,
  maxLookbackDays = 14,
): string {
  if (!rawDate) return todayDateStr;
  const trimmed = rawDate.trim();
  if (!ISO_DATE_RE.test(trimmed)) return todayDateStr;

  const [year, month, day] = trimmed.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return todayDateStr;
  }

  const safeLookback = Math.max(0, Math.trunc(maxLookbackDays));
  const minDateStr = addDaysToIsoDate(todayDateStr, -safeLookback);
  if (trimmed < minDateStr || trimmed > todayDateStr) {
    return todayDateStr;
  }

  return trimmed;
}

/**
 * Calcula el resumen de adherencia a medicación en una ventana móvil de días calendario
 * (por defecto 7 días hasta `todayDateStr` inclusive), usando la zona horaria del usuario.
 */
export function computeMedicationAdherenceSummary(
  input: ComputeMedicationAdherenceInput,
): MedicationAdherenceSummary {
  const windowDays = Math.max(1, Math.floor(input.windowDays ?? 7));
  const endDateStr = input.todayDateStr;
  const startDateStr = addDaysToIsoDate(endDateStr, -(windowDays - 1));

  const medIds = new Set(input.medications.map((m) => m.id));
  const logsByMedDate = new Map<string, Map<string, number>>();

  for (const log of input.logs) {
    if (log.taken !== true) continue;
    if (!medIds.has(log.medication_id)) continue;
    let byDate = logsByMedDate.get(log.medication_id);
    if (!byDate) {
      byDate = new Map<string, number>();
      logsByMedDate.set(log.medication_id, byDate);
    }
    byDate.set(log.log_date, (byDate.get(log.log_date) ?? 0) + 1);
  }

  let totalScheduled = 0;
  let totalTaken = 0;
  const items: MedicationAdherenceItem[] = [];

  for (const med of input.medications) {
    const parsedCreated = new Date(med.created_at);
    const createdLocalDate = Number.isNaN(parsedCreated.getTime())
      ? startDateStr
      : getLocalDateParts(parsedCreated, input.timeZone).dateStr;

    const effectiveStart = createdLocalDate > startDateStr ? createdLocalDate : startDateStr;
    const byDate = logsByMedDate.get(med.id);
    let scheduledDays = 0;
    let takenCount = 0;

    if (effectiveStart <= endDateStr) {
      const totalDays = diffCalendarDaysInclusive(effectiveStart, endDateStr);
      for (let offset = 0; offset < totalDays; offset += 1) {
        const dayStr = addDaysToIsoDate(effectiveStart, offset);
        if (!isMedicationScheduledOnDate(med.days_of_week, dayStr)) continue;
        scheduledDays += 1;
        const countOnDay = byDate?.get(dayStr) ?? 0;
        if (countOnDay > 0) {
          takenCount +=
            med.schedule_times.length > 0
              ? Math.min(countOnDay, med.schedule_times.length)
              : countOnDay;
        }
      }
    }

    if (!med.active) {
      if (takenCount === 0) continue;
      items.push({
        id: med.id,
        name: med.name,
        dosage: med.dosage ?? null,
        active: false,
        scheduledSlots: 0,
        takenSlots: takenCount,
        adherencePct: null,
      });
      continue;
    }

    const scheduledSlots = scheduledDays * med.schedule_times.length;
    const takenSlots = Math.min(takenCount, scheduledSlots);
    const adherencePct =
      scheduledSlots > 0 ? Math.round((takenSlots / scheduledSlots) * 100) : null;

    totalScheduled += scheduledSlots;
    totalTaken += takenSlots;

    items.push({
      id: med.id,
      name: med.name,
      dosage: med.dosage ?? null,
      active: true,
      scheduledSlots,
      takenSlots,
      adherencePct,
    });
  }

  items.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name, 'es');
  });

  const overallPct =
    totalScheduled > 0 ? Math.round((totalTaken / totalScheduled) * 100) : null;

  return {
    startDateStr,
    endDateStr,
    windowDays,
    totalScheduled,
    totalTaken,
    overallPct,
    items,
  };
}