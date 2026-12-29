import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { matchesRosterWord, normalizeRosterKey } from '@/lib/rosterMatching';
import { isMissingSchemaError } from '@/lib/services/organizationService';

export interface WorkEventCandidate {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  user_id?: string | null;
  organization_id?: string | null;
  calendar_id?: string | null;
  employee_id?: string | null;
  break_minutes?: number | null;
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

export type WorkContextSupabaseClient = SupabaseClient<Database> | SupabaseClient;
export type RemindersSupabaseClient = WorkContextSupabaseClient;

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

export async function resolveUserWorkContext(
  supabase: WorkContextSupabaseClient,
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
  if (isMissingSchemaError(calRes.error)) {
    const { data: fallbackCalendars } = await db
      .from('calendars')
      .select('id, category')
      .eq('user_id', userId);
    userCalendars = (fallbackCalendars as CalendarRow[] | null) ?? [];
  }

  let memberships = (memRes.data as MembershipRow[] | null) ?? null;
  if (isMissingSchemaError(memRes.error)) {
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
  supabase: WorkContextSupabaseClient,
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
  const selectCols =
    'id, title, start_time, end_time, user_id, organization_id, calendar_id, employee_id, break_minutes';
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
