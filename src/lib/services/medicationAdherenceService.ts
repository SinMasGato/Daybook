import { addDaysToIsoDate, getLocalDateParts, isMedicationScheduledOnDate } from '@/lib/time';

export interface MedicationAdherenceInputMed {
  id: string;
  name: string;
  dosage?: string | null;
  schedule_times: string[];
  days_of_week?: number[] | null;
  is_prn?: boolean;
  stock_remaining?: number | null;
  low_stock_threshold?: number | null;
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

export type MedsFocusMode = 'next' | null;
export type MedsTab = 'today' | 'catalog' | 'notes';

/**
 * Valida con lista blanca estricta el parámetro `?focus=` de `/meds`.
 */
export function parseMedsFocusParam(
  rawFocus: string | string[] | undefined,
): MedsFocusMode {
  const value = Array.isArray(rawFocus) ? rawFocus[0] : rawFocus;
  return value === 'next' ? 'next' : null;
}

/**
 * Valida con lista blanca estricta el parámetro `?tab=` de `/meds`.
 */
export function parseMedsTabParam(
  rawTab: string | string[] | undefined,
  rawFocus?: string | string[] | undefined,
): MedsTab {
  const value = Array.isArray(rawTab) ? rawTab[0] : rawTab;
  if (value === 'today' || value === 'catalog' || value === 'notes') {
    return value;
  }
  if (parseMedsFocusParam(rawFocus) === 'next') {
    return 'today';
  }
  return 'today';
}

/**
 * Formatea la dosis de una medicación añadiendo "dosis" si es un valor puramente numérico.
 */
export function formatMedicationDosageLabel(
  dosage: string | null | undefined,
): string | null {
  if (!dosage) return null;
  const trimmed = dosage.trim();
  if (!trimmed) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(trimmed)) {
    return `${trimmed} dosis`;
  }
  return trimmed;
}

export interface NextPendingMedicationSlotInput {
  medications: MedicationAdherenceInputMed[];
  logs: Array<{
    medication_id: string;
    scheduled_time: string;
    taken: boolean;
  }>;
  todayDateStr: string;
  nowTimeStr: string;
}

export interface NextPendingMedicationSlot {
  medicationId: string;
  medicationName: string;
  scheduledTime: string;
  key: string;
  status: 'upcoming' | 'overdue';
}

/**
 * Encuentra la siguiente toma pendiente del día de forma determinista:
 * prioriza `upcoming` (scheduledTime >= nowTimeStr) y si no hay, la primera `overdue`.
 */
export function findNextPendingMedicationSlot(
  input: NextPendingMedicationSlotInput,
): NextPendingMedicationSlot | null {
  const takenSet = new Set<string>();
  for (const log of input.logs) {
    if (log.taken === true) {
      takenSet.add(`${log.medication_id}__${log.scheduled_time}`);
    }
  }

  const upcoming: NextPendingMedicationSlot[] = [];
  const overdue: NextPendingMedicationSlot[] = [];

  for (const med of input.medications) {
    if (!med.active || med.is_prn === true) continue;
    if (!isMedicationScheduledOnDate(med.days_of_week, input.todayDateStr)) continue;
    for (const scheduledTime of med.schedule_times) {
      const key = `${med.id}__${scheduledTime}`;
      if (takenSet.has(key)) continue;
      if (scheduledTime >= input.nowTimeStr) {
        upcoming.push({
          medicationId: med.id,
          medicationName: med.name,
          scheduledTime,
          key,
          status: 'upcoming',
        });
      } else {
        overdue.push({
          medicationId: med.id,
          medicationName: med.name,
          scheduledTime,
          key,
          status: 'overdue',
        });
      }
    }
  }

  const sortSlots = (a: NextPendingMedicationSlot, b: NextPendingMedicationSlot) => {
    const timeCmp = a.scheduledTime.localeCompare(b.scheduledTime);
    if (timeCmp !== 0) return timeCmp;
    const nameCmp = a.medicationName.localeCompare(b.medicationName, 'es');
    if (nameCmp !== 0) return nameCmp;
    return a.medicationId.localeCompare(b.medicationId);
  };

  if (upcoming.length > 0) {
    upcoming.sort(sortSlots);
    return upcoming[0];
  }
  if (overdue.length > 0) {
    overdue.sort(sortSlots);
    return overdue[0];
  }
  return null;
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
    if (med.is_prn === true) continue;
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

export type MedicationStockSeverity = 'out_of_stock' | 'low';

export interface MedicationStockAlertInput {
  id: string;
  name: string;
  dosage?: string | null;
  active: boolean;
  is_prn?: boolean;
  schedule_times: string[];
  days_of_week?: number[] | null;
  stock_remaining?: number | null;
  low_stock_threshold?: number | null;
}

export interface MedicationStockAlert {
  medicationId: string;
  name: string;
  dosage: string | null;
  isPrn: boolean;
  stockRemaining: number;
  lowStockThreshold: number;
  severity: MedicationStockSeverity;
  estimatedDaysRemaining: number | null;
}

/**
 * Calcula las alertas de stock bajo o agotado para medicaciones activas con umbral configurado.
 */
export function computeMedicationStockAlerts(
  medications: MedicationStockAlertInput[],
): MedicationStockAlert[] {
  const alerts: MedicationStockAlert[] = [];

  for (const med of medications) {
    if (!med.active) continue;
    if (med.stock_remaining == null || med.low_stock_threshold == null) continue;
    if (med.stock_remaining > med.low_stock_threshold) continue;

    const severity: MedicationStockSeverity =
      med.stock_remaining === 0 ? 'out_of_stock' : 'low';

    let estimatedDaysRemaining: number | null = null;
    if (med.is_prn !== true && med.schedule_times.length > 0) {
      if (med.stock_remaining === 0) {
        estimatedDaysRemaining = 0;
      } else {
        const validDays = Array.isArray(med.days_of_week)
          ? Array.from(new Set(med.days_of_week.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)))
          : [];
        const dailyDoses =
          validDays.length >= 1 && validDays.length < 7
            ? (med.schedule_times.length * validDays.length) / 7
            : med.schedule_times.length;
        estimatedDaysRemaining = Math.floor(med.stock_remaining / dailyDoses);
      }
    }

    alerts.push({
      medicationId: med.id,
      name: med.name,
      dosage: med.dosage ?? null,
      isPrn: med.is_prn === true,
      stockRemaining: med.stock_remaining,
      lowStockThreshold: med.low_stock_threshold,
      severity,
      estimatedDaysRemaining,
    });
  }

  alerts.sort((a, b) => {
    if (a.severity !== b.severity) {
      return a.severity === 'out_of_stock' ? -1 : 1;
    }
    if (a.stockRemaining !== b.stockRemaining) {
      return a.stockRemaining - b.stockRemaining;
    }
    return a.name.localeCompare(b.name, 'es');
  });

  return alerts;
}

