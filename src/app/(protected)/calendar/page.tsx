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
    supabase.from('user_settings').select('timezone').eq('user_id', user.id).maybeSingle(),
    supabase
      .from('calendars')
      .select('id, user_id, name, category, color, is_visible, deleted_at, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('events')
      .select('id, user_id, calendar_id, title, notes, start_time, end_time, created_at')
      .eq('user_id', user.id)
      .order('start_time', { ascending: true }),
  ]);

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const allCalendars = calendarsResult.data ?? [];
  const calendars = allCalendars.filter((c) => !c.deleted_at);
  const trashedCalendars = allCalendars.filter((c) => Boolean(c.deleted_at));
  const events = eventsResult.data ?? [];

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
