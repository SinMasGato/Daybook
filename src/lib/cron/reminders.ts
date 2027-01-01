import crypto from 'node:crypto';
import { matchesRosterWord, normalizeRosterKey } from '@/lib/rosterMatching';
import { isMissingSchemaError } from '@/lib/services/organizationService';

export { matchesRosterWord, normalizeRosterKey };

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

export const PERSONAL_24H_MIN_MINUTES = 1410;
export const PERSONAL_24H_MAX_MINUTES = 1455;
export const PERSONAL_30M_MIN_MINUTES = SHIFT_30M_MIN_MINUTES;
export const PERSONAL_30M_MAX_MINUTES = SHIFT_30M_MAX_MINUTES;

export type ShiftReminderWindow = '1h' | '30m';
export type PersonalReminderWindow = '24h' | '30m';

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
 * Clasifica un evento personal próximo en su ventana de recordatorio:
 * - '24h': entre 1410 y 1455 minutos antes (inclusive, ~24h).
 * - '30m': entre 15 y 45 minutos antes (inclusive).
 */
export function classifyPersonalReminderWindow(
  startIso: string,
  nowMs: number,
): PersonalReminderWindow | null {
  if (isUpcomingInWindow(startIso, nowMs, PERSONAL_24H_MIN_MINUTES, PERSONAL_24H_MAX_MINUTES)) {
    return '24h';
  }
  if (isUpcomingInWindow(startIso, nowMs, PERSONAL_30M_MIN_MINUTES, PERSONAL_30M_MAX_MINUTES)) {
    return '30m';
  }
  return null;
}

/**
 * Formatea `target_time` para deduplicar avisos de eventos personales en `notification_logs`.
 */
export function formatPersonalNotificationTargetTime(
  localTimeStr: string,
  window: PersonalReminderWindow,
): string {
  return window === '24h' ? `${localTimeStr}#24h` : localTimeStr;
}

/**
 * Indica si el usuario tiene una baja médica/laboral o ausencia justificada
 * registrada en `localDateStr` para silenciar avisos de turno y horas extras.
 */
export function isUserOnAbsenceDate(
  entries: ReadonlyArray<{ entry_date: string; entry_type: string }>,
  localDateStr: string,
): boolean {
  return entries.some(
    (entry) =>
      entry.entry_date === localDateStr &&
      (entry.entry_type === 'sick_leave' || entry.entry_type === 'justified_absence'),
  );
}

export {
  type WorkEventCandidate,
  type WorkContextSupabaseClient,
  type RemindersSupabaseClient,
  type UserWorkContext,
  filterWorkEventsForUser,
  resolveUserWorkContext,
  fetchWorkEventsForUser,
} from '@/lib/services/workContextService';

export const isMissingColumnError = isMissingSchemaError;

/**
 * Determina si deben enviarse recordatorios de medicación según la preferencia del usuario.
 */
export function shouldSendMedicationReminders(
  settings?: { show_medications?: boolean | null } | null,
): boolean {
  return settings?.show_medications ?? true;
}

/**
 * Clasifica el resultado del insert de reserva en `notification_logs`.
 */
export function classifyNotificationReserveError(
  error: { code?: string | null } | null | undefined,
  hasInsertedRow: boolean,
): { status: 'reserved' | 'duplicate' | 'error'; errorCode?: string } {
  if (!error && hasInsertedRow) {
    return { status: 'reserved' };
  }
  if (error?.code === '23505') {
    return { status: 'duplicate' };
  }
  if (error?.code === '23514') {
    return { status: 'error', errorCode: '23514' };
  }
  return { status: 'error', errorCode: error?.code ?? undefined };
}

/**
 * Resuelve el contexto laboral del usuario (calendarios propios, membresías activas,
 * empleados vinculados y coincidencias de cuadrante en organizaciones activas).
 */

export const PERSONAL_NOTE_REMINDER_TIME = '09:00';
export const PERSONAL_NOTE_WINDOW_MINUTES = 25;
export const PERSONAL_NOTE_REMINDER_CATEGORIES = ['appointment', 'reminder'] as const;

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
}

