import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { OvertimeLedger } from '@/components/OvertimeLedger';
import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import {
  fetchWorkEventsForUser,
  isMissingColumnError,
  resolveUserWorkContext,
} from '@/lib/cron/reminders';
import {
  listUserOrganizations,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { listTimeClockEntries, type TimeClockEntryRow } from '@/lib/services/timeClockService';

export const dynamic = 'force-dynamic';

const OVERTIME_PAGE_SIZE = 30;
const WORK_EVENTS_LOOKBACK_DAYS = 90;
const WORK_EVENTS_LOOKAHEAD_DAYS = 30;

async function loadRecentWorkEvents(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  rosterName: string | null,
) {
  const nowMs = Date.now();
  const rangeStart = new Date(
    nowMs - WORK_EVENTS_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const rangeEnd = new Date(
    nowMs + WORK_EVENTS_LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const workContext = await resolveUserWorkContext(supabase, {
    userId,
    rosterName,
  });
  const rawWorkEvents = await fetchWorkEventsForUser(supabase, {
    userId,
    context: workContext,
    column: 'start_time',
    rangeStart,
    rangeEnd,
    limitPerQuery: 100,
  });

  return [...rawWorkEvents]
    .sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time))
    .slice(0, 100)
    .map((ev) => ({
      id: ev.id,
      title: ev.title,
      start_time: ev.start_time,
      end_time: ev.end_time,
      organization_id: ev.organization_id ?? null,
    }));
}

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

  const [settingsResult, entriesResult, totalsResult, orgsResult, clockResult] =
    await Promise.all([
      supabase
        .from('user_settings')
        .select('timezone, roster_name')
        .eq('user_id', user.id)
        .maybeSingle(),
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
      listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
      listTimeClockEntries(supabase, { userId: user.id, limit: 200 }).catch(() => ({
        ok: false as const,
        error: '',
      })),
    ]);

  let timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  let rosterName = settingsResult.data?.roster_name ?? null;
  if (settingsResult.error && isMissingColumnError(settingsResult.error)) {
    const legacySettings = await supabase
      .from('user_settings')
      .select('timezone')
      .eq('user_id', user.id)
      .maybeSingle();
    timeZone = legacySettings.data?.timezone ?? 'Europe/Madrid';
    rosterName = null;
  }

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

  const workEvents = await loadRecentWorkEvents(supabase, user.id, rosterName);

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
