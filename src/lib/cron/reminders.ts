import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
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

export interface WorkEventCandidate {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  user_id?: string | null;
  organization_id?: string | null;
  calendar_id?: string | null;
  employee_id?: string | null;
}

/**
 * Filtra eventos de trabajo aplicando reglas estrictas de aislamiento por usuario:
 * 1. Evento propio en un calendario de trabajo del usuario (sin organización).
 * 2. Evento asignado a un empleado vinculado al usuario o a su calendario legado.
 * 3. Evento de una organización activa que pertenezca a un empleado sin `user_id`
 *    cuyo nombre coincida con el cuadrante, o sin `employee_id` cuyo título coincida
 *    por palabra exacta con `rosterName`.
 */
export function filterWorkEventsForUser(params: {
  events: WorkEventCandidate[];
  userId: string;
  ownWorkCalendarIds: Set<string>;
  activeOrgIds: Set<string>;
  linkedEmployeeIds: Set<string>;
  linkedLegacyCalendarIds: Set<string>;
  rosterEmployeeIds: Set<string>;
  rosterName?: string | null;
}): WorkEventCandidate[] {
  const uniqueById = new Map<string, WorkEventCandidate>();
  const trimmedRosterName = params.rosterName?.trim() ?? '';

  for (const ev of params.events) {
    if (uniqueById.has(ev.id)) continue;

    const inActiveOrg = Boolean(ev.organization_id && params.activeOrgIds.has(ev.organization_id));

    const isOwnWorkEvent =
      !ev.organization_id &&
      ev.user_id === params.userId &&
      Boolean(ev.calendar_id && params.ownWorkCalendarIds.has(ev.calendar_id));

    const isLinkedEmployeeEvent =
      Boolean(ev.employee_id && params.linkedEmployeeIds.has(ev.employee_id)) &&
      (!ev.organization_id || inActiveOrg);

    const isLinkedLegacyCalendarEvent =
      Boolean(ev.calendar_id && params.linkedLegacyCalendarIds.has(ev.calendar_id)) &&
      (!ev.organization_id || inActiveOrg);

    const isActiveOrgRosterEvent =
      inActiveOrg &&
      (Boolean(ev.employee_id && params.rosterEmployeeIds.has(ev.employee_id)) ||
        (!ev.employee_id &&
          Boolean(trimmedRosterName) &&
          matchesRosterWord(ev.title, trimmedRosterName)));

    if (
      isOwnWorkEvent ||
      isLinkedEmployeeEvent ||
      isLinkedLegacyCalendarEvent ||
      isActiveOrgRosterEvent
    ) {
      uniqueById.set(ev.id, ev);
    }
  }

  return Array.from(uniqueById.values());
}

export type RemindersSupabaseClient = SupabaseClient<Database> | SupabaseClient;

export interface UserWorkContext {
  rosterName: string;
  ownWorkCalIds: string[];
  ownWorkCalIdSet: Set<string>;
  ownPersonalCalIds: string[];
  activeOrgIds: string[];
  activeOrgIdSet: Set<string>;
  linkedEmployeeIds: string[];
  linkedEmployeeIdSet: Set<string>;
  linkedLegacyCalIds: string[];
  linkedLegacyCalIdSet: Set<string>;
  rosterEmployeeIds: Set<string>;
}

interface CalendarRow {
  id: string;
  category: string;
}

interface MembershipRow {
  organization_id: string | null;
}

interface LinkedEmployeeRow {
  id: string;
  organization_id: string | null;
  legacy_calendar_id: string | null;
}

interface RosterEmployeeRow {
  id: string;
  full_name: string;
}

