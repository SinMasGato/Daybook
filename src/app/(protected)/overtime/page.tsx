import { OvertimeWorkspace } from '@/components/overtime/OvertimeWorkspace';
import { loadAnnualHolidayBalance } from '@/lib/services/holidayBalanceService';
import {
  computeMonthlyOvertimeSummaries,
  computeOvertimeCompensationSummary,
  computeOvertimeSummary,
  computePeriodPlannedVsActualPayroll,
  parseOvertimeQuickParam,
  shouldLoadTimeClockForOvertime,
} from '@/lib/services/overtimeService';
import { getLocalDateParts } from '@/lib/time';
import {
  fetchWorkEventsForUser,
  resolveUserWorkContext,
} from '@/lib/services/workContextService';
import {
  isMissingSchemaError,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import {
  getCurrentUserActiveOrganization,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
import { listTimeClockEntries, type TimeClockEntryRow } from '@/lib/services/timeClockService';

export const dynamic = 'force-dynamic';

const OVERTIME_PAGE_SIZE = 30;
const WORK_EVENTS_LOOKBACK_DAYS = 90;
const WORK_EVENTS_LOOKAHEAD_DAYS = 30;

async function loadRecentWorkEvents(
  supabase: Awaited<ReturnType<typeof getRequestSupabase>>,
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
    quick?: string | string[];
    cutoff?: string | string[];
  }>;
}

export default async function OvertimePage({ searchParams }: OvertimePageProps) {
  const [supabase, user] = await Promise.all([
    getRequestSupabase(),
    requireAuthenticatedUser(),
  ]);

  const params = await searchParams;
  const quickActionOnLoad = parseOvertimeQuickParam(params.quick);
  const rawCutoff = Array.isArray(params.cutoff) ? params.cutoff[0] : params.cutoff;
  const initialCutoffReview = rawCutoff === 'review';
  const openNewOnLoad =
    params.new === 'true' ||
    (Array.isArray(params.new) && params.new[0] === 'true') ||
    quickActionOnLoad === 'now';
  const rawKind = Array.isArray(params.kind) ? params.kind[0] : params.kind;
  const openRequestOnLoad = openNewOnLoad && rawKind === 'request' && quickActionOnLoad !== 'now';

  const [settings, orgsResult] = await Promise.all([
    getCurrentUserSettings(user.id),
    getCurrentUserOrganizations(),
  ]);

  const timeZone = settings?.timezone ?? 'Europe/Madrid';
  const rosterName = settings?.roster_name ?? null;
  const organizations: OrganizationWithRole[] = orgsResult.ok ? [...orgsResult.data] : [];
  const loadTimeClock = shouldLoadTimeClockForOvertime(organizations);
  const currentYear = Number(getLocalDateParts(new Date(), timeZone).dateStr.slice(0, 4));

  const [entriesResult, totalsResult, clockResult, workEvents, initialHolidayBalance] =
    await Promise.all([
    supabase
      .from('overtime_entries')
      .select(
        'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, compensation_mode, minutes, notes, status, voided_at, voided_by, void_reason, payroll_verified, payroll_verified_at, created_at',
        { count: 'exact' },
      )
      .eq('user_id', user.id)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(0, OVERTIME_PAGE_SIZE - 1),
    supabase
      .from('overtime_entries')
      .select('entry_date, entry_type, compensation_mode, minutes, status, voided_at, payroll_verified')
      .eq('user_id', user.id),
    loadTimeClock
      ? listTimeClockEntries(supabase, { userId: user.id, limit: 200 }).catch(() => ({
          ok: false as const,
          error: '',
        }))
      : Promise.resolve({ ok: true as const, data: [] as TimeClockEntryRow[] }),
    loadRecentWorkEvents(supabase, user.id, rosterName),
    loadAnnualHolidayBalance(supabase, user.id, currentYear),
  ]);

  let entriesData = entriesResult.data ?? [];
  let entriesCount = entriesResult.count;
  if (entriesResult.error && isMissingSchemaError(entriesResult.error)) {
    const pre024Entries = await supabase
      .from('overtime_entries')
      .select(
        'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, minutes, notes, status, voided_at, voided_by, void_reason, created_at',
        { count: 'exact' },
      )
      .eq('user_id', user.id)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(0, OVERTIME_PAGE_SIZE - 1);
    if (pre024Entries.error) {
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
    } else {
      entriesData = (pre024Entries.data ?? []) as typeof entriesData;
      entriesCount = pre024Entries.count;
    }
  } else if (entriesResult.error) {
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
    entry_date: string;
    entry_type: 'earned' | 'used';
    compensation_mode?: string | null;
    minutes: number;
    status?: string;
    voided_at?: string | null;
    payroll_verified?: boolean | null;
  }> = totalsResult.data ?? [];
  if (totalsResult.error && isMissingSchemaError(totalsResult.error)) {
    const pre024Totals = await supabase
      .from('overtime_entries')
      .select('entry_date, entry_type, minutes, status, voided_at')
      .eq('user_id', user.id);
    if (pre024Totals.error) {
      const legacyTotals = await supabase
        .from('overtime_entries')
        .select('entry_date, entry_type, minutes, status')
        .eq('user_id', user.id);
      totalsData = legacyTotals.data ?? [];
    } else {
      totalsData = pre024Totals.data ?? [];
    }
  } else if (totalsResult.error) {
    const legacyTotals = await supabase
      .from('overtime_entries')
      .select('entry_date, entry_type, minutes, status')
      .eq('user_id', user.id);
    totalsData = legacyTotals.data ?? [];
  }

  const clockEntries: TimeClockEntryRow[] = clockResult.ok ? clockResult.data : [];
  const initialSummary = computeOvertimeSummary(totalsData);
  const initialCompensationSummary = computeOvertimeCompensationSummary(totalsData);
  const initialMonthlySummaries = computeMonthlyOvertimeSummaries(totalsData);
  const initialTotalCount = entriesCount ?? entriesData.length;

  const activeOrg = await getCurrentUserActiveOrganization();

  let weeklyContractHours: number | null = null;
  if (activeOrg && activeOrg.mode !== 'coworker_group') {
    const { data: membershipRow } = await supabase
      .from('memberships')
      .select('weekly_contract_hours')
      .eq('organization_id', activeOrg.id)
      .eq('user_id', user.id)
      .maybeSingle();
    weeklyContractHours =
      typeof membershipRow?.weekly_contract_hours === 'number'
        ? membershipRow.weekly_contract_hours
        : null;
  }

  const todayDateStr = getLocalDateParts(new Date(), timeZone).dateStr;
  const periodPayrollSummary = computePeriodPlannedVsActualPayroll({
    todayDateStr,
    timeZone,
    payrollCutoffDay: settings?.payroll_cutoff_day ?? 1,
    hourlyRateCents: settings?.overtime_hourly_rate_cents ?? null,
    weeklyContractHours,
    workEvents,
    clockEntries,
    overtimeEntries: totalsData,
  });

  return (
    <OvertimeWorkspace
      userId={user.id}
      timeZone={timeZone}
      entries={entriesData}
      initialTotalCount={initialTotalCount}
      initialSummary={initialSummary}
      initialCompensationSummary={initialCompensationSummary}
      initialMonthlySummaries={initialMonthlySummaries}
      initialPayrollCutoffDay={settings?.payroll_cutoff_day ?? 1}
      initialHourlyRateCents={settings?.overtime_hourly_rate_cents ?? null}
      workEvents={workEvents}
      openNewOnLoad={openNewOnLoad}
      openRequestOnLoad={openRequestOnLoad}
      quickActionOnLoad={quickActionOnLoad}
      initialCutoffReview={initialCutoffReview}
      organizations={organizations}
      activeOrgId={activeOrg?.id ?? null}
      clockEntries={clockEntries}
      initialYear={currentYear}
      initialHolidayBalance={initialHolidayBalance}
      periodPayrollSummary={periodPayrollSummary}
    />
  );
}
