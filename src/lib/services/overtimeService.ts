import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, OvertimeCompensationMode } from '@/types/database';
import type { Result } from '@/lib/types/result';
import {
  formatMinutesToHoursMinutes,
  formatMonthYearEs,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import { recordAuditEvent } from '@/lib/services/auditService';
import { computeNetShiftMinutes } from '@/lib/services/scheduleService';
import {
  isCoworkerGroupOnlyView,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { rejectApprovalSchema } from '@/lib/validation/hr';

type OvertimeEntry = Database['public']['Tables']['overtime_entries']['Row'];

/**
 * Indica si la vista de horas extras debe consultar el historial de fichajes.
 * En grupos de compañeras (coworker_group exclusivo) se omite para ahorrar consultas SSR.
 */
export function shouldLoadTimeClockForOvertime(
  organizations: OrganizationWithRole[],
): boolean {
  return !isCoworkerGroupOnlyView(organizations);
}

/**
 * Resuelve el estado inicial de una entrada de horas extras según el ámbito.
 * Personal o `coworker_group` se guardan como `approved`; `company` o desconocida como `pending`.
 */
export function resolveOvertimeInsertStatus(
  organizations: Array<Pick<OrganizationWithRole, 'id' | 'mode'>>,
  orgIdToSave: string | null | undefined,
): 'approved' | 'pending' {
  if (!orgIdToSave) return 'approved';
  const org = organizations.find((o) => o.id === orgIdToSave);
  if (org?.mode === 'coworker_group') return 'approved';
  return 'pending';
}

export type OvertimeQuickAction = 'now' | null;

/**
 * Valida con lista blanca estricta el parámetro `?quick=` de `/overtime`.
 */
export function parseOvertimeQuickParam(
  rawQuick: string | string[] | undefined,
): OvertimeQuickAction {
  const value = Array.isArray(rawQuick) ? rawQuick[0] : rawQuick;
  return value === 'now' ? 'now' : null;
}

export interface OvertimeSummary {
  earnedMinutes: number;
  usedMinutes: number;
  netMinutes: number;
}

export interface OvertimeCompensationSummary extends OvertimeSummary {
  earnedTimeOffMinutes: number;
  earnedPaidMinutes: number;
  recoverableNetMinutes: number;
  verifiedPaidMinutes: number;
  unverifiedPaidMinutes: number;
}

export type OvertimeCompensationSummaryInput = Pick<
  OvertimeEntry,
  'entry_type' | 'minutes'
> & {
  status?: string;
  voided_at?: string | null;
  compensation_mode?: OvertimeCompensationMode | string | null;
  payroll_verified?: boolean | null;
};

/**
 * Calcula el desglose de compensación diferenciando bolsa recuperable (`time_off`)
 * y horas abonadas en nómina (`paid`), excluyendo entradas anuladas o rechazadas.
 */
export function computeOvertimeCompensationSummary(
  entries: OvertimeCompensationSummaryInput[],
): OvertimeCompensationSummary {
  let earnedMinutes = 0;
  let usedMinutes = 0;
  let earnedTimeOffMinutes = 0;
  let earnedPaidMinutes = 0;
  let verifiedPaidMinutes = 0;
  let unverifiedPaidMinutes = 0;

  for (const entry of entries) {
    if (entry.voided_at || entry.status === 'rejected') continue;
    if (entry.entry_type === 'earned') {
      earnedMinutes += entry.minutes;
      if (entry.compensation_mode === 'paid') {
        earnedPaidMinutes += entry.minutes;
        if (entry.payroll_verified === true) {
          verifiedPaidMinutes += entry.minutes;
        } else {
          unverifiedPaidMinutes += entry.minutes;
        }
      } else {
        earnedTimeOffMinutes += entry.minutes;
      }
    } else {
      usedMinutes += entry.minutes;
    }
  }

  return {
    earnedMinutes,
    usedMinutes,
    netMinutes: earnedMinutes - usedMinutes,
    earnedTimeOffMinutes,
    earnedPaidMinutes,
    recoverableNetMinutes: earnedTimeOffMinutes - usedMinutes,
    verifiedPaidMinutes,
    unverifiedPaidMinutes,
  };
}

const ENTRY_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SHORT_MONTHS_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

/**
 * Normaliza el día de corte de nómina al rango entero seguro `[1, 28]` (por defecto `1`).
 */
export function normalizePayrollCutoffDay(cutoffDay?: number | null): number {
  if (typeof cutoffDay !== 'number' || !Number.isFinite(cutoffDay)) return 1;
  const truncated = Math.trunc(cutoffDay);
  if (truncated < 1 || truncated > 28) return 1;
  return truncated;
}

/**
 * Resuelve la clave cronológica `YYYY-MM` correspondiente al mes de cierre de nómina.
 */
export function resolvePayrollPeriodKey(
  entryDate: string,
  cutoffDay?: number | null,
): string | null {
  const match = ENTRY_DATE_RE.exec(entryDate);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const safeCutoff = normalizePayrollCutoffDay(cutoffDay);

  if (safeCutoff === 1) {
    return `${match[1]}-${match[2]}`;
  }

  if (day < safeCutoff) {
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  if (month === 12) {
    return `${year + 1}-01`;
  }

  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * Formatea en español una clave de periodo de nómina `YYYY-MM` según el día de corte.
 */
export function formatPayrollPeriodLabel(
  periodKey: string,
  cutoffDay?: number | null,
): string {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!match) return periodKey;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const safeCutoff = normalizePayrollCutoffDay(cutoffDay);

  if (safeCutoff === 1) {
    const label = formatMonthYearEs(year, month);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const startMonthLabel = SHORT_MONTHS_ES[prevMonth - 1] ?? '';
  const endMonthLabel = SHORT_MONTHS_ES[month - 1] ?? '';
  const endDay = safeCutoff - 1;

  if (prevYear !== year) {
    return `${safeCutoff} ${startMonthLabel} ${prevYear} – ${endDay} ${endMonthLabel} ${year}`;
  }

  return `${safeCutoff} ${startMonthLabel} – ${endDay} ${endMonthLabel} ${year}`;
}

/**
 * Estima el importe bruto orientativo en céntimos enteros para los minutos indicados.
 */
export function estimateGrossPayCents(
  minutes: number,
  hourlyRateCents?: number | null,
): number | null {
  if (
    hourlyRateCents == null ||
    !Number.isFinite(hourlyRateCents) ||
    hourlyRateCents < 0
  ) {
    return null;
  }
  if (minutes <= 0) return 0;
  return Math.round((minutes * hourlyRateCents) / 60);
}

export interface OvertimeCsvEntry {
  entry_date: string;
  entry_type: 'earned' | 'used';
  minutes: number;
  status?: string;
  voided_at?: string | null;
  notes: string | null;
}

const CSV_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/**
 * Neutraliza fórmulas peligrosas para Excel/LibreOffice (CSV/Formula Injection)
 * y escapa comillas dobles según RFC 4180.
 */
export function sanitizeCsvCell(value: string): string {
  const trimmed = value.trimStart();
  const safeValue =
    trimmed.length > 0 && CSV_FORMULA_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
      ? `'${value}`
      : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

/**
 * Genera un CSV compatible con Excel en español (BOM UTF-8 y separador ';').
 */
export function buildOvertimeCsv(entries: OvertimeCsvEntry[]): string {
  const header = ['Fecha', 'Tipo', 'Duracion', 'Minutos', 'Estado', 'Notas'].join(';');
  const rows = entries
    .filter((entry) => !entry.voided_at)
    .map((entry) => {
    const tipo = entry.entry_type === 'earned' ? 'Ganadas' : 'Disfrutadas';
    const sign = entry.entry_type === 'earned' ? '+' : '-';
    const duracion = `${sign}${formatMinutesToHoursMinutes(entry.minutes)}`;
    const minutos = String(entry.entry_type === 'earned' ? entry.minutes : -entry.minutes);
    const estado =
      entry.status === 'pending'
        ? 'Pendiente'
        : entry.status === 'rejected'
          ? 'Rechazada'
          : 'Aprobada';
    const notas = entry.notes ?? '';

    return [
      sanitizeCsvCell(entry.entry_date),
      sanitizeCsvCell(tipo),
      sanitizeCsvCell(duracion),
      sanitizeCsvCell(minutos),
      sanitizeCsvCell(estado),
      sanitizeCsvCell(notas),
    ].join(';');
  });

  return `\uFEFF${[header, ...rows].join('\n')}`;
}

export function computeOvertimeSummary(
  entries: Array<
    Pick<OvertimeEntry, 'entry_type' | 'minutes'> & { status?: string; voided_at?: string | null }
  >,
): OvertimeSummary {
  let earnedMinutes = 0;
  let usedMinutes = 0;

  for (const entry of entries) {
    if (entry.voided_at || entry.status === 'rejected') continue;
    if (entry.entry_type === 'earned') {
      earnedMinutes += entry.minutes;
    } else {
      usedMinutes += entry.minutes;
    }
  }

  return {
    earnedMinutes,
    usedMinutes,
    netMinutes: earnedMinutes - usedMinutes,
  };
}

export type MonthlyOvertimeSummaryInput = Pick<
  OvertimeEntry,
  'entry_date' | 'entry_type' | 'minutes'
> & {
  status?: string;
  voided_at?: string | null;
};

const YEAR_MONTH_RE = /^\d{4}-\d{2}$/;

/**
 * Agrupa los totales de horas extras por mes (`YYYY-MM`), excluyendo entradas anuladas o rechazadas.
 */
export function computeMonthlyOvertimeSummaries(
  entries: MonthlyOvertimeSummaryInput[],
): Record<string, OvertimeSummary> {
  const buckets: Record<string, OvertimeSummary> = {};

  for (const entry of entries) {
    if (entry.voided_at || entry.status === 'rejected') continue;
    const monthKey = entry.entry_date.slice(0, 7);
    if (!YEAR_MONTH_RE.test(monthKey)) continue;

    if (!buckets[monthKey]) {
      buckets[monthKey] = {
        earnedMinutes: 0,
        usedMinutes: 0,
        netMinutes: 0,
      };
    }

    if (entry.entry_type === 'earned') {
      buckets[monthKey].earnedMinutes += entry.minutes;
    } else {
      buckets[monthKey].usedMinutes += entry.minutes;
    }
    buckets[monthKey].netMinutes =
      buckets[monthKey].earnedMinutes - buckets[monthKey].usedMinutes;
  }

  return buckets;
}

export interface WorkEventOption {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  organization_id?: string | null;
  break_minutes?: number | null;
}

export interface FormattedWorkEventOption extends WorkEventOption {
  localDate: string;
  shortDateLabel: string;
  startTimeLabel: string;
  endTimeLabel: string;
  timeRangeLabel: string;
  optionLabel: string;
}

export interface PartitionedWorkEvents {
  sameDayEvents: FormattedWorkEventOption[];
  otherRecentEvents: FormattedWorkEventOption[];
  selectedEvent: FormattedWorkEventOption | null;
}

/**
 * Formatea y separa los turnos laborales entre los que coinciden con `entryDate`
 * (orden ascendente) y otros turnos recientes (orden descendente), descartando fechas inválidas.
 */
export function partitionWorkEventsForDate(params: {
  workEvents: WorkEventOption[];
  entryDate: string;
  timeZone: string;
  selectedEventId?: string | null;
}): PartitionedWorkEvents {
  const { workEvents, entryDate, timeZone, selectedEventId } = params;
  const byId = new Map<string, { item: FormattedWorkEventOption; startMs: number }>();

  for (const ev of workEvents) {
    if (byId.has(ev.id)) continue;
    const startMs = Date.parse(ev.start_time);
    const endMs = Date.parse(ev.end_time);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      continue;
    }

    const localDate = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    const shortDateLabel = formatShortDateEs(localDate);
    const startTimeLabel = formatTimeInZone(ev.start_time, timeZone);
    const endTimeLabel = formatTimeInZone(ev.end_time, timeZone);
    const timeRangeLabel = `${startTimeLabel} - ${endTimeLabel}`;
    const optionLabel = `${shortDateLabel} · ${ev.title} (${timeRangeLabel})`;

    byId.set(ev.id, {
      startMs,
      item: {
        ...ev,
        localDate,
        shortDateLabel,
        startTimeLabel,
        endTimeLabel,
        timeRangeLabel,
        optionLabel,
      },
    });
  }

  const sameDayBuckets: Array<{ item: FormattedWorkEventOption; startMs: number }> = [];
  const otherBuckets: Array<{ item: FormattedWorkEventOption; startMs: number }> = [];

  for (const entry of byId.values()) {
    if (entry.item.localDate === entryDate) {
      sameDayBuckets.push(entry);
    } else {
      otherBuckets.push(entry);
    }
  }

  sameDayBuckets.sort((a, b) => a.startMs - b.startMs);
  otherBuckets.sort((a, b) => b.startMs - a.startMs);

  const selectedEntry = selectedEventId ? byId.get(selectedEventId) : undefined;

  return {
    sameDayEvents: sameDayBuckets.map((entry) => entry.item),
    otherRecentEvents: otherBuckets.map((entry) => entry.item),
    selectedEvent: selectedEntry?.item ?? null,
  };
}

export const MAX_EXIT_CROSS_MIDNIGHT_MINUTES = 600;
export const MAX_EXIT_OVERTIME_MINUTES = 960;

export interface ComputeExitOvertimeParams {
  shiftEndIso: string;
  shiftStartIso?: string | null;
  actualExitTime: string;
  timeZone: string;
}

export type ExitOvertimeResult =
  | {
      ok: true;
      minutes: number;
      crossedMidnight: boolean;
      plannedEndTime: string;
      actualExitTime: string;
    }
  | {
      ok: false;
      error: string;
    };

const EXIT_TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseTime24hToMinutes(timeStr: string): number | null {
  const match = EXIT_TIME_24H_REGEX.exec(timeStr.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Calcula los minutos extra trabajados a partir de la hora real de salida (HH:MM)
 * comparada contra el fin previsto del turno en la zona horaria indicada.
 */
export function computeOvertimeMinutesFromExitTime(
  params: ComputeExitOvertimeParams,
): ExitOvertimeResult {
  const shiftEndMs = Date.parse(params.shiftEndIso);
  if (!Number.isFinite(shiftEndMs)) {
    return { ok: false, error: 'La hora de fin del turno seleccionado no es válida.' };
  }

  if (params.shiftStartIso !== undefined && params.shiftStartIso !== null && params.shiftStartIso !== '') {
    const shiftStartMs = Date.parse(params.shiftStartIso);
    if (!Number.isFinite(shiftStartMs) || shiftEndMs <= shiftStartMs) {
      return { ok: false, error: 'El rango horario del turno seleccionado no es válido.' };
    }
  }

  const trimmedExit = params.actualExitTime.trim();
  const exitMinutes = parseTime24hToMinutes(trimmedExit);
  if (exitMinutes === null) {
    return {
      ok: false,
      error: 'Introduce una hora de salida válida en formato 24h (HH:MM).',
    };
  }

  let plannedEndTime: string;
  try {
    plannedEndTime = formatTimeInZone(params.shiftEndIso, params.timeZone);
  } catch {
    return { ok: false, error: 'No se pudo interpretar la zona horaria del turno.' };
  }

  const plannedMinutes = parseTime24hToMinutes(plannedEndTime);
  if (plannedMinutes === null) {
    return { ok: false, error: 'No se pudo determinar la hora prevista de fin del turno.' };
  }

  const rawDiff = exitMinutes - plannedMinutes;
  if (rawDiff === 0) {
    return {
      ok: false,
      error: 'La hora de salida coincide con el fin del turno (0 minutos extra).',
    };
  }

  if (rawDiff < 0) {
    const crossedDiff = rawDiff + 24 * 60;
    if (crossedDiff > MAX_EXIT_CROSS_MIDNIGHT_MINUTES) {
      return {
        ok: false,
        error: 'La hora de salida es anterior al fin previsto del turno.',
      };
    }
    return {
      ok: true,
      minutes: crossedDiff,
      crossedMidnight: true,
      plannedEndTime,
      actualExitTime: trimmedExit,
    };
  }

  if (rawDiff > MAX_EXIT_OVERTIME_MINUTES) {
    return {
      ok: false,
      error: 'La diferencia calculada supera el máximo permitido de 16 horas (960 min).',
    };
  }

  return {
    ok: true,
    minutes: rawDiff,
    crossedMidnight: false,
    plannedEndTime,
    actualExitTime: trimmedExit,
  };
}

/**
 * Selecciona el turno más relevante de `todayStr` (en `timeZone`) para preseleccionarlo
 * al abrir un registro nuevo de horas extras.
 * Prioridad:
 * 1) Turno ya finalizado hoy (endMs <= nowMs), el más reciente primero.
 * 2) Turno en curso hoy (startMs <= nowMs < endMs), el que termina antes primero.
 * 3) Próximo turno de hoy (nowMs < startMs), el más cercano primero.
 */
export function selectDefaultTodayWorkEvent(params: {
  workEvents: WorkEventOption[];
  todayStr: string;
  timeZone: string;
  nowMs?: number;
}): WorkEventOption | null {
  const { workEvents, todayStr, timeZone, nowMs = Date.now() } = params;

  const finished: Array<{ ev: WorkEventOption; startMs: number; endMs: number }> = [];
  const inProgress: Array<{ ev: WorkEventOption; startMs: number; endMs: number }> = [];
  const upcoming: Array<{ ev: WorkEventOption; startMs: number; endMs: number }> = [];

  for (const ev of workEvents) {
    const startMs = Date.parse(ev.start_time);
    const endMs = Date.parse(ev.end_time);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    const startDateStr = getLocalDateParts(new Date(startMs), timeZone).dateStr;
    if (startDateStr !== todayStr) {
      continue;
    }

    if (endMs <= nowMs) {
      finished.push({ ev, startMs, endMs });
    } else if (startMs <= nowMs && nowMs < endMs) {
      inProgress.push({ ev, startMs, endMs });
    } else {
      upcoming.push({ ev, startMs, endMs });
    }
  }

  if (finished.length > 0) {
    finished.sort((a, b) => b.endMs - a.endMs);
    return finished[0].ev;
  }

  if (inProgress.length > 0) {
    inProgress.sort((a, b) => a.endMs - b.endMs);
    return inProgress[0].ev;
  }

  if (upcoming.length > 0) {
    upcoming.sort((a, b) => a.startMs - b.startMs);
    return upcoming[0].ev;
  }

  return null;
}

/**
 * Calcula los minutos extra usando la hora actual en `timeZone` como `actualExitTime`,
 * delegando en `computeOvertimeMinutesFromExitTime`.
 */
export function computeQuickExitOvertimeNow(params: {
  shiftEndIso: string;
  shiftStartIso?: string | null;
  now?: Date;
  timeZone: string;
}): ExitOvertimeResult {
  let actualExitTime: string;
  try {
    actualExitTime = getLocalDateParts(params.now ?? new Date(), params.timeZone).timeStr;
  } catch {
    return { ok: false, error: 'No se pudo interpretar la zona horaria del turno.' };
  }

  return computeOvertimeMinutesFromExitTime({
    shiftEndIso: params.shiftEndIso,
    shiftStartIso: params.shiftStartIso,
    actualExitTime,
    timeZone: params.timeZone,
  });
}

/**
 * Calcula la hora local `HH:MM` coherente tras sumar `extraMinutes` (1..1440)
 * al fin previsto del turno (`shiftEndIso`) en `timeZone`.
 * Devuelve `null` si `shiftEndIso` es inválido o `extraMinutes` está fuera de rango.
 */
export function computeExitTimeForOvertimeMinutes(params: {
  shiftEndIso: string;
  extraMinutes: number;
  timeZone: string;
}): string | null {
  const { shiftEndIso, extraMinutes, timeZone } = params;
  if (!Number.isInteger(extraMinutes) || extraMinutes < 1 || extraMinutes > 1440) {
    return null;
  }

  const shiftEndMs = Date.parse(shiftEndIso);
  if (!Number.isFinite(shiftEndMs)) {
    return null;
  }

  try {
    const exitDate = new Date(shiftEndMs + extraMinutes * 60_000);
    return getLocalDateParts(exitDate, timeZone).timeStr;
  } catch {
    return null;
  }
}

export async function reviewOvertimeEntry(
  supabase: SupabaseClient<Database>,
  entryId: string,
  status: 'approved' | 'rejected',
  reviewerId: string,
): Promise<Result<void>> {
  const { error } = await supabase
    .from('overtime_entries')
    .update({
      status,
      reviewed_by: reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', entryId);

  if (error) {
    return { ok: false, error: 'No se pudo actualizar el estado de la solicitud.' };
  }

  await recordAuditEvent(supabase, {
    actorId: reviewerId,
    action: `overtime_${status}`,
    entityType: 'overtime_entry',
    entityId: entryId,
    metadata: { status },
  });

  return { ok: true, data: undefined };
}

export interface ReviewOvertimeWithAuditParams {
  entryId: string;
  organizationId: string;
  status: 'approved' | 'rejected';
  reviewerId: string;
  reason?: string;
  adjustedMinutes?: number;
  previousMinutes?: number;
  existingNotes?: string | null;
}

/**
 * Revisa una solicitud de horas extras con validación de motivo (rechazo),
 * ajuste opcional de duración y registro completo en auditoría multi-tenant.
 */
export async function reviewOvertimeWithAudit(
  supabase: SupabaseClient<Database>,
  params: ReviewOvertimeWithAuditParams,
): Promise<Result<void>> {
  const baseNote = params.existingNotes?.trim() ?? '';

  if (params.status === 'rejected') {
    const parsed = rejectApprovalSchema.safeParse({ reason: params.reason ?? '' });
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Indica un motivo de rechazo válido.',
        code: 'VALIDATION_ERROR',
      };
    }

    const suffix = `[Rechazada: ${parsed.data.reason}]`;
    const nextNotes = baseNote ? `${baseNote}\n${suffix}` : suffix;

    const { error } = await supabase
      .from('overtime_entries')
      .update({
        status: 'rejected',
        reviewed_by: params.reviewerId,
        reviewed_at: new Date().toISOString(),
        notes: nextNotes,
      })
      .eq('id', params.entryId);

    if (error) {
      return {
        ok: false,
        error: error.message ?? 'No se pudo rechazar la solicitud.',
        code: error.code ?? 'UPDATE_ERROR',
      };
    }

    await recordAuditEvent(supabase, {
      organizationId: params.organizationId,
      actorId: params.reviewerId,
      action: 'overtime_rejected',
      entityType: 'overtime_entry',
      entityId: params.entryId,
      targetType: 'overtime_entry',
      targetId: params.entryId,
      metadata: {
        status: 'rejected',
        reason: parsed.data.reason,
      },
    });

    return { ok: true, data: undefined };
  }

  // Aprobación con ajuste de duración
  if (params.adjustedMinutes !== undefined) {
    const safeMinutes = Math.trunc(params.adjustedMinutes);
    if (!Number.isFinite(safeMinutes) || safeMinutes < 1 || safeMinutes > 1440) {
      return {
        ok: false,
        error: 'La duración ajustada debe estar entre 1 minuto y 24 horas.',
        code: 'VALIDATION_ERROR',
      };
    }

    const prevText =
      params.previousMinutes !== undefined
        ? formatMinutesToHoursMinutes(params.previousMinutes)
        : '—';
    const nextText = formatMinutesToHoursMinutes(safeMinutes);
    const trimmedReason = params.reason?.trim() ?? '';
    const suffix = trimmedReason
      ? `[Ajustada de ${prevText} a ${nextText}: ${trimmedReason}]`
      : `[Ajustada de ${prevText} a ${nextText}]`;
    const nextNotes = baseNote ? `${baseNote}\n${suffix}` : suffix;

    const { error } = await supabase
      .from('overtime_entries')
      .update({
        minutes: safeMinutes,
        status: 'approved',
        reviewed_by: params.reviewerId,
        reviewed_at: new Date().toISOString(),
        notes: nextNotes,
      })
      .eq('id', params.entryId);

    if (error) {
      return {
        ok: false,
        error: error.message ?? 'No se pudo ajustar y aprobar la solicitud.',
        code: error.code ?? 'UPDATE_ERROR',
      };
    }

    await recordAuditEvent(supabase, {
      organizationId: params.organizationId,
      actorId: params.reviewerId,
      action: 'overtime_adjusted',
      entityType: 'overtime_entry',
      entityId: params.entryId,
      targetType: 'overtime_entry',
      targetId: params.entryId,
      metadata: {
        status: 'approved',
        previous_minutes: params.previousMinutes ?? null,
        adjusted_minutes: safeMinutes,
        reason: trimmedReason || null,
      },
    });

    return { ok: true, data: undefined };
  }

  // Aprobación estándar
  const { error } = await supabase
    .from('overtime_entries')
    .update({
      status: 'approved',
      reviewed_by: params.reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', params.entryId);

  if (error) {
    return {
      ok: false,
      error: error.message ?? 'No se pudo aprobar la solicitud.',
      code: error.code ?? 'UPDATE_ERROR',
    };
  }

  await recordAuditEvent(supabase, {
    organizationId: params.organizationId,
    actorId: params.reviewerId,
    action: 'overtime_approved',
    entityType: 'overtime_entry',
    entityId: params.entryId,
    targetType: 'overtime_entry',
    targetId: params.entryId,
    metadata: { status: 'approved' },
  });

  return { ok: true, data: undefined };
}

export interface PayrollPeriodBounds {
  periodKey: string;
  periodLabel: string;
  periodStartDate: string;
  periodEndDate: string;
  periodDays: number;
}

/**
 * Calcula los límites exactos `[periodStartDate, periodEndDate]` y el número de días
 * del ciclo de nómina activo para `todayDateStr` según `cutoffDay`.
 */
export function resolvePayrollPeriodBounds(
  todayDateStr: string,
  cutoffDay?: number | null,
): PayrollPeriodBounds | null {
  const periodKey = resolvePayrollPeriodKey(todayDateStr, cutoffDay);
  if (!periodKey) return null;

  const [keyYearStr, keyMonthStr] = periodKey.split('-');
  const keyYear = Number(keyYearStr);
  const keyMonth = Number(keyMonthStr);
  if (!Number.isFinite(keyYear) || !Number.isFinite(keyMonth)) return null;

  const safeCutoff = normalizePayrollCutoffDay(cutoffDay);

  let startYear: number;
  let startMonth: number;
  let startDay: number;
  let endYear: number;
  let endMonth: number;
  let endDay: number;

  if (safeCutoff === 1) {
    startYear = keyYear;
    startMonth = keyMonth;
    startDay = 1;
    endYear = keyYear;
    endMonth = keyMonth;
    endDay = new Date(Date.UTC(keyYear, keyMonth, 0)).getUTCDate();
  } else {
    if (keyMonth === 1) {
      startYear = keyYear - 1;
      startMonth = 12;
    } else {
      startYear = keyYear;
      startMonth = keyMonth - 1;
    }
    startDay = safeCutoff;
    endYear = keyYear;
    endMonth = keyMonth;
    endDay = safeCutoff - 1;
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const periodStartDate = `${startYear}-${pad(startMonth)}-${pad(startDay)}`;
  const periodEndDate = `${endYear}-${pad(endMonth)}-${pad(endDay)}`;

  const startMs = Date.UTC(startYear, startMonth - 1, startDay);
  const endMs = Date.UTC(endYear, endMonth - 1, endDay);
  const periodDays = Math.round((endMs - startMs) / 86400000) + 1;

  return {
    periodKey,
    periodLabel: formatMonthYearEs(keyYear, keyMonth),
    periodStartDate,
    periodEndDate,
    periodDays,
  };
}

export interface PeriodPlannedVsActualPayroll {
  periodKey: string;
  periodLabel: string;
  periodStartDate: string;
  periodEndDate: string;
  periodDays: number;
  contractMinutes: number | null;
  effectiveContractMinutes: number | null;
  plannedMinutes: number;
  actualClockedMinutes: number;
  earnedApprovedMinutes: number;
  earnedPendingMinutes: number;
  earnedPaidMinutes: number;
  usedMinutes: number;
  netOvertimeMinutes: number;
  deltaActualVsPlannedMinutes: number;
  estimatedOvertimeGrossPayCents: number | null;
  sickLeaveDays: number;
  sickLeaveMinutes: number;
  justifiedAbsenceDays: number;
  justifiedAbsenceMinutes: number;
}

/**
 * Unifica en un único resumen del periodo de nómina:
 * - Horas de contrato prorrateadas (`weeklyContractHours * 60 * periodDays / 7`)
 * - Horas planificadas netas (`computeNetShiftMinutes` descontando `break_minutes`)
 * - Horas fichadas reales (`worked_minutes` de fichajes cerrados en el periodo)
 * - Horas extra del periodo (aprobadas, pendientes, abonables, disfrutadas y estimación bruta).
 */
export function computePeriodPlannedVsActualPayroll(params: {
  todayDateStr: string;
  timeZone: string;
  payrollCutoffDay?: number | null;
  hourlyRateCents?: number | null;
  weeklyContractHours?: number | null;
  workEvents: WorkEventOption[];
  clockEntries: Array<{
    clock_in: string;
    clock_out: string | null;
    worked_minutes: number | null;
  }>;
  overtimeEntries: Array<{
    entry_date: string;
    entry_type: 'earned' | 'used';
    compensation_mode?: string | null;
    minutes: number;
    status?: string | null;
    voided_at?: string | null;
  }>;
  absenceEntries?: ReadonlyArray<{
    entry_date: string;
    entry_type: string;
    days: number;
    absence_hours?: number | null;
  }>;
}): PeriodPlannedVsActualPayroll | null {
  const bounds = resolvePayrollPeriodBounds(params.todayDateStr, params.payrollCutoffDay);
  if (!bounds) return null;

  const contractMinutes =
    typeof params.weeklyContractHours === 'number' &&
    Number.isFinite(params.weeklyContractHours) &&
    params.weeklyContractHours > 0
      ? Math.round((params.weeklyContractHours * 60 * bounds.periodDays) / 7)
      : null;

  const plannedMinutesByDate = new Map<string, number>();
  for (const ev of params.workEvents) {
    const startDate = getLocalDateParts(new Date(ev.start_time), params.timeZone).dateStr;
    if (startDate < bounds.periodStartDate || startDate > bounds.periodEndDate) continue;
    const net = computeNetShiftMinutes(ev.start_time, ev.end_time, ev.break_minutes);
    plannedMinutesByDate.set(startDate, (plannedMinutesByDate.get(startDate) ?? 0) + net);
  }

  const absenceDates = new Set<string>();
  let sickLeaveDays = 0;
  let sickLeaveMinutes = 0;
  let justifiedAbsenceDays = 0;
  let justifiedAbsenceMinutes = 0;

  for (const absence of params.absenceEntries ?? []) {
    if (absence.entry_date < bounds.periodStartDate || absence.entry_date > bounds.periodEndDate) {
      continue;
    }
    if (absence.entry_type !== 'sick_leave' && absence.entry_type !== 'justified_absence') {
      continue;
    }
    absenceDates.add(absence.entry_date);

    const dayPlanned = plannedMinutesByDate.get(absence.entry_date) ?? 0;
    const resolvedMinutes =
      absence.absence_hours != null && Number.isFinite(absence.absence_hours)
        ? Math.round(absence.absence_hours * 60)
        : dayPlanned > 0
          ? dayPlanned
          : Math.round(((params.weeklyContractHours ?? 40) / 5) * 60 * absence.days);

    if (absence.entry_type === 'sick_leave') {
      sickLeaveDays += absence.days;
      sickLeaveMinutes += resolvedMinutes;
    } else {
      justifiedAbsenceDays += absence.days;
      justifiedAbsenceMinutes += resolvedMinutes;
    }
  }

  let plannedMinutes = 0;
  for (const [dateStr, mins] of plannedMinutesByDate.entries()) {
    if (absenceDates.has(dateStr)) continue;
    plannedMinutes += mins;
  }

  const effectiveContractMinutes =
    contractMinutes !== null
      ? Math.max(0, contractMinutes - sickLeaveMinutes - justifiedAbsenceMinutes)
      : null;

  let actualClockedMinutes = 0;
  for (const entry of params.clockEntries) {
    if (entry.clock_out === null) continue;
    const localDate = getLocalDateParts(new Date(entry.clock_in), params.timeZone).dateStr;
    if (localDate < bounds.periodStartDate || localDate > bounds.periodEndDate) continue;
    actualClockedMinutes += Math.max(0, entry.worked_minutes ?? 0);
  }

  let earnedApprovedMinutes = 0;
  let earnedPendingMinutes = 0;
  let earnedPaidMinutes = 0;
  let usedMinutes = 0;

  for (const entry of params.overtimeEntries) {
    if (entry.voided_at || entry.status === 'rejected') continue;
    if (resolvePayrollPeriodKey(entry.entry_date, params.payrollCutoffDay) !== bounds.periodKey) {
      continue;
    }

    if (entry.entry_type === 'used') {
      usedMinutes += entry.minutes;
    } else if (entry.status === 'pending') {
      earnedPendingMinutes += entry.minutes;
    } else {
      earnedApprovedMinutes += entry.minutes;
      if (entry.compensation_mode === 'paid') {
        earnedPaidMinutes += entry.minutes;
      }
    }
  }

  return {
    ...bounds,
    contractMinutes,
    effectiveContractMinutes,
    plannedMinutes,
    actualClockedMinutes,
    earnedApprovedMinutes,
    earnedPendingMinutes,
    earnedPaidMinutes,
    usedMinutes,
    netOvertimeMinutes: earnedApprovedMinutes - usedMinutes,
    deltaActualVsPlannedMinutes: actualClockedMinutes - plannedMinutes,
    estimatedOvertimeGrossPayCents: estimateGrossPayCents(
      earnedPaidMinutes,
      params.hourlyRateCents,
    ),
    sickLeaveDays,
    sickLeaveMinutes,
    justifiedAbsenceDays,
    justifiedAbsenceMinutes,
  };
}

/**
 * Convierte un saldo en minutos a una etiqueta equivalente en jornadas laborales
 * usando la jornada semanal configurada (40h por defecto).
 */
export function formatMinutesAsWorkdaysLabel(
  minutes: number,
  weeklyContractHours?: number | null,
): string | null {
  if (!Number.isFinite(minutes) || minutes === 0) return null;
  const safeWeekly =
    weeklyContractHours && weeklyContractHours > 0 ? weeklyContractHours : 40;
  const dailyMinutes = (safeWeekly / 5) * 60;
  const workdays = Math.abs(minutes) / dailyMinutes;
  const roundedOneDecimal = Math.round(workdays * 10) / 10;
  const formatted = workdays.toLocaleString('es-ES', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const unit = roundedOneDecimal === 1 ? 'jornada' : 'jornadas';
  const sign = minutes < 0 ? '-' : '';
  const weeklyLabel = Number.isInteger(safeWeekly)
    ? String(safeWeekly)
    : safeWeekly.toLocaleString('es-ES', { maximumFractionDigits: 1 });
  return `≈ ${sign}${formatted} ${unit} (base ${weeklyLabel}h/sem)`;
}

export interface LeaveExpiryAlert {
  id: string;
  severity: 'warning' | 'info';
  message: string;
}

/**
 * Calcula alertas de caducidad anual de vacaciones y festivos pendientes
 * dentro de los últimos 60 días del año (noviembre-diciembre).
 */
export function computeLeaveExpiryAlerts(params: {
  todayDateStr: string;
  vacationRemainingDays: number;
  pendingHolidayCompensationDays: number;
  year: number;
}): LeaveExpiryAlert[] {
  const { todayDateStr, vacationRemainingDays, pendingHolidayCompensationDays, year } = params;
  const currentYear = Number(todayDateStr.slice(0, 4));
  if (!Number.isFinite(currentYear) || year !== currentYear) return [];

  const todayMs = Date.parse(`${todayDateStr}T00:00:00Z`);
  const yearEndMs = Date.parse(`${year}-12-31T00:00:00Z`);
  if (!Number.isFinite(todayMs) || !Number.isFinite(yearEndMs)) return [];

  const daysLeft = Math.round((yearEndMs - todayMs) / 86_400_000);
  if (daysLeft < 0 || daysLeft > 60) return [];

  const severity: 'warning' | 'info' = daysLeft <= 30 ? 'warning' : 'info';
  const alerts: LeaveExpiryAlert[] = [];

  if (vacationRemainingDays > 0) {
    const daysLabel = Number.isInteger(vacationRemainingDays)
      ? String(vacationRemainingDays)
      : vacationRemainingDays.toFixed(1);
    alerts.push({
      id: 'vacation-expiry',
      severity,
      message: `Tienes ${daysLabel} ${vacationRemainingDays === 1 ? 'día' : 'días'} de vacaciones sin disfrutar antes del 31 de diciembre (quedan ${daysLeft} días).`,
    });
  }

  if (pendingHolidayCompensationDays > 0) {
    const daysLabel = Number.isInteger(pendingHolidayCompensationDays)
      ? String(pendingHolidayCompensationDays)
      : pendingHolidayCompensationDays.toFixed(1);
    alerts.push({
      id: 'holiday-expiry',
      severity,
      message: `Tienes ${daysLabel} ${pendingHolidayCompensationDays === 1 ? 'festivo pendiente' : 'festivos pendientes'} de compensar antes del cierre anual.`,
    });
  }

  return alerts;
}
