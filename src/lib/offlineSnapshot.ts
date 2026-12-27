export interface CachedSnapshot {
  dateStr: string;
  eventsCount: number;
  plannedMinutesToday: number;
  netMinutes: number;
  nextShiftLabel: string | null;
  nextMedLabel: string | null;
  savedAt: string;
}

function isOptionalString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/**
 * Valida y parsea el snapshot diario guardado en localStorage.
 * Devuelve null si el JSON es inválido, faltan tipos esperados o la fecha no coincide.
 */
export function parseValidTodaySnapshot(
  raw: string | null,
  expectedDateStr: string,
): CachedSnapshot | null {
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;

  const record = parsed as Record<string, unknown>;
  if (record.dateStr !== expectedDateStr) return null;

  const {
    eventsCount,
    plannedMinutesToday,
    netMinutes,
    nextShiftLabel,
    nextMedLabel,
    savedAt,
  } = record;

  if (
    typeof eventsCount !== 'number' ||
    !Number.isFinite(eventsCount) ||
    typeof plannedMinutesToday !== 'number' ||
    !Number.isFinite(plannedMinutesToday) ||
    typeof netMinutes !== 'number' ||
    !Number.isFinite(netMinutes) ||
    typeof savedAt !== 'string' ||
    !isOptionalString(nextShiftLabel) ||
    !isOptionalString(nextMedLabel)
  ) {
    return null;
  }

  return {
    dateStr: expectedDateStr,
    eventsCount,
    plannedMinutesToday,
    netMinutes,
    nextShiftLabel,
    nextMedLabel,
    savedAt,
  };
}