/**
 * Determina si los avisos Push deben enmascararse para no exponer PII/PHI en pantalla bloqueada.
 */
export function shouldMaskPushContent(
  settings?: { push_discrete_mode?: boolean | null } | null,
): boolean {
  return settings?.push_discrete_mode === true;
}

/**
 * Construye el payload de recordatorio de medicación respetando el modo discreto.
 */
export function buildMedicationReminderPayload(params: {
  name: string;
  dosage?: string | null;
  time: string;
  discrete: boolean;
}): PushNotificationPayload {
  if (params.discrete) {
    return {
      title: 'Recordatorio Daybook',
      body: 'Tienes una toma programada pendiente.',
      url: '/meds',
    };
  }
  return {
    title: `Medicina: ${params.name}`,
    body: params.dosage
      ? `Toma programada a las ${params.time} (${params.dosage}).`
      : `Toma programada a las ${params.time}.`,
    url: '/meds',
  };
}

/**
 * Construye el payload de recordatorio de turno próximo (1h o 30m) respetando el modo discreto.
 */
export function buildShiftReminderPayload(params: {
  window: ShiftReminderWindow;
  title: string;
  startTimeStr: string;
  discrete: boolean;
}): PushNotificationPayload {
  if (params.discrete) {
    return {
      title: 'Daybook',
      body: 'Tienes un recordatorio de turno pendiente.',
      url: '/',
    };
  }
  if (params.window === '1h') {
    return {
      title: 'Turno en 1 hora',
      body: `"${params.title}" empieza a las ${params.startTimeStr}. Prepárate con tiempo.`,
      url: '/',
    };
  }
  return {
    title: 'Hora de salir a trabajar',
    body: `"${params.title}" empieza a las ${params.startTimeStr}. ¡Ya es hora de salir!`,
    url: '/',
  };
}

/**
 * Construye el payload de recordatorio de evento personal (24h o 30m) respetando el modo discreto.
 */
export function buildPersonalEventReminderPayload(params: {
  window: PersonalReminderWindow;
  title: string;
  startTimeStr: string;
  discrete: boolean;
}): PushNotificationPayload {
  if (params.discrete) {
    return {
      title: 'Recordatorio Daybook',
      body: 'Tienes un evento pendiente.',
      url: '/calendar?scope=personal',
    };
  }
  if (params.window === '24h') {
    return {
      title: 'Recordatorio para mañana',
      body: `"${params.title}" es mañana a las ${params.startTimeStr}.`,
      url: '/calendar?scope=personal',
    };
  }
  return {
    title: 'Recordatorio personal',
    body: `"${params.title}" empieza a las ${params.startTimeStr}.`,
    url: '/calendar?scope=personal',
  };
}

/**
 * Construye el payload de recordatorio de horas extras tras finalizar un turno respetando el modo discreto.
 */
export function buildOvertimeCheckReminderPayload(params: {
  title: string;
  discrete: boolean;
}): PushNotificationPayload {
  if (params.discrete) {
    return {
      title: 'Daybook',
      body: 'Tienes un registro horario pendiente.',
      url: '/overtime?new=true',
    };
  }
  return {
    title: '¿Hiciste horas extras hoy?',
    body: `Terminaste "${params.title}". ¿Hiciste horas extras hoy? Apúntalas aquí.`,
    url: '/overtime?new=true',
  };
}

/**
 * Construye el aviso matutino resumen de apuntes personales sin incluir texto clínico ni títulos (Zero-PII).
 */
export function buildPersonalNoteReminderPayload(counts: {
  appointments: number;
  reminders: number;
  discrete?: boolean;
}): PushNotificationPayload | null {
  const appointments = Math.max(0, Math.floor(counts.appointments));
  const reminders = Math.max(0, Math.floor(counts.reminders));

  if (appointments === 0 && reminders === 0) return null;

  if (counts.discrete === true) {
    return {
      title: 'Daybook',
      body: 'Tienes apuntes pendientes para hoy.',
      url: '/notes',
    };
  }

  let body: string;
  if (appointments > 0 && reminders === 0) {
    body =
      appointments === 1
        ? 'Tienes 1 cita apuntada para hoy.'
        : `Tienes ${appointments} citas apuntadas para hoy.`;
  } else if (reminders > 0 && appointments === 0) {
    body =
      reminders === 1
        ? 'Tienes 1 recordatorio apuntado para hoy.'
        : `Tienes ${reminders} recordatorios apuntados para hoy.`;
  } else {
    body = `Tienes ${appointments} ${appointments === 1 ? 'cita' : 'citas'} y ${reminders} ${reminders === 1 ? 'recordatorio' : 'recordatorios'} apuntados para hoy.`;
  }

  return {
    title: 'Agenda de hoy',
    body,
    url: '/notes',
  };
}

