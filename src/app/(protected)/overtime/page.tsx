import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { OvertimeLedger } from '@/components/OvertimeLedger';
import {
  listUserOrganizations,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';

export const dynamic = 'force-dynamic';

interface OvertimePageProps {
  searchParams: Promise<{ new?: string | string[] }>;
}

export default async function OvertimePage({ searchParams }: OvertimePageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const params = await searchParams;
  const openNewOnLoad =
    params.new === 'true' || (Array.isArray(params.new) && params.new[0] === 'true');

  const [settingsResult, entriesResult, workCalendarsResult, orgsResult] = await Promise.all([
    supabase.from('user_settings').select('timezone').eq('user_id', user.id).maybeSingle(),
    supabase
      .from('overtime_entries')
      .select('id, user_id, organization_id, event_id, entry_date, entry_type, minutes, notes, status, created_at')
      .eq('user_id', user.id)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase
      .from('calendars')
      .select('id')
      .eq('user_id', user.id)
      .eq('category', 'work'),
    listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
  ]);

  const organizations: OrganizationWithRole[] = orgsResult.ok ? orgsResult.data : [];

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const workCalendarIds = (workCalendarsResult.data ?? []).map((c) => c.id);

  let workEvents: Array<{
    id: string;
    title: string;
    start_time: string;
    end_time: string;
  }> = [];

  if (workCalendarIds.length > 0) {
    const eventsResult = await supabase
      .from('events')
      .select('id, title, start_time, end_time')
      .eq('user_id', user.id)
      .in('calendar_id', workCalendarIds)
      .order('start_time', { ascending: false })
      .limit(30);

    workEvents = eventsResult.data ?? [];
  }

  return (
    <OvertimeLedger
      userId={user.id}
      timeZone={timeZone}
      entries={entriesResult.data ?? []}
      workEvents={workEvents}
      openNewOnLoad={openNewOnLoad}
      organizations={organizations}
    />
  );
}
