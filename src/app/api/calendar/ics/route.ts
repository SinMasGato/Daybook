import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  buildIcalCalendar,
  filterIcalEventsForFeed,
  isCompanyManager,
  isValidIcalToken,
} from '@/lib/export/ical';
import { fetchWorkEventsForUser, resolveUserWorkContext } from '@/lib/services/workContextService';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  checkAdminUserRateLimit,
  checkInMemoryIpRateLimit,
} from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

type IcalEventRow = {
  id: string;
  user_id?: string | null;
  calendar_id: string;
  title: string;
  notes: string | null;
  start_time: string;
  end_time: string;
  created_at?: string;
};

type RawMembershipRow = {
  organization_id: string;
  role: string;
  organizations?: { id: string; mode?: string | null } | Array<{ id: string; mode?: string | null }> | null;
};

function getOrganizationMode(organizations: RawMembershipRow['organizations']): string | null {
  if (!organizations) return null;
  if (Array.isArray(organizations)) {
    return organizations[0]?.mode ?? null;
  }
  return organizations.mode ?? null;
}

/**
 * Feed iCal (.ics) de solo lectura autenticado por token largo y revocable por usuario.
 * Permite suscribirse desde Apple Calendar o Google Calendar sin OAuth bidireccional.
 */
export async function GET(request: NextRequest) {
  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';

  if (
    !checkInMemoryIpRateLimit({
      key: `calendar_ics_ip:${clientIp}`,
      maxRequests: 30,
      windowSeconds: 300,
    })
  ) {
    return NextResponse.json(
      { error: 'Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.' },
      { status: 429 },
    );
  }

  const token = request.nextUrl.searchParams.get('token')?.trim() ?? '';
  if (!isValidIcalToken(token)) {
    return NextResponse.json({ error: 'Token iCal inválido.' }, { status: 401 });
  }

  try {
    const admin = createAdminClient();
    let settings: { user_id: string; roster_name?: string | null } | null = null;
    let settingsError: unknown = null;

    const settingsRes = await admin
      .from('user_settings')
      .select('user_id, roster_name')
      .eq('ical_token', token)
      .maybeSingle();

    if (settingsRes.error && isMissingSchemaError(settingsRes.error)) {
      const fallbackRes = await admin
        .from('user_settings')
        .select('user_id')
        .eq('ical_token', token)
        .maybeSingle();
      settings = fallbackRes.data ? { user_id: fallbackRes.data.user_id, roster_name: null } : null;
      settingsError = fallbackRes.error;
    } else {
      settings = settingsRes.data;
      settingsError = settingsRes.error;
    }

    if (settingsError || !settings?.user_id) {
      return NextResponse.json({ error: 'Suscripción iCal no autorizada o revocada.' }, { status: 401 });
    }

    const userId = settings.user_id;
    const rosterName = settings.roster_name ?? null;

    const allowedForUser = await checkAdminUserRateLimit(admin, {
      userId,
      endpoint: 'calendar_ics',
      maxRequests: 60,
      windowSeconds: 300,
    });

    if (!allowedForUser) {
      return NextResponse.json(
        { error: 'Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.' },
        { status: 429 },
      );
    }

    let rawMemberships: RawMembershipRow[] = [];
    const membershipRes = await admin
      .from('memberships')
      .select('organization_id, role, organizations(id, mode)')
      .eq('user_id', userId)
      .eq('status', 'active');

    if (membershipRes.error && isMissingSchemaError(membershipRes.error)) {
      const fallbackMemberships = await admin
        .from('memberships')
        .select('organization_id, role')
        .eq('user_id', userId);
      rawMemberships = (fallbackMemberships.data ?? []) as RawMembershipRow[];
    } else {
      rawMemberships = (membershipRes.data ?? []) as RawMembershipRow[];
    }

    const normalizedMemberships = rawMemberships.map((m) => ({
      organizationId: m.organization_id,
      role: m.role,
      status: 'active' as const,
      organizationMode: getOrganizationMode(m.organizations),
    }));

    const now = new Date();
    const fromIso = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const toIso = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();

    const calendarMap = new Map<string, string>();
    let filteredEvents: IcalEventRow[] = [];

    if (!isCompanyManager(normalizedMemberships)) {
      const workContext = await resolveUserWorkContext(admin, { userId, rosterName });
      const workEvents = await fetchWorkEventsForUser(admin, {
        userId,
        context: workContext,
        column: 'start_time',
        rangeStart: fromIso,
        rangeEnd: toIso,
        limitPerQuery: 250,
      });

      let personalEvents: IcalEventRow[] = [];
      if (workContext.ownPersonalCalIds.length > 0) {
        const { data } = await admin
          .from('events')
          .select('id, user_id, calendar_id, title, notes, start_time, end_time, created_at')
          .eq('user_id', userId)
          .in('calendar_id', workContext.ownPersonalCalIds)
          .gte('end_time', fromIso)
          .lte('start_time', toIso)
          .limit(250);
        personalEvents = (data ?? []) as IcalEventRow[];
      }

      const { data: ownedCalendars } = await admin
        .from('calendars')
        .select('id, name, deleted_at, organization_id')
        .eq('user_id', userId);

      let orgCalendars: typeof ownedCalendars = [];
      if (workContext.activeOrgIds.length > 0) {
        const { data } = await admin
          .from('calendars')
          .select('id, name, deleted_at, organization_id')
          .in('organization_id', workContext.activeOrgIds);
        orgCalendars = data ?? [];
      }

      for (const cal of [...(ownedCalendars ?? []), ...(orgCalendars ?? [])]) {
        if (cal.deleted_at) continue;
        calendarMap.set(cal.id, cal.name);
      }

      const activeCalendarIds = new Set(calendarMap.keys());
      filteredEvents = filterIcalEventsForFeed({
        events: [...(workEvents as IcalEventRow[]), ...personalEvents],
        viewerUserId: userId,
        activeCalendarIds,
        stripOtherUserNotes: true,
      });
    } else {
      const companyManagerOrgIds = normalizedMemberships
        .filter((m) => isCompanyManager([m]))
        .map((m) => m.organizationId);

      const { data: ownedCalendars } = await admin
        .from('calendars')
        .select('id, name, deleted_at, organization_id')
        .eq('user_id', userId);

      let orgCalendars: typeof ownedCalendars = [];
      if (companyManagerOrgIds.length > 0) {
        const { data } = await admin
          .from('calendars')
          .select('id, name, deleted_at, organization_id')
          .in('organization_id', companyManagerOrgIds);
        orgCalendars = data ?? [];
      }

      for (const cal of [...(ownedCalendars ?? []), ...(orgCalendars ?? [])]) {
        if (cal.deleted_at) continue;
        calendarMap.set(cal.id, cal.name);
      }

      const activeCalendarIds = new Set(calendarMap.keys());
      const calendarIds = Array.from(activeCalendarIds);
      let rawEvents: IcalEventRow[] = [];

      if (calendarIds.length > 0) {
        const { data: eventsData } = await admin
          .from('events')
          .select('id, user_id, calendar_id, title, notes, start_time, end_time, created_at')
          .in('calendar_id', calendarIds)
          .gte('end_time', fromIso)
          .lte('start_time', toIso)
          .order('start_time', { ascending: true })
          .limit(500);

        rawEvents = (eventsData ?? []) as IcalEventRow[];
      }

      filteredEvents = filterIcalEventsForFeed({
        events: rawEvents,
        viewerUserId: userId,
        activeCalendarIds,
        stripOtherUserNotes: true,
      });
    }

    const icsBody = buildIcalCalendar({
      calendarName: 'Daybook · Turnos y Agenda',
      events: filteredEvents.map((ev) => ({
        id: ev.id,
        title: ev.title,
        notes: ev.notes,
        calendarName: calendarMap.get(ev.calendar_id) ?? null,
        start_time: ev.start_time,
        end_time: ev.end_time,
        created_at: ev.created_at,
      })),
      now,
    });

    return new NextResponse(icsBody, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="daybook-calendario.ics"',
        'Cache-Control': 'no-store, private',
      },
    });
  } catch {
    return NextResponse.json({ error: 'No se pudo generar el feed iCal.' }, { status: 500 });
  }
}