export const PAYROLL_CUTOFF_REMINDER_TIME = '10:00';
export const PAYROLL_CUTOFF_WINDOW_MINUTES = 25;

/**
 * Comprueba si `localDateStr` (`YYYY-MM-DD`) corresponde al día de corte de nómina.
 * Si el mes tiene menos días que `payrollCutoffDay`, se ajusta al último día del mes.
 */
export function isPayrollCutoffDay(localDateStr: string, payrollCutoffDay: number): boolean {
  const parts = localDateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return false;
  const [year, month, day] = parts;
  const clampedCutoff = Math.max(1, Math.min(31, Math.trunc(payrollCutoffDay || 1)));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const effectiveCutoffDay = Math.min(clampedCutoff, daysInMonth);
  return day === effectiveCutoffDay;
}

/**
 * Construye el payload Web Push de cierre mensual de nómina.
 * Devuelve `null` si no hay registros pendientes de verificar.
 */
export function buildPayrollCutoffReminderPayload(params: {
  cutoffDay: number;
  pendingVerificationCount: number;
  discrete?: boolean;
}): PushNotificationPayload | null {
  const { cutoffDay, pendingVerificationCount, discrete = false } = params;
  if (pendingVerificationCount <= 0) return null;

  if (discrete) {
    return {
      title: 'Daybook',
      body: 'Tienes un aviso de cierre pendiente de revisar.',
      url: '/overtime?cutoff=review',
    };
  }

  const label =
    pendingVerificationCount === 1
      ? '1 registro pendiente de verificar'
      : `${pendingVerificationCount} registros pendientes de verificar`;

  return {
    title: 'Cierre de nómina',
    body: `Hoy es día de corte (${cutoffDay}). Tienes ${label} en este periodo.`,
    url: '/overtime?cutoff=review',
  };
}

export const OPEN_CLOCK_GRACE_MS = 60 * 60_000;
export const OPEN_CLOCK_FREE_SHIFT_MS = 13 * 60 * 60_000;

/**
 * Determina si un fichaje abierto ha superado el margen tras el fin teórico
 * (+1h) o el límite de turno libre (13h desde la entrada).
 */
export function isOpenClockEntryOverdue(
  entry: { clock_in: string; clock_out: string | null; planned_end?: string | null },
  nowMs: number,
): boolean {
  if (entry.clock_out !== null) return false;
  if (entry.planned_end) {
    const plannedEndMs = Date.parse(entry.planned_end);
    if (Number.isFinite(plannedEndMs)) {
      return nowMs >= plannedEndMs + OPEN_CLOCK_GRACE_MS;
    }
  }
  const clockInMs = Date.parse(entry.clock_in);
  if (!Number.isFinite(clockInMs)) return false;
  return nowMs >= clockInMs + OPEN_CLOCK_FREE_SHIFT_MS;
}

/**
 * Construye el payload Push para recordar cerrar un fichaje abierto.
 */
export function buildOpenClockReminderPayload(params: {
  clockInTimeStr: string;
  discrete?: boolean;
}): PushNotificationPayload {
  if (params.discrete) {
    return {
      title: 'Daybook',
      body: 'Tienes un fichaje pendiente de cerrar.',
      url: '/',
    };
  }
  return {
    title: '¿Olvidaste fichar la salida?',
    body: `Tu fichaje abierto desde las ${params.clockInTimeStr} sigue activo. Revísalo y ajústalo si ya terminaste.`,
    url: '/',
  };
}
