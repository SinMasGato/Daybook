import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import {
  isCoworkerGroupOnlyView,
  isMissingSchemaError,
  listOrgDepartments,
  listOrgEmployees,
  type DepartmentRow,
  type EmployeeRow,
} from '@/lib/services/organizationService';
import {
  getCurrentUserActiveOrganization,
  getCurrentUserCalendars,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
import { isEmployeeOnlyView } from '@/lib/services/hrService';
import { computeWeeklyWorkCardSummary } from '@/lib/services/scheduleService';
import {
  computeCoworkerTodayShifts,
  computeMedShiftOverlapAlerts,
  computeOnDutyNow,
  computePersonalRestAlerts,
  computeShiftCountdown,
  computeTodayMedSummary,
  computeTodaySplitShiftSummary,
  resolvePersonalDashboardEvents,
} from '@/lib/services/dashboardService';
import { getDailyFocusMessage } from '@/lib/daily-focus';
import { type ClockShiftOption } from '@/components/TimeClockWidget';
import { maskOtherUserEventNotes } from '@/lib/security/coworkerPrivacy';
import { loadUserAbsenceEntriesInRange } from '@/lib/services/holidayBalanceService';
import { PersonalDashboardView } from '@/components/dashboard/PersonalDashboardView';
import { CompanyDashboardView } from '@/components/dashboard/CompanyDashboardView';
import {
  getActiveClockEntry,
  listTimeClockEntries,
  type TimeClockEntryRow,
} from '@/lib/services/timeClockService';
import { listRecentPersonalNotes } from '@/lib/services/personalNotesService';
import { formatShortDateEs, getLocalDateParts } from '@/lib/time';

export const dynamic = 'force-dynamic';

function getGreeting(timeStr: string): string {
  const hour = Number(timeStr.split(':')[0] ?? 12);
  if (hour >= 5 && hour < 13) return 'Buenos días';
  if (hour >= 13 && hour < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

export default async function TodayPage() {
  const [supabase, user] = await Promise.all([
    getRequestSupabase(),
    requireAuthenticatedUser(),
  ]);

  const settings = await getCurrentUserSettings(user.id);

  const timeZone = settings?.timezone ?? 'Europe/Madrid';
  const rosterName = settings?.roster_name ?? null;
  const showMedications = settings?.show_medications ?? true;
  const now = new Date();
  const nowMs = now.getTime();
  const localNow = getLocalDateParts(now, timeZone);
  const todayStr = localNow.dateStr;
  const formattedToday = formatShortDateEs(todayStr);
  const greeting = getGreeting(localNow.timeStr);

  // Ventana amplia UTC para cubrir turnos de la semana actual y próximos 14 días.
  const [y, m, d] = todayStr.split('-').map(Number);
  const windowStart = new Date(Date.UTC(y, m - 1, d - 7, 0, 0, 0)).toISOString();
  const windowEnd = new Date(Date.UTC(y, m - 1, d + 15, 0, 0, 0)).toISOString();

  const emptyMedsPromise = Promise.resolve({
    data: [] as Array<{
      id: string;
      name: string;
      dosage: string | null;
      schedule_times: string[];
      days_of_week?: number[] | null;
      active: boolean;
    }>,
    error: null,
  });
  const emptyMedLogsPromise = Promise.resolve({
    data: [] as Array<{
      medication_id: string;
      scheduled_time: string;
      taken: boolean;
    }>,
    error: null,
  });

  const [
    calendarsContext,
    initialEventsResult,
    overtimeResult,
    orgsResult,
    activeClockRes,
    recentClockRes,
    medsResult,
    medLogsResult,
    personalNotesResult,
  ] = await Promise.all([
    getCurrentUserCalendars(),
    supabase
      .from('events')
      .select(
        'id, user_id, organization_id, calendar_id, employee_id, department_id, shift_type, split_group_id, title, notes, start_time, end_time, break_minutes',
      )
      .gte('end_time', windowStart)
      .lt('start_time', windowEnd)
      .order('start_time', { ascending: true }),
    supabase
      .from('overtime_entries')
      .select('entry_type, minutes, status, voided_at')
      .eq('user_id', user.id),
    getCurrentUserOrganizations(),
    getActiveClockEntry(supabase, user.id).catch(() => ({
      ok: false as const,
      error: '',
      code: 'MISSING_SCHEMA',
    })),
    listTimeClockEntries(supabase, {
      userId: user.id,
      sinceIso: windowStart,
      limit: 10,
    }).catch(() => ({
      ok: false as const,
      error: '',
      code: 'MISSING_SCHEMA',
    })),
    showMedications
      ? supabase
          .from('medications')
          .select('id, name, dosage, schedule_times, days_of_week, is_prn, active')
          .eq('user_id', user.id)
          .eq('active', true)
      : emptyMedsPromise,
    showMedications
      ? supabase
          .from('medication_logs')
          .select('medication_id, scheduled_time, taken')
          .eq('user_id', user.id)
          .eq('log_date', todayStr)
          .eq('taken', true)
      : emptyMedLogsPromise,
    listRecentPersonalNotes(supabase, user.id, 1).catch(() => ({
      notes: [],
      totalCount: 0,
      schemaPending: true,
      error: null,
    })),
  ]);

  let overtimeRows: Array<{
    entry_type: 'earned' | 'used';
    minutes: number;
    status?: string;
    voided_at?: string | null;
  }> = [];
  if (overtimeResult.error) {
    const legacyOvertime = await supabase
      .from('overtime_entries')
      .select('entry_type, minutes, status')
      .eq('user_id', user.id);
    overtimeRows = legacyOvertime.data ?? [];
  } else {
    overtimeRows = overtimeResult.data ?? [];
  }

  const timeClockSchemaPending =
    (!activeClockRes.ok && activeClockRes.code === 'MISSING_SCHEMA') ||
    (!recentClockRes.ok && recentClockRes.code === 'MISSING_SCHEMA');
  const activeClockEntry: TimeClockEntryRow | null = activeClockRes.ok ? activeClockRes.data : null;
  let rawEventsData = initialEventsResult.data ?? [];
  if (initialEventsResult.error && isMissingSchemaError(initialEventsResult.error)) {
    const legacyEventsResult = await supabase
      .from('events')
      .select(
        'id, user_id, organization_id, calendar_id, employee_id, department_id, shift_type, split_group_id, title, notes, start_time, end_time',
      )
      .gte('end_time', windowStart)
      .lt('start_time', windowEnd)
      .order('start_time', { ascending: true });
    rawEventsData = (legacyEventsResult.data ?? []).map((row) => ({ ...row, break_minutes: 0 }));
  }

  const recentClockEntries: TimeClockEntryRow[] = recentClockRes.ok ? recentClockRes.data : [];

  const organizations = orgsResult.ok ? [...orgsResult.data] : [];
  const primaryOrg = await getCurrentUserActiveOrganization();
  const employeeOnly = isEmployeeOnlyView(organizations);
  const coworkerOnly = isCoworkerGroupOnlyView(organizations);
  const isPersonalFocusedView = employeeOnly || coworkerOnly;

  let departments: DepartmentRow[] = [];
  let employees: EmployeeRow[] = [];
  if (primaryOrg) {
    const [deptRes, empRes] = await Promise.all([
      listOrgDepartments(supabase, primaryOrg.id).catch(() => ({ ok: false as const, error: '' })),
      listOrgEmployees(supabase, primaryOrg.id).catch(() => ({ ok: false as const, error: '' })),
    ]);
    if (deptRes.ok) departments = deptRes.data;
    if (empRes.ok) employees = empRes.data;
  }

  const departmentNameById = new Map<string, string>();
  for (const d of departments) {
    departmentNameById.set(d.id, d.name);
  }
  const employeeById = new Map<string, EmployeeRow>();
  const employeeByLegacyCalId = new Map<string, EmployeeRow>();
  for (const emp of employees) {
    employeeById.set(emp.id, emp);
    if (emp.legacy_calendar_id) {
      employeeByLegacyCalId.set(emp.legacy_calendar_id, emp);
    }
  }

  const activeCalendars = [...calendarsContext.calendars];
  const { trashedIds } = calendarsContext;
  const calendarMap = new Map<string, { name: string; color: string; category: string }>();
  const calendarMetaById: Record<string, { name: string; color: string; category: string }> = {};
  for (const cal of activeCalendars) {
    const meta = { name: cal.name, color: cal.color, category: cal.category };
    calendarMap.set(cal.id, meta);
    calendarMetaById[cal.id] = meta;
  }

  const coworkerOrgIds = new Set(
    organizations.filter((o) => o.mode === 'coworker_group').map((o) => o.id),
  );
  const allWindowEvents = maskOtherUserEventNotes(
    rawEventsData.filter(
      (ev) => !trashedIds.has(ev.calendar_id) && calendarMap.has(ev.calendar_id),
    ),
    user.id,
    coworkerOrgIds,
  );
  const todayEvents = allWindowEvents.filter(
    (ev) => getLocalDateParts(new Date(ev.start_time), timeZone).dateStr === todayStr,
  );

  const myEmployees = employees.filter((emp) => emp.user_id === user.id && emp.is_active);
  const myEmployeeIds = new Set(myEmployees.map((emp) => emp.id));
  const myLegacyCalIds = new Set(
    myEmployees
      .map((emp) => emp.legacy_calendar_id)
      .filter((id): id is string => Boolean(id)),
  );

  const activeOvertimeRows = overtimeRows.filter((row) => !row.voided_at);
  const { netMinutes, earnedMinutes, usedMinutes } = computeOvertimeSummary(activeOvertimeRows);
  const pendingCount = activeOvertimeRows.filter((row) => row.status === 'pending').length;

  let medsRows: Array<{
    id: string;
    name: string;
    dosage: string | null;
    schedule_times: string[];
    days_of_week?: number[] | null;
    is_prn?: boolean;
    active: boolean;
  }> = medsResult.data ?? [];
  if (showMedications && medsResult.error && isMissingSchemaError(medsResult.error)) {
    const fallback020 = await supabase
      .from('medications')
      .select('id, name, dosage, schedule_times, days_of_week, active')
      .eq('user_id', user.id)
      .eq('active', true);
    if (fallback020.error && isMissingSchemaError(fallback020.error)) {
      const fallbackBase = await supabase
        .from('medications')
        .select('id, name, dosage, schedule_times, active')
        .eq('user_id', user.id)
        .eq('active', true);
      medsRows = (fallbackBase.data ?? []).map((row) => ({
        ...row,
        days_of_week: null,
        is_prn: false,
      }));
    } else {
      medsRows = (fallback020.data ?? []).map((row) => ({ ...row, is_prn: false }));
    }
  }

  if (isPersonalFocusedView) {
    const todayMedSummary = showMedications
      ? computeTodayMedSummary({
          medications: medsRows,
          logs: medLogsResult.data ?? [],
          nowTimeStr: localNow.timeStr,
          todayDateStr: todayStr,
        })
      : null;

    const personalResolved = resolvePersonalDashboardEvents({
      events: allWindowEvents,
      userId: user.id,
      employees,
      calendars: activeCalendars,
      myEmployeeIds,
      myLegacyCalIds,
      rosterName,
      todayStr,
      nowMs,
      timeZone,
    });

    const myTodayShifts: ClockShiftOption[] = personalResolved.ownTodayWorkEvents.map((ev) => ({
      id: ev.id,
      organizationId: ev.organization_id ?? null,
      title: ev.title,
      startTime: ev.start_time,
      endTime: ev.end_time,
    }));

    const windowStartDate = getLocalDateParts(new Date(windowStart), timeZone).dateStr;
    const windowEndDate = getLocalDateParts(new Date(windowEnd), timeZone).dateStr;
    const absenceEntries = await loadUserAbsenceEntriesInRange(
      supabase,
      user.id,
      windowStartDate,
      windowEndDate,
    );
    const absenceDates = new Set(absenceEntries.map((a) => a.entry_date));

    const personalRestAlerts = computePersonalRestAlerts({
      ownWorkEvents: personalResolved.ownWorkEvents,
      userId: user.id,
      todayStr,
      timeZone,
      absenceDates,
    });

    const myWorkWindowEvents = allWindowEvents.filter(
      (ev) => Boolean(ev.organization_id) || calendarMap.get(ev.calendar_id)?.category === 'work',
    );
    const weeklyWorkSummary = computeWeeklyWorkCardSummary({
      events: myWorkWindowEvents,
      myEmployeeIds,
      myRosterName: rosterName,
      now,
      timeZone,
      absenceDates,
    });

    const myTodayEvents = personalResolved.ownTodayEvents;
    const myPlannedMinutes = myTodayEvents.reduce((total, ev) => {
      const startMs = new Date(ev.start_time).getTime();
      const endMs = new Date(ev.end_time).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return total;
      return total + Math.round((endMs - startMs) / 60000);
    }, 0);
    const coworkerTodayShifts = coworkerOnly
      ? computeCoworkerTodayShifts({
          todayEvents,
          calendarMetaById,
          calendars: activeCalendars,
          employees,
          myEmployeeIds,
          myLegacyCalIds,
          rosterName,
          userId: user.id,
          timeZone,
        })
      : [];

    const sharedCoworkersToday = coworkerOnly
      ? new Set(
          todayEvents
            .filter((ev) => Boolean(ev.organization_id))
            .map((ev) => ev.employee_id ?? ev.calendar_id),
        ).size
      : 0;

    const upcomingShiftCountdown = computeShiftCountdown({
      shift: personalResolved.upcomingWorkShift,
      nowMs,
      todayStr,
      timeZone,
    });
    const todaySplitShiftSummary = computeTodaySplitShiftSummary({
      ownTodayWorkEvents: personalResolved.ownTodayWorkEvents,
      timeZone,
    });

    const medShiftOverlapAlerts = showMedications
      ? computeMedShiftOverlapAlerts({
          medications: medsRows,
          ownTodayWorkEvents: personalResolved.ownTodayWorkEvents,
          todayDateStr: todayStr,
          timeZone,
        })
      : null;

    return (
      <PersonalDashboardView
        userId={user.id}
        todayStr={todayStr}
        formattedToday={formattedToday}
        nowTimeStr={localNow.timeStr}
        timeZone={timeZone}
        greeting={greeting}
        dailyFocusMessage={getDailyFocusMessage(todayStr)}
        primaryOrgId={primaryOrg?.id ?? null}
        primaryOrgName={primaryOrg?.name ?? null}
        coworkerOnly={coworkerOnly}
        sharedCoworkersToday={sharedCoworkersToday}
        coworkerTodayShifts={coworkerTodayShifts}
        myTodayEventsCount={myTodayEvents.length}
        myPlannedMinutes={myPlannedMinutes}
        netMinutes={netMinutes}
        earnedMinutes={earnedMinutes}
        usedMinutes={usedMinutes}
        overtimeAlertThresholdMinutes={
          primaryOrg ? (primaryOrg.overtime_alert_threshold_minutes ?? 900) : null
        }
        pendingCount={pendingCount}
        showMedications={showMedications}
        todayMedSummary={todayMedSummary}
        medShiftOverlapAlerts={medShiftOverlapAlerts}
        weeklyWorkSummary={weeklyWorkSummary}
        personalRestAlerts={personalRestAlerts}
        myUpcomingWorkShift={personalResolved.upcomingWorkShift}
        upcomingShiftCountdown={upcomingShiftCountdown}
        todaySplitShiftSummary={todaySplitShiftSummary}
        myPersonalEvents={personalResolved.upcomingPersonalEvents}
        calendarMetaById={calendarMetaById}
        myTodayShifts={myTodayShifts}
        activeClockEntry={activeClockEntry}
        recentClockEntries={recentClockEntries}
        timeClockSchemaPending={timeClockSchemaPending}
        personalNotesAvailable={!personalNotesResult.schemaPending && !personalNotesResult.error}
        personalNotesCount={personalNotesResult.totalCount}
      />
    );
  }

  const onDuty = computeOnDutyNow(allWindowEvents, calendarMap, nowMs, timeZone);
  const plannedMinutesToday = todayEvents.reduce((total, ev) => {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return total;
    return total + Math.round((endMs - startMs) / 60000);
  }, 0);
  const peopleCountToday = new Set(todayEvents.map((ev) => ev.calendar_id)).size;

  const myTodayShifts: ClockShiftOption[] = todayEvents
    .filter((ev) => {
      if (!ev.organization_id) return ev.user_id === user.id;
      if (ev.employee_id) return myEmployeeIds.has(ev.employee_id);
      if (myLegacyCalIds.has(ev.calendar_id)) return true;
      return ev.user_id === user.id;
    })
    .map((ev) => ({
      id: ev.id,
      organizationId: ev.organization_id ?? null,
      title: ev.title,
      startTime: ev.start_time,
      endTime: ev.end_time,
    }));

  const earnedRatio =
    earnedMinutes + usedMinutes > 0
      ? Math.round((earnedMinutes / (earnedMinutes + usedMinutes)) * 100)
      : 0;

  return (
    <CompanyDashboardView
      userId={user.id}
      userEmail={user.email ?? 'Usuario'}
      todayStr={todayStr}
      formattedToday={formattedToday}
      timeZone={timeZone}
      greeting={greeting}
      primaryOrgId={primaryOrg?.id ?? null}
      primaryOrgName={primaryOrg?.name ?? null}
      todayEvents={todayEvents}
      activeCalendars={activeCalendars}
      calendarMap={calendarMap}
      departmentNameById={departmentNameById}
      employeeById={employeeById}
      employeeByLegacyCalId={employeeByLegacyCalId}
      onDuty={onDuty}
      plannedMinutesToday={plannedMinutesToday}
      peopleCountToday={peopleCountToday}
      pendingCount={pendingCount}
      netMinutes={netMinutes}
      earnedMinutes={earnedMinutes}
      usedMinutes={usedMinutes}
      earnedRatio={earnedRatio}
      showMedications={showMedications}
      overtimeAlertThresholdMinutes={primaryOrg?.overtime_alert_threshold_minutes ?? 900}
      myTodayShifts={myTodayShifts}
      activeClockEntry={activeClockEntry}
      recentClockEntries={recentClockEntries}
      timeClockSchemaPending={timeClockSchemaPending}
    />
  );
}
