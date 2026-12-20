import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildIcalCalendar, isValidIcalToken } from '@/lib/export/ical';

export const dynamic = 'force-dynamic';

/**
 * Feed iCal (.ics) de solo lectura autenticado por token largo y revocable por usuario.
 * Permite suscribirse desde Apple Calendar o Google Calendar sin OAuth bidireccional.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token')?.trim() ?? '';
  if (!isValidIcalToken(token)) {
    return NextResponse.json({ error: 'Token iCal inválido.' }, { status: 401 });
  }

  try {
    const admin = createAdminClient();
    const { data: settings, error: settingsError } = await admin
      .from('user_settings')
      .select('user_id')
      .eq('ical_token', token)
      .maybeSingle();

    if (settingsError || !settings?.user_id) {
      return NextResponse.json({ error: 'Suscripción iCal no autorizada o revocada.' }, { status: 401 });
    }

    const userId = settings.user_id;
    const { data: memberships } = await admin
      .from('memberships')
      .select('organization_id')
      .eq('user_id', userId);

    const orgIds = (memberships ?? []).map((m) => m.organization_id);

    const { data: ownedCalendars } = await admin
      .from('calendars')
      .select('id, name, deleted_at, organization_id')
      .eq('user_id', userId);

    let orgCalendars: typeof ownedCalendars = [];
    if (orgIds.length > 0) {
      const { data } = await admin
        .from('calendars')
        .select('id, name, deleted_at, organization_id')
        .in('organization_id', orgIds);
      orgCalendars = data ?? [];
    }

    const calendarMap = new Map<string, string>();
    for (const cal of [...(ownedCalendars ?? []), ...(orgCalendars ?? [])]) {
      if (cal.deleted_at) continue;
      calendarMap.set(cal.id, cal.name);
    }

    const calendarIds = Array.from(calendarMap.keys());
    const now = new Date();
    const fromIso = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const toIso = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString();

    let events: Array<{
      id: string;
      calendar_id: string;
      title: string;
      notes: string | null;
      start_time: string;
      end_time: string;
      created_at: string;
    }> = [];

    if (calendarIds.length > 0) {
      const { data: eventsData } = await admin
        .from('events')
        .select('id, calendar_id, title, notes, start_time, end_time, created_at')
        .in('calendar_id', calendarIds)
        .gte('end_time', fromIso)
        .lte('start_time', toIso)
        .order('start_time', { ascending: true })
        .limit(500);

      events = eventsData ?? [];
    }

    const icsBody = buildIcalCalendar({
      calendarName: 'Daybook · Turnos y Agenda',
      events: events.map((ev) => ({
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