export type MedicationDayStripStatus = 'complete' | 'partial' | 'missed' | 'pending' | 'none';

export interface MedicationDayStripItem {
  dateStr: string;
  weekdayShort: string;
  dayNumber: number;
  scheduledCount: number;
  takenCount: number;
  status: MedicationDayStripStatus;
}

const WEEKDAY_SHORT_ES = ['D', 'L', 'M', 'X', 'J', 'V', 'S'] as const;

/**
 * Calcula la tira semanal de los últimos 7 días (`[todayDateStr - 6 .. todayDateStr]`)
 * con el estado de adherencia diario (excluyendo medicación PRN).
 */
export function computeMedicationWeekStrip(params: {
  medications: MedicationAdherenceInputMed[];
  logs: MedicationAdherenceInputLog[];
  todayDateStr: string;
}): MedicationDayStripItem[] {
  const { medications, logs, todayDateStr } = params;
  const activeScheduledMeds = medications.filter((med) => med.active && med.is_prn !== true);

  const takenByDate = new Map<string, number>();
  for (const log of logs) {
    if (log.taken) {
      takenByDate.set(log.log_date, (takenByDate.get(log.log_date) ?? 0) + 1);
    }
  }

  const items: MedicationDayStripItem[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const dateStr = addDaysToIsoDate(todayDateStr, offset);
    const utcDay = new Date(`${dateStr}T12:00:00Z`).getUTCDay();
    const weekdayShort = WEEKDAY_SHORT_ES[utcDay] ?? '';
    const dayNumber = Number(dateStr.slice(8, 10));

    let scheduledCount = 0;
    for (const med of activeScheduledMeds) {
      if (isMedicationScheduledOnDate(med.days_of_week, dateStr)) {
        scheduledCount += med.schedule_times.length;
      }
    }

    const takenCount = takenByDate.get(dateStr) ?? 0;

    let status: MedicationDayStripStatus;
    if (scheduledCount === 0) {
      status = 'none';
    } else if (takenCount >= scheduledCount) {
      status = 'complete';
    } else if (takenCount > 0) {
      status = 'partial';
    } else if (dateStr < todayDateStr) {
      status = 'missed';
    } else {
      status = 'pending';
    }

    items.push({
      dateStr,
      weekdayShort,
      dayNumber,
      scheduledCount,
      takenCount,
      status,
    });
  }

  return items;
}

/**
 * Cuenta los días `'complete'` consecutivos desde el final de la tira,
 * saltando el último día si está `'pending'` o `'none'`, y saltando días `'none'`.
 */
export function computeMedicationWeeklyStreak(
  strip: readonly MedicationDayStripItem[],
): number {
  let streak = 0;
  for (let i = strip.length - 1; i >= 0; i -= 1) {
    const item = strip[i];
    if (i === strip.length - 1 && (item.status === 'pending' || item.status === 'none')) {
      continue;
    }
    if (item.status === 'none') {
      continue;
    }
    if (item.status === 'complete') {
      streak += 1;
      continue;
    }
    break;
  }
  return streak;
}
