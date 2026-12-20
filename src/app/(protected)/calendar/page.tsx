import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { CalendarView } from '@/components/CalendarView';

export const dynamic = 'force-dynamic';

export default async function CalendarPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [settingsResult, calendarsResult, eventsResult] = await Promise.all([
    supabase.from('user_settings').select('*').eq('user_id', user.id).maybeSingle(),
    // Sin filtro por user_id: RLS devuelve los calendarios propios y los de la organización.
    // select('*') evita errores si la migración 005 (deleted_at) aún no se ejecutó.
    supabase
      .from('calendars')
      .select('*')
      .order('created_at', { ascending: true }),
    supabase
      .from('events')
      .select('*')
      .order('start_time', { ascending: true }),
  ]);

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const allCalendars = calendarsResult.data ?? [];
  const calendars = allCalendars.filter((c) => !c.deleted_at);
  const trashedCalendars = allCalendars.filter((c) => Boolean(c.deleted_at));
  const trashedIds = new Set(trashedCalendars.map((c) => c.id));
  const events = (eventsResult.data ?? []).filter((ev) => !trashedIds.has(ev.calendar_id));

  return (
    <CalendarView
      userId={user.id}
      timeZone={timeZone}
      calendars={calendars}
      trashedCalendars={trashedCalendars}
      events={events}
    />
  );
}
