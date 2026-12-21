import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { OvertimeLedger } from '@/components/OvertimeLedger';
import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import {
  listUserOrganizations,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { listTimeClockEntries, type TimeClockEntryRow } from '@/lib/services/timeClockService';

export const dynamic = 'force-dynamic';

const OVERTIME_PAGE_SIZE = 30;

interface OvertimePageProps {
  searchParams: Promise<{
    new?: string | string[];
    kind?: string | string[];
  }>;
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
  const rawKind = Array.isArray(params.kind) ? params.kind[0] : params.kind;
  const openRequestOnLoad = openNewOnLoad && rawKind === 'request';

  const [settingsResult, entriesResult, totalsResult, workCalendarsResult, orgsResult, clockResult] =
    await Promise.all([
      supabase.from('user_settings').select('timezone').eq('user_id', user.id).maybeSingle(),
      supabase
        .from('overtime_entries')
        .select(
          'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, minutes, notes, status, voided_at, voided_by, void_reason, created_at',
          { count: 'exact' },
        )
        .eq('user_id', user.id)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(0, OVERTIME_PAGE_SIZE - 1),
      supabase
        .from('overtime_entries')
        .select('entry_type, minutes, status, voided_at')
        .eq('user_id', user.id),
      supabase
        .from('calendars')
        .select('id')
        .eq('user_id', user.id)
        .eq('category', 'work'),
      listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
      listTimeClockEntries(supabase, { userId: user.id, limit: 200 }).catch(() => ({
        ok: false as const,
        error: '',
      })),
    ]);

  let entriesData = entriesResult.data ?? [];
  let entriesCount = entriesResult.count;
  if (entriesResult.error) {
    const legacyEntries = await supabase
      .from('overtime_entries')
      .select(
        'id, user_id, organization_id, event_id, entry_date, entry_type, minutes, notes, status, created_at',
        { count: 'exact' },
      )
      .eq('user_id', user.id)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(0, OVERTIME_PAGE_SIZE - 1);
    entriesData = (legacyEntries.data ?? []) as typeof entriesData;
    entriesCount = legacyEntries.count;
  }

  let totalsData: Array<{
    entry_type: 'earned' | 'used';
    minutes: number;
    status?: string;
    voided_at?: string | null;
  }> = totalsResult.data ?? [];
  if (totalsResult.error) {
    const legacyTotals = await supabase
      .from('overtime_entries')
      .select('entry_type, minutes, status')
      .eq('user_id', user.id);
    totalsData = legacyTotals.data ?? [];
  }

  const organizations: OrganizationWithRole[] = orgsResult.ok ? orgsResult.data : [];
  const clockEntries: TimeClockEntryRow[] = clockResult.ok ? clockResult.data : [];
  const initialSummary = computeOvertimeSummary(totalsData);
  const initialTotalCount = entriesCount ?? entriesData.length;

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
      entries={entriesData}
      initialTotalCount={initialTotalCount}
      initialSummary={initialSummary}
      workEvents={workEvents}
      openNewOnLoad={openNewOnLoad}
      openRequestOnLoad={openRequestOnLoad}
      organizations={organizations}
      clockEntries={clockEntries}
    />
  );
}
