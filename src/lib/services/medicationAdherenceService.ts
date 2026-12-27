import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';

export interface MedicationAdherenceInputMed {
  id: string;
  name: string;
  dosage?: string | null;
  schedule_times: string[];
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
    const activeDaysInWindow =
      effectiveStart > endDateStr ? 0 : diffCalendarDaysInclusive(effectiveStart, endDateStr);

    const byDate = logsByMedDate.get(med.id);
    let takenCount = 0;
    if (byDate && effectiveStart <= endDateStr) {
      for (const [dateStr, countOnDay] of byDate.entries()) {
        if (dateStr < effectiveStart || dateStr > endDateStr) continue;
        if (med.schedule_times.length > 0) {
          takenCount += Math.min(countOnDay, med.schedule_times.length);
        } else {
          takenCount += countOnDay;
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

    const scheduledSlots = activeDaysInWindow * med.schedule_times.length;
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