/**
 * Alias de compatibilidad hacia `isMissingSchemaError`.
 */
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
export async function resolveUserWorkContext(
  supabase: RemindersSupabaseClient,
  params: { userId: string; rosterName?: string | null },
): Promise<UserWorkContext> {
  const { userId } = params;
  const db = supabase as SupabaseClient;

  const [calRes, memRes, linkedRes] = await Promise.all([
    db
      .from('calendars')
      .select('id, category')
      .eq('user_id', userId)
      .is('deleted_at', null),
    db
      .from('memberships')
      .select('organization_id')
      .eq('user_id', userId)
      .eq('status', 'active'),
    db
      .from('employees')
      .select('id, organization_id, legacy_calendar_id')
      .eq('user_id', userId)
      .eq('is_active', true),
  ]);

  let userCalendars = (calRes.data as CalendarRow[] | null) ?? null;
  if (isMissingColumnError(calRes.error)) {
    const { data: fallbackCalendars } = await db
      .from('calendars')
      .select('id, category')
      .eq('user_id', userId);
    userCalendars = (fallbackCalendars as CalendarRow[] | null) ?? [];
  }

  let memberships = (memRes.data as MembershipRow[] | null) ?? null;
  if (isMissingColumnError(memRes.error)) {
    const { data: fallbackMemberships } = await db
      .from('memberships')
      .select('organization_id')
      .eq('user_id', userId);
    memberships = (fallbackMemberships as MembershipRow[] | null) ?? [];
  }

  const rawLinkedEmployees = (linkedRes.data as LinkedEmployeeRow[] | null) ?? [];

  const activeOrgIds = Array.from(
    new Set((memberships ?? []).map((m) => m.organization_id).filter((id): id is string => Boolean(id))),
  );
  const activeOrgIdSet = new Set(activeOrgIds);

  const linkedEmployees = rawLinkedEmployees.filter(
    (e) => !e.organization_id || activeOrgIdSet.has(e.organization_id),
  );

  const rosterName = params.rosterName?.trim() ?? '';
  const normalizedRosterName = rosterName ? normalizeRosterKey(rosterName) : '';
  const rosterEmployeeIds = new Set<string>();

  if (activeOrgIds.length > 0 && normalizedRosterName) {
    const { data: orgRosterEmployees } = await db
      .from('employees')
      .select('id, full_name')
      .in('organization_id', activeOrgIds)
      .is('user_id', null)
      .eq('is_active', true);

    for (const emp of (orgRosterEmployees as RosterEmployeeRow[] | null) ?? []) {
      if (normalizeRosterKey(emp.full_name) === normalizedRosterName) {
        rosterEmployeeIds.add(emp.id);
      }
    }
  }

  const ownWorkCalIds = (userCalendars ?? [])
    .filter((c) => c.category === 'work')
    .map((c) => c.id);
  const ownWorkCalIdSet = new Set(ownWorkCalIds);
  const ownPersonalCalIds = (userCalendars ?? [])
    .filter((c) => c.category !== 'work')
    .map((c) => c.id);
  const linkedEmployeeIds = linkedEmployees.map((e) => e.id);
  const linkedEmployeeIdSet = new Set(linkedEmployeeIds);
  const linkedLegacyCalIds = linkedEmployees
    .map((e) => e.legacy_calendar_id)
    .filter((id): id is string => Boolean(id));
  const linkedLegacyCalIdSet = new Set(linkedLegacyCalIds);

  return {
    rosterName,
    ownWorkCalIds,
    ownWorkCalIdSet,
    ownPersonalCalIds,
    activeOrgIds,
    activeOrgIdSet,
    linkedEmployeeIds,
    linkedEmployeeIdSet,
    linkedLegacyCalIds,
    linkedLegacyCalIdSet,
    rosterEmployeeIds,
  };
}

/**
 * Obtiene los eventos de trabajo del usuario mediante 4 subconsultas acotadas
 * y aplica el filtrado estricto anti-IDOR `filterWorkEventsForUser`.
 */
export async function fetchWorkEventsForUser(
  supabase: RemindersSupabaseClient,
  params: {
    userId: string;
    context: UserWorkContext;
    column: 'start_time' | 'end_time';
    rangeStart: string;
    rangeEnd: string;
    limitPerQuery?: number;
  },
): Promise<WorkEventCandidate[]> {
  const { userId, context, column, rangeStart, rangeEnd, limitPerQuery } = params;
  const limit = limitPerQuery ?? 100;
  const db = supabase as SupabaseClient;
  const selectCols = 'id, title, start_time, end_time, user_id, organization_id, calendar_id, employee_id';
  const queries: Array<PromiseLike<{ data: WorkEventCandidate[] | null }>> = [];

  if (context.ownWorkCalIds.length > 0) {
    queries.push(
      db
        .from('events')
        .select(selectCols)
        .eq('user_id', userId)
        .in('calendar_id', context.ownWorkCalIds)
        .gte(column, rangeStart)
        .lte(column, rangeEnd)
        .order(column, { ascending: true })
        .limit(limit),
    );
  }

  if (context.linkedEmployeeIds.length > 0) {
    queries.push(
      db
        .from('events')
        .select(selectCols)
        .in('employee_id', context.linkedEmployeeIds)
        .gte(column, rangeStart)
        .lte(column, rangeEnd)
        .order(column, { ascending: true })
        .limit(limit),
    );
  }

  if (context.linkedLegacyCalIds.length > 0) {
    queries.push(
      db
        .from('events')
        .select(selectCols)
        .in('calendar_id', context.linkedLegacyCalIds)
        .gte(column, rangeStart)
        .lte(column, rangeEnd)
        .order(column, { ascending: true })
        .limit(limit),
    );
  }

  if (
    context.activeOrgIds.length > 0 &&
    (context.rosterEmployeeIds.size > 0 || Boolean(context.rosterName))
  ) {
    queries.push(
      db
        .from('events')
        .select(selectCols)
        .in('organization_id', context.activeOrgIds)
        .gte(column, rangeStart)
        .lte(column, rangeEnd)
        .order(column, { ascending: true })
        .limit(limit),
    );
  }

  if (queries.length === 0) return [];
  const results = await Promise.all(queries);
  const combined: WorkEventCandidate[] = [];
  for (const res of results) {
    for (const ev of res.data ?? []) {
      combined.push(ev);
    }
  }

  return filterWorkEventsForUser({
    events: combined,
    userId,
    ownWorkCalendarIds: context.ownWorkCalIdSet,
    activeOrgIds: context.activeOrgIdSet,
    linkedEmployeeIds: context.linkedEmployeeIdSet,
    linkedLegacyCalendarIds: context.linkedLegacyCalIdSet,
    rosterEmployeeIds: context.rosterEmployeeIds,
    rosterName: context.rosterName || null,
  });
}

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
      url: '/meds#personal-notes',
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
    url: '/meds#personal-notes',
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
