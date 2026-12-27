import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Lock,
  Pill,
  Plus,
  Settings,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import {
  isCoworkerGroupOnlyView,
  listOrgDepartments,
  listOrgEmployees,
  listUserOrganizations,
  type DepartmentRow,
  type EmployeeRow,
} from '@/lib/services/organizationService';
import { isEmployeeOnlyView } from '@/lib/services/hrService';
import { computeWeeklyWorkCardSummary } from '@/lib/services/scheduleService';
import {
  computeOnDutyNow,
  computePersonalRestAlerts,
  computeTodayMedSummary,
  extractEmployeeDisplayName,
  getDepartmentLabel,
  getInitials,
  resolvePersonalDashboardEvents,
  shouldShowTimeClockWidget,
} from '@/lib/services/dashboardService';
import { getDailyFocusMessage } from '@/lib/daily-focus';
import { DashboardPdfButton } from '@/components/DashboardPdfButton';
import { TimeClockWidget, type ClockShiftOption } from '@/components/TimeClockWidget';
import { TodayOfflineBanner } from '@/components/TodayOfflineBanner';
import {
  getActiveClockEntry,
  listTimeClockEntries,
  type TimeClockEntryRow,
} from '@/lib/services/timeClockService';
import { listRecentPersonalNotes } from '@/lib/services/personalNotesService';
import {
  formatDurationMinutesCompact,
  formatMinutesToHoursMinutes,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

export const dynamic = 'force-dynamic';

function getGreeting(timeStr: string): string {
  const hour = Number(timeStr.split(':')[0] ?? 12);
  if (hour >= 5 && hour < 13) return 'Buenos días';
  if (hour >= 13 && hour < 20) return 'Buenas tardes';
  return 'Buenas noches';
}

export default async function TodayPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const settingsResult = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const rosterName = settingsResult.data?.roster_name ?? null;
  const showMedications = settingsResult.data?.show_medications ?? true;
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
    calendarsResult,
    eventsResult,
    overtimeResult,
    orgsResult,
    activeClockRes,
    recentClockRes,
    medsResult,
    medLogsResult,
    personalNotesResult,
  ] = await Promise.all([
    supabase.from('calendars').select('*'),
    supabase
      .from('events')
      .select('*')
      .gte('end_time', windowStart)
      .lt('start_time', windowEnd)
      .order('start_time', { ascending: true }),
    supabase
      .from('overtime_entries')
      .select('entry_type, minutes, status, voided_at')
      .eq('user_id', user.id),
    listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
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
          .select('id, name, dosage, schedule_times, active')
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
  const recentClockEntries: TimeClockEntryRow[] = recentClockRes.ok ? recentClockRes.data : [];

  const organizations = orgsResult.ok ? orgsResult.data : [];
  const primaryOrg = organizations[0] ?? null;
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

  const activeCalendars = (calendarsResult.data ?? []).filter((cal) => !cal.deleted_at);
  const calendarMap = new Map<string, { name: string; color: string; category: string }>();
  for (const cal of activeCalendars) {
    calendarMap.set(cal.id, { name: cal.name, color: cal.color, category: cal.category });
  }

  const allWindowEvents = (eventsResult.data ?? []).filter((ev) => calendarMap.has(ev.calendar_id));
  const todayEvents = allWindowEvents.filter(
    (ev) => getLocalDateParts(new Date(ev.start_time), timeZone).dateStr === todayStr,
  );

  const onDuty = computeOnDutyNow(allWindowEvents, calendarMap, nowMs, timeZone);
  const activeEventIdSet = new Set(onDuty.activeEventIds);

  const plannedMinutesToday = todayEvents.reduce((total, ev) => {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return total;
    return total + Math.round((endMs - startMs) / 60000);
  }, 0);
  const peopleCountToday = new Set(todayEvents.map((ev) => ev.calendar_id)).size;

  const myEmployees = employees.filter((emp) => emp.user_id === user.id && emp.is_active);
  const myEmployeeIds = new Set(myEmployees.map((emp) => emp.id));
  const myLegacyCalIds = new Set(
    myEmployees
      .map((emp) => emp.legacy_calendar_id)
      .filter((id): id is string => Boolean(id)),
  );

  const todayMedSummary = showMedications
    ? computeTodayMedSummary({
        medications: medsResult.data ?? [],
        logs: medLogsResult.data ?? [],
        nowTimeStr: localNow.timeStr,
      })
    : null;

  const personalResolved = isPersonalFocusedView
    ? resolvePersonalDashboardEvents({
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
      })
    : null;

  const myTodayShifts: ClockShiftOption[] = (
    personalResolved
      ? personalResolved.ownTodayWorkEvents
      : todayEvents.filter((ev) => {
          if (!ev.organization_id) return ev.user_id === user.id;
          if (ev.employee_id) return myEmployeeIds.has(ev.employee_id);
          if (myLegacyCalIds.has(ev.calendar_id)) return true;
          return ev.user_id === user.id;
        })
  ).map((ev) => ({
    id: ev.id,
    organizationId: ev.organization_id ?? null,
    title: ev.title,
    startTime: ev.start_time,
    endTime: ev.end_time,
  }));

  const myUpcomingWorkShift = personalResolved?.upcomingWorkShift ?? null;
  const myPersonalEvents = personalResolved?.upcomingPersonalEvents ?? [];
  const personalRestAlerts = personalResolved
    ? computePersonalRestAlerts({
        ownWorkEvents: personalResolved.ownWorkEvents,
        userId: user.id,
        todayStr,
        timeZone,
      })
    : [];
  const dailyFocusMessage = getDailyFocusMessage(todayStr);

  const myWorkWindowEvents = isPersonalFocusedView
    ? allWindowEvents.filter(
        (ev) =>
          Boolean(ev.organization_id) || calendarMap.get(ev.calendar_id)?.category === 'work',
      )
    : [];

  const weeklyWorkSummary = isPersonalFocusedView
    ? computeWeeklyWorkCardSummary({
        events: myWorkWindowEvents,
        myEmployeeIds,
        myRosterName: rosterName,
        now,
        timeZone,
      })
    : null;

  const activeOvertimeRows = overtimeRows.filter((row) => !row.voided_at);
  const { netMinutes, earnedMinutes, usedMinutes } = computeOvertimeSummary(activeOvertimeRows);
  const pendingCount = activeOvertimeRows.filter((row) => row.status === 'pending').length;

  const earnedRatio =
    earnedMinutes + usedMinutes > 0
      ? Math.round((earnedMinutes / (earnedMinutes + usedMinutes)) * 100)
      : 0;

  if (isPersonalFocusedView) {
    const myTodayEvents = personalResolved?.ownTodayEvents ?? [];
    const myPlannedMinutes = myTodayEvents.reduce((total, ev) => {
      const startMs = new Date(ev.start_time).getTime();
      const endMs = new Date(ev.end_time).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return total;
      return total + Math.round((endMs - startMs) / 60000);
    }, 0);
    const sharedCoworkersToday = coworkerOnly
      ? new Set(
          todayEvents
            .filter((ev) => Boolean(ev.organization_id))
            .map((ev) => ev.employee_id ?? ev.calendar_id),
        ).size
      : 0;

    return (
      <section className="space-y-5">
        <TodayOfflineBanner
          userId={user.id}
          dateStr={todayStr}
          eventsCount={myTodayEvents.length}
          plannedMinutesToday={myPlannedMinutes}
          netMinutes={netMinutes}
        />

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#64748B]">
                <span className="inline-flex items-center gap-1.5 text-[#1E3A8A]">
                  <Building2 className="h-3.5 w-3.5" />
                  {primaryOrg
                    ? `${primaryOrg.name} · ${coworkerOnly ? 'Cuadrante compartido' : 'Mi jornada'}`
                    : 'Mi jornada'}
                </span>
                <span aria-hidden="true">/</span>
                <span className="rounded bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#334155]">
                  {formattedToday}
                </span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">{greeting}</h1>
              <p className="text-xs font-medium text-[#475569]">{dailyFocusMessage}</p>
              <p className="text-xs text-[#64748B]">
                {coworkerOnly
                  ? `Consulta tus turnos y tus compañeras de hoy (${sharedCoworkersToday} en el cuadrante compartido). Tus horas extras son 100% privadas.`
                  : 'Consulta tu próximo turno, ficha tu jornada y gestiona tu bolsa de horas.'}
              </p>
            </div>

            <Link
              href={coworkerOnly ? '/overtime?new=true' : '/overtime?new=true&kind=request'}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A]"
            >
              <Plus className="h-3.5 w-3.5" />
              {coworkerOnly ? 'Apuntar horas' : 'Solicitar día / cambio'}
            </Link>
          </div>
        </div>

        {personalRestAlerts.length > 0 ? (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 shadow-xs"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div className="min-w-0 space-y-1.5">
                <h2 className="text-sm font-bold text-amber-950">Descanso ajustado (&lt; 12h)</h2>
                <p className="text-xs text-amber-900">
                  Entre alguno de tus turnos hay menos de 12 horas de descanso. Tenlo en cuenta para
                  organizarte.
                </p>
                <ul className="space-y-1 text-xs font-medium tabular-nums text-amber-950">
                  {personalRestAlerts.map((alert) => (
                    <li key={`${alert.previousDate}-${alert.nextDate}`}>
                      Del {formatShortDateEs(alert.previousDate)} al{' '}
                      {formatShortDateEs(alert.nextDate)}:{' '}
                      {formatMinutesToHoursMinutes(alert.restMinutes)} de descanso
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : null}

        {weeklyWorkSummary || (showMedications && todayMedSummary) ? (
          <div
            className={`grid grid-cols-1 gap-5 ${
              weeklyWorkSummary && showMedications && todayMedSummary ? 'lg:grid-cols-2' : ''
            }`}
          >
            {showMedications && todayMedSummary ? (
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Pill className="h-4 w-4 text-[#2D6A4F]" />
                    <h2 className="text-sm font-bold text-[#0F172A]">Tomas de hoy</h2>
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                      <Lock className="h-2.5 w-2.5" />
                      Privado
                    </span>
                  </div>
                  <Link href="/meds" className="text-xs font-semibold text-[#1E3A8A] hover:underline">
                    Abrir medicación
                  </Link>
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-2">
                  <p className="text-xl font-bold tabular-nums text-[#0F172A]">
                    {todayMedSummary.takenCount} / {todayMedSummary.totalSlots}{' '}
                    <span className="text-xs font-medium text-[#64748B]">tomas completadas</span>
                  </p>
                </div>

                {todayMedSummary.totalSlots > 0 ? (
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-[#2D6A4F] transition-all"
                      style={{
                        width: `${Math.round(
                          (todayMedSummary.takenCount / todayMedSummary.totalSlots) * 100,
                        )}%`,
                      }}
                    />
                  </div>
                ) : null}

                <div className="mt-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#334155]">
                  {todayMedSummary.nextPendingSlot ? (
                    <p>
                      Próxima pendiente:{' '}
                      <strong className="text-[#0F172A]">
                        {todayMedSummary.nextPendingSlot.name}
                        {todayMedSummary.nextPendingSlot.dosage
                          ? ` (${todayMedSummary.nextPendingSlot.dosage})`
                          : ''}
                      </strong>{' '}
                      ·{' '}
                      <span className="font-semibold tabular-nums">
                        {todayMedSummary.nextPendingSlot.scheduledTime}
                      </span>
                    </p>
                  ) : todayMedSummary.totalSlots > 0 ? (
                    <p className="font-medium text-emerald-800">
                      ¡Todo al día! Has completado todas las tomas de hoy.
                    </p>
                  ) : (
                    <p className="text-[#64748B]">
                      No tienes tomas activas configuradas para hoy.
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            {weeklyWorkSummary ? (
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[#1E3A8A]" />
                    <h2 className="text-sm font-bold text-[#0F172A]">
                      Mi semana y próximos días libres
                    </h2>
                  </div>
                  <Link href="/calendar" className="text-xs font-semibold text-[#1E3A8A] hover:underline">
                    Ver cuadrante
                  </Link>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
                      Horas esta semana
                    </p>
                    <p className="mt-1 text-xl font-bold tabular-nums text-[#0F172A]">
                      {formatMinutesToHoursMinutes(weeklyWorkSummary.plannedMinutesThisWeek)}{' '}
                      <span className="text-xs font-semibold text-[#64748B]">
                        / {formatMinutesToHoursMinutes(weeklyWorkSummary.weeklyTargetMinutes)}
                      </span>
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
                      Próximo día libre
                    </p>
                    <p className="mt-1 text-xl font-bold text-[#0F172A]">
                      {weeklyWorkSummary.nextDayOffDate
                        ? formatShortDateEs(weeklyWorkSummary.nextDayOffDate)
                        : 'Sin datos en 14 días'}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {shouldShowTimeClockWidget({
          coworkerOnly,
          hasActiveClockEntry: activeClockEntry !== null,
        }) ? (
          <TimeClockWidget
            timeZone={timeZone}
            primaryOrgId={primaryOrg?.id ?? null}
            activeEntry={activeClockEntry}
            recentEntries={recentClockEntries}
            todayShifts={myTodayShifts}
            schemaPending={timeClockSchemaPending}
          />
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-[#1E3A8A]" />
                <h2 className="text-sm font-bold text-[#0F172A]">Mi próximo turno</h2>
              </div>
              <Link href="/calendar" className="text-xs font-semibold text-[#1E3A8A] hover:underline">
                Mi horario
              </Link>
            </div>

            {myUpcomingWorkShift ? (
              <div className="mt-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                <p className="text-xs font-semibold text-[#1E3A8A] tabular-nums">
                  {formatShortDateEs(
                    getLocalDateParts(new Date(myUpcomingWorkShift.start_time), timeZone).dateStr,
                  )}
                </p>
                <p className="mt-1 text-base font-bold text-[#0F172A]">
                  {myUpcomingWorkShift.title}
                </p>
                <p className="mt-0.5 text-xs tabular-nums text-[#64748B]">
                  {formatTimeInZone(myUpcomingWorkShift.start_time, timeZone)} -{' '}
                  {formatTimeInZone(myUpcomingWorkShift.end_time, timeZone)}
                </p>
              </div>
            ) : (
              <p className="mt-4 rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#64748B]">
                No tienes turnos próximos asignados en este momento.
              </p>
            )}

            <Link
              href="/calendar"
              className="mt-4 inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
            >
              Ver mi calendario completo
              <ArrowRight className="h-3.5 w-3.5 text-[#1E3A8A]" />
            </Link>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#1E3A8A]" />
                <h2 className="text-sm font-bold text-[#0F172A]">Mi bolsa de horas</h2>
              </div>
              <Link href="/overtime" className="text-xs font-semibold text-[#1E3A8A] hover:underline">
                Ver historial
              </Link>
            </div>

            <div className="mt-4 flex items-baseline justify-between gap-2">
              <p
                className={`text-3xl font-bold tracking-tight tabular-nums ${
                  netMinutes < 0 ? 'text-rose-700' : 'text-[#0F172A]'
                }`}
              >
                {netMinutes > 0 ? '+' : ''}
                {formatMinutesToHoursMinutes(netMinutes)}
              </p>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
                {pendingCount === 1 ? '1 pendiente' : `${pendingCount} pendientes`}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                  + Ganadas
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">
                  +{formatMinutesToHoursMinutes(earnedMinutes)}
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                  - Disfrutadas
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-amber-700">
                  -{formatMinutesToHoursMinutes(usedMinutes)}
                </p>
              </div>
            </div>

            <Link
              href="/overtime?new=true&kind=request"
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white transition hover:bg-[#1E3A8A]"
            >
              <Plus className="h-4 w-4" />
              Solicitar día libre / cambio de turno
            </Link>
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#1E3A8A]" />
              <h2 className="text-sm font-bold text-[#0F172A]">Mis temas personales</h2>
            </div>
            <Link
              href="/calendar?scope=personal&new=true"
              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#0F172A] transition hover:border-[#1E3A8A]/40 hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5 text-[#1E3A8A]" />
              Añadir tema personal
            </Link>
          </div>

          {myPersonalEvents.length > 0 ? (
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-[#E2E8F0]">
              {myPersonalEvents.map((ev) => {
                const cal = calendarMap.get(ev.calendar_id);
                const dateLabel = formatShortDateEs(
                  getLocalDateParts(new Date(ev.start_time), timeZone).dateStr,
                );
                return (
                  <li key={ev.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cal?.color ?? '#1E3A8A' }}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#0F172A]">{ev.title}</p>
                        <p className="text-xs tabular-nums text-[#64748B]">
                          {dateLabel} · {formatTimeInZone(ev.start_time, timeZone)} -{' '}
                          {formatTimeInZone(ev.end_time, timeZone)}
                          {cal ? ` · ${cal.name}` : ''}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-3 rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#64748B]">
              Aún no tienes citas ni temas personales próximos. Este espacio es privado: solo tú
              puedes verlo.
            </p>
          )}

          {showMedications ? (
            <div className="mt-3 flex items-center justify-end">
              <Link
                href="/meds"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E3A8A] hover:underline"
              >
                Control de medicación (privado)
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}
        </div>

        {!personalNotesResult.schemaPending && !personalNotesResult.error ? (
          <Link
            href="/meds#personal-notes"
            className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-5 py-4 shadow-xs transition hover:border-[#1E3A8A]/40 hover:bg-[#F8FAFC]"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0 text-[#2D6A4F]" />
                <h2 className="text-sm font-bold text-[#0F172A]">Bitácora privada de salud</h2>
              </div>
              <p className="text-xs tabular-nums text-[#64748B]">
                {personalNotesResult.totalCount}{' '}
                {personalNotesResult.totalCount === 1 ? 'apunte' : 'apuntes'} · Solo tú puedes
                verlos
              </p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#1E3A8A]">
              Abrir
              <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </Link>
        ) : null}
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <TodayOfflineBanner
        userId={user.id}
        dateStr={todayStr}
        eventsCount={todayEvents.length}
        plannedMinutesToday={plannedMinutesToday}
        netMinutes={netMinutes}
      />

      {/* Cabecera corporativa sobria con una sola acción primaria sólida */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#64748B]">
              <span className="inline-flex items-center gap-1.5 text-[#1E3A8A]">
                <Building2 className="h-3.5 w-3.5" />
                {primaryOrg ? `${primaryOrg.name} · Control horario` : 'Panel operativo'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="rounded bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#334155]">
                {formattedToday}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">{greeting}</h1>
            <p className="text-xs text-[#64748B]">
              Resumen de personal en turno, cobertura del día y estado de equipo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <DashboardPdfButton
              dateStr={todayStr}
              timeZone={timeZone}
              userEmail={user.email ?? 'Usuario'}
              todayEvents={todayEvents}
              calendars={activeCalendars}
              netMinutes={netMinutes}
              earnedMinutes={earnedMinutes}
              usedMinutes={usedMinutes}
            />
            <Link
              href="/calendar"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
            >
              <CalendarDays className="h-3.5 w-3.5 text-[#64748B]" />
              Cuadrante
            </Link>
            <Link
              href="/overtime?new=true"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A]"
            >
              <Plus className="h-3.5 w-3.5" />
              Apuntar horas
            </Link>
          </div>
        </div>
      </div>

      {/* Widget de fichaje planificado vs. real */}
      <TimeClockWidget
        timeZone={timeZone}
        primaryOrgId={primaryOrg?.id ?? null}
        activeEntry={activeClockEntry}
        recentEntries={recentClockEntries}
        todayShifts={myTodayShifts}
        schemaPending={timeClockSchemaPending}
      />

      {/* Bloque en tiempo real: En servicio ahora */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                onDuty.onDutyCount > 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
              }`}
            >
              <Activity className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    onDuty.onDutyCount > 0 ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                />
                <p className="text-sm font-bold text-[#0F172A] tabular-nums">
                  En servicio ahora:{' '}
                  {onDuty.onDutyCount === 0
                    ? '0 personas'
                    : onDuty.onDutyCount === 1
                      ? '1 persona'
                      : `${onDuty.onDutyCount} personas`}
                </p>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B] tabular-nums">
                {onDuty.nextChangeTime
                  ? onDuty.nextChangeType === 'checkout'
                    ? `Próxima salida / relevo a las ${onDuty.nextChangeTime}`
                    : `Próxima entrada programada a las ${onDuty.nextChangeTime}`
                  : 'Sin relevos pendientes en la jornada de hoy'}
              </p>
            </div>
          </div>

          {onDuty.byDepartment.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {onDuty.byDepartment.map((item) => (
                <span
                  key={item.department}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#334155] tabular-nums"
                >
                  <span>{item.department}</span>
                  <span className="rounded bg-[#0F172A] px-1.5 py-0.5 text-[10px] text-white">
                    {item.count}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* Tira de KPIs sin duplicar la bolsa neta de horas */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
              Turnos hoy
            </span>
            <CalendarDays className="h-4 w-4 text-[#1E3A8A]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A]">
            {todayEvents.length}
          </p>
          <p className="mt-1 text-xs text-[#64748B]">
            {peopleCountToday} {peopleCountToday === 1 ? 'empleado en agenda' : 'empleados en agenda'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
              Cobertura planificada
            </span>
            <Users className="h-4 w-4 text-[#1E3A8A]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A]">
            {formatMinutesToHoursMinutes(plannedMinutesToday)}
          </p>
          <p className="mt-1 text-xs text-[#64748B]">Total horas del día</p>
        </div>

        <Link
          href="/team"
          className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs transition hover:border-[#1E3A8A]/40 hover:bg-[#F8FAFC]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
              Aprobaciones equipo
            </span>
            <CheckCircle2 className="h-4 w-4 text-amber-700" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F172A]">{pendingCount}</p>
          <p className="mt-1 flex items-center justify-between text-xs text-[#64748B]">
            <span>{pendingCount === 1 ? 'Solicitud pendiente' : 'Solicitudes pendientes'}</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#1E3A8A]" />
          </p>
        </Link>
      </div>

      {/* Consola principal de 12 columnas */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Agenda operativa de hoy (7 columnas) */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#1E3A8A]" />
              <h2 className="text-sm font-bold text-[#0F172A]">Agenda operativa de hoy</h2>
              <span className="rounded-full bg-[#F8FAFC] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#475569] ring-1 ring-[#E2E8F0]">
                {todayEvents.length}
              </span>
            </div>
            <Link
              href="/calendar"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E3A8A] hover:underline"
            >
              Ver calendario
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {todayEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-semibold text-[#0F172A]">Sin turnos programados hoy</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Crea un turno en el calendario o importa un cuadrante.
              </p>
              <Link
                href="/calendar"
                className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                Abrir calendario
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {todayEvents.map((ev) => {
                const cal = calendarMap.get(ev.calendar_id);
                const emp =
                  (ev.employee_id ? employeeById.get(ev.employee_id) : undefined) ??
                  employeeByLegacyCalId.get(ev.calendar_id);
                const employeeName =
                  emp?.full_name ?? extractEmployeeDisplayName(ev.title, cal?.name);
                const initials = getInitials(employeeName);
                const isPersonal = !ev.organization_id;
                const realDeptId = ev.department_id ?? emp?.department_id ?? null;
                const deptLabel = isPersonal
                  ? 'Personal'
                  : (realDeptId ? departmentNameById.get(realDeptId) : undefined) ??
                    getDepartmentLabel(cal?.category ?? 'work', ev.title);
                const shiftBadge =
                  ev.shift_type === 'night'
                    ? 'Nocturno'
                    : ev.shift_type === 'split'
                      ? 'Partido'
                      : null;
                const durationMins = Math.max(
                  0,
                  Math.round(
                    (new Date(ev.end_time).getTime() - new Date(ev.start_time).getTime()) / 60000,
                  ),
                );
                const isLive = activeEventIdSet.has(ev.id);

                return (
                  <li
                    key={ev.id}
                    className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-[#F8FAFC]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-xs font-bold text-[#0F172A]"
                        style={{
                          borderColor: emp?.color ?? cal?.color ?? '#CBD5E1',
                          backgroundColor: `${emp?.color ?? cal?.color ?? '#0F172A'}15`,
                        }}
                      >
                        {initials}
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-semibold text-[#0F172A]">
                            {employeeName}
                          </p>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                            {deptLabel}
                          </span>
                          {shiftBadge ? (
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                shiftBadge === 'Nocturno'
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-blue-50 text-[#1E3A8A]'
                              }`}
                            >
                              {shiftBadge}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-xs tabular-nums text-[#64748B]">
                          {formatTimeInZone(ev.start_time, timeZone)} -{' '}
                          {formatTimeInZone(ev.end_time, timeZone)} ·{' '}
                          {formatDurationMinutesCompact(durationMins)}
                        </p>
                      </div>
                    </div>

                    {isLive ? (
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        En servicio
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Panel derecho: Bolsa única de horas extras y accesos (5 columnas) */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#1E3A8A]" />
                <h2 className="text-sm font-bold text-[#0F172A]">Bolsa de horas extras</h2>
              </div>
              <Link href="/overtime" className="text-xs font-semibold text-[#1E3A8A] hover:underline">
                Ver historial
              </Link>
            </div>

            <div className="mt-4 flex items-baseline justify-between gap-2">
              <p
                className={`text-3xl font-bold tracking-tight tabular-nums ${
                  netMinutes < 0 ? 'text-rose-700' : 'text-[#0F172A]'
                }`}
              >
                {netMinutes > 0 ? '+' : ''}
                {formatMinutesToHoursMinutes(netMinutes)}
              </p>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
                Saldo neto
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#1E3A8A] transition-all"
                style={{ width: `${earnedRatio}%` }}
              />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                  + Ganadas
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">
                  +{formatMinutesToHoursMinutes(earnedMinutes)}
                </p>
              </div>
              <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                  - Disfrutadas
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-amber-700">
                  -{formatMinutesToHoursMinutes(usedMinutes)}
                </p>
              </div>
            </div>

            <Link
              href="/overtime?new=true"
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4 text-[#1E3A8A]" />
              Registrar movimiento
            </Link>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-[#0F172A]">Accesos rápidos</h2>
            <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-[#E2E8F0]">
              <Link
                href="/team"
                className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                <span className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#1E3A8A]" />
                  Aprobaciones y equipo
                </span>
                <ArrowRight className="h-4 w-4 text-[#64748B]" />
              </Link>
              <Link
                href="/settings"
                className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                <span className="flex items-center gap-2">
                  <Settings className="h-4 w-4 text-[#64748B]" />
                  Ajustes, copias y cerrar sesión
                </span>
                <ArrowRight className="h-4 w-4 text-[#64748B]" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
