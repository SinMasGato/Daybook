import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CalendarDays,
  Clock,
  Lock,
  Plus,
} from 'lucide-react';
import { TodayOfflineBanner } from '@/components/TodayOfflineBanner';
import { TodayMedQuickCard } from '@/components/TodayMedQuickCard';
import { TimeClockWidget, type ClockShiftOption } from '@/components/TimeClockWidget';
import {
  shouldShowTimeClockWidget,
  type CoworkerTodayShift,
  type DashboardWindowEventItem,
  type MedShiftOverlapAlertsResult,
  type ShiftCountdownInfo,
  type TodayMedSummary,
  type TodaySplitShiftSummary,
} from '@/lib/services/dashboardService';
import type { RestViolationAlert, WeeklyWorkCardSummary } from '@/lib/services/scheduleService';
import type { TimeClockEntryRow } from '@/lib/services/timeClockService';
import {
  formatMinutesToHoursMinutes,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

export interface PersonalDashboardCalendarMeta {
  name: string;
  color: string;
  category: string;
}

export interface PersonalDashboardViewProps {
  userId: string;
  todayStr: string;
  formattedToday: string;
  nowTimeStr: string;
  timeZone: string;
  greeting: string;
  dailyFocusMessage: string;
  primaryOrgId: string | null;
  primaryOrgName: string | null;
  coworkerOnly: boolean;
  sharedCoworkersToday: number;
  coworkerTodayShifts?: CoworkerTodayShift[];
  myTodayEventsCount: number;
  myPlannedMinutes: number;
  netMinutes: number;
  earnedMinutes: number;
  usedMinutes: number;
  overtimeAlertThresholdMinutes?: number | null;
  pendingCount: number;
  showMedications: boolean;
  todayMedSummary: TodayMedSummary | null;
  medShiftOverlapAlerts?: MedShiftOverlapAlertsResult | null;
  weeklyWorkSummary: WeeklyWorkCardSummary | null;
  personalRestAlerts: RestViolationAlert[];
  myUpcomingWorkShift: DashboardWindowEventItem | null;
  upcomingShiftCountdown?: ShiftCountdownInfo | null;
  todaySplitShiftSummary?: TodaySplitShiftSummary | null;
  myPersonalEvents: DashboardWindowEventItem[];
  calendarMetaById: Record<string, PersonalDashboardCalendarMeta>;
  myTodayShifts: ClockShiftOption[];
  activeClockEntry: TimeClockEntryRow | null;
  recentClockEntries: TimeClockEntryRow[];
  timeClockSchemaPending: boolean;
  personalNotesAvailable: boolean;
  personalNotesCount: number;
  periodSummaryChip?: {
    periodLabel: string;
    plannedMinutes: number;
    actualClockedMinutes: number;
    contractMinutes: number | null;
  } | null;
}

export function PersonalDashboardView({
  userId,
  todayStr,
  formattedToday,
  nowTimeStr,
  timeZone,
  greeting,
  dailyFocusMessage,
  primaryOrgId,
  primaryOrgName,
  coworkerOnly,
  sharedCoworkersToday,
  coworkerTodayShifts = [],
  myTodayEventsCount,
  myPlannedMinutes,
  netMinutes,
  earnedMinutes,
  usedMinutes,
  overtimeAlertThresholdMinutes = null,
  pendingCount,
  showMedications,
  todayMedSummary,
  medShiftOverlapAlerts = null,
  weeklyWorkSummary,
  personalRestAlerts,
  myUpcomingWorkShift,
  upcomingShiftCountdown = null,
  todaySplitShiftSummary = null,
  myPersonalEvents,
  calendarMetaById,
  myTodayShifts,
  activeClockEntry,
  recentClockEntries,
  timeClockSchemaPending,
  personalNotesAvailable,
  personalNotesCount,
  periodSummaryChip = null,
}: PersonalDashboardViewProps) {
  const nextShiftLabel = myUpcomingWorkShift
    ? `${formatShortDateEs(
        getLocalDateParts(new Date(myUpcomingWorkShift.start_time), timeZone).dateStr,
      )} ${formatTimeInZone(myUpcomingWorkShift.start_time, timeZone)} - ${formatTimeInZone(
        myUpcomingWorkShift.end_time,
        timeZone,
      )} · ${myUpcomingWorkShift.title}`
    : null;
  const nextMedSlot = showMedications ? todayMedSummary?.nextPendingSlot ?? null : null;
  const nextMedLabel = nextMedSlot
    ? `${nextMedSlot.scheduledTime} · ${nextMedSlot.name}${
        nextMedSlot.dosage ? ` (${nextMedSlot.dosage})` : ''
      }`
    : null;

  const activeClockTimeLabel = activeClockEntry
    ? formatTimeInZone(activeClockEntry.clock_in, timeZone)
    : null;
  const weeklyPlannedHours = weeklyWorkSummary
    ? Math.round((weeklyWorkSummary.plannedMinutesThisWeek / 60) * 10) / 10
    : 0;
  const weeklyTargetHours =
    weeklyWorkSummary && weeklyWorkSummary.weeklyTargetMinutes > 0
      ? Math.round((weeklyWorkSummary.weeklyTargetMinutes / 60) * 10) / 10
      : null;
  const weeklyProgressPercent =
    weeklyTargetHours && weeklyTargetHours > 0
      ? Math.min(100, Math.round((weeklyPlannedHours / weeklyTargetHours) * 100))
      : null;

  return (
    <section className="space-y-5">
      <TodayOfflineBanner
        userId={userId}
        dateStr={todayStr}
        eventsCount={myTodayEventsCount}
        plannedMinutesToday={myPlannedMinutes}
        netMinutes={netMinutes}
        nextShiftLabel={nextShiftLabel}
        nextMedLabel={nextMedLabel}
      />

      <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-subtle">
              <span className="inline-flex items-center gap-1.5 text-brand-primary">
                <Building2 className="h-3.5 w-3.5" />
                {primaryOrgName
                  ? `${primaryOrgName} · ${coworkerOnly ? 'Cuadrante compartido' : 'Mi jornada'}`
                  : 'Mi jornada'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
                {formattedToday}
              </span>
              {activeClockEntry ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  En turno ahora · desde {activeClockTimeLabel}
                </span>
              ) : upcomingShiftCountdown ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-800/60 dark:bg-blue-950/60 dark:text-blue-300">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Próximo turno · {upcomingShiftCountdown.label}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
                  Hoy libras / Sin turno activo
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">{greeting}</h1>
            <p className="text-xs font-medium text-ink-muted">{dailyFocusMessage}</p>
            <p className="text-xs text-ink-subtle">
              {coworkerOnly
                ? `Consulta tus turnos y tus compañeras de hoy (${sharedCoworkersToday} en el cuadrante compartido). Tus horas extras son 100% privadas.`
                : 'Consulta tu próximo turno, ficha tu jornada y gestiona tu bolsa de horas.'}
            </p>
          </div>

          <Link
            href={coworkerOnly ? '/overtime?new=true' : '/overtime?new=true&kind=request'}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] dark:bg-brand-primary dark:text-slate-950 dark:hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {coworkerOnly ? 'Apuntar horas' : 'Solicitar día / cambio'}
          </Link>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3.5 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            {weeklyWorkSummary ? (
              <div className="flex items-center gap-2.5">
                <span className="font-medium text-ink-muted">
                  Semana:{' '}
                  <strong className="font-semibold tabular-nums text-ink">
                    {weeklyPlannedHours}h
                    {weeklyTargetHours ? ` / ${weeklyTargetHours}h` : ''}
                  </strong>
                </span>
                {weeklyProgressPercent !== null ? (
                  <div
                    role="progressbar"
                    aria-label="Progreso de horas semanales"
                    aria-valuenow={weeklyProgressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-2 w-20 overflow-hidden rounded-full bg-surface-muted"
                  >
                    <div
                      className="h-full rounded-full bg-brand-primary transition-all"
                      style={{ width: `${weeklyProgressPercent}%` }}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <span className="font-medium text-ink-muted">
              Bolsa:{' '}
              <strong className="font-semibold tabular-nums text-ink">
                {formatMinutesToHoursMinutes(netMinutes)}
              </strong>
            </span>

            {periodSummaryChip ? (
              <Link
                href="/overtime"
                className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-ink-muted transition hover:border-brand-primary/40 hover:text-ink"
              >
                <span className="capitalize">{periodSummaryChip.periodLabel}:</span>
                <strong className="font-semibold tabular-nums text-ink">
                  {formatMinutesToHoursMinutes(periodSummaryChip.actualClockedMinutes)}
                </strong>
                <span>/ {formatMinutesToHoursMinutes(periodSummaryChip.plannedMinutes)} plan.</span>
              </Link>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/calendar"
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-muted px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-brand-primary/40"
            >
              Ver cuadrante
            </Link>
            <Link
              href="/notes"
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-muted px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-brand-primary/40"
            >
              Bitácora
            </Link>
            {showMedications ? (
              <Link
                href="/meds"
                className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-muted px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-brand-primary/40"
              >
                Medicación
              </Link>
            ) : null}
          </div>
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

      {showMedications && medShiftOverlapAlerts && medShiftOverlapAlerts.count > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 shadow-xs"
        >
          <div className="min-w-0 space-y-1">
            <p className="font-semibold text-amber-900">Lleva tu medicación al turno</p>
            <ul className="space-y-0.5 text-amber-800">
              {medShiftOverlapAlerts.alerts.map((alert) => (
                <li key={`${alert.medicationId}__${alert.scheduledTime}`} className="tabular-nums">
                  {alert.scheduledTime} · {alert.medicationName}
                  {alert.dosage ? ` (${alert.dosage})` : ''} · durante tu turno{' '}
                  {alert.shiftStartLabel} - {alert.shiftEndLabel}
                </li>
              ))}
            </ul>
          </div>
          <Link
            href="/meds?focus=next"
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-amber-900 px-3 text-xs font-semibold text-white transition hover:bg-amber-800"
          >
            Ver tomas
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : null}

      {weeklyWorkSummary || (showMedications && todayMedSummary) ? (
        <div
          className={`grid grid-cols-1 gap-5 ${
            weeklyWorkSummary && showMedications && todayMedSummary ? 'lg:grid-cols-2' : ''
          }`}
        >
          {showMedications && todayMedSummary ? (
            <TodayMedQuickCard
              userId={userId}
              logDate={todayStr}
              initialSummary={todayMedSummary}
              nowTimeStr={nowTimeStr}
            />
          ) : null}

          {weeklyWorkSummary ? (
            <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-brand-primary" />
                  <h2 className="text-sm font-bold text-ink">
                    Mi semana y próximos días libres
                  </h2>
                </div>
                <Link href="/calendar" className="text-xs font-semibold text-brand-primary hover:underline">
                  Ver cuadrante
                </Link>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
                  <p className="text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
                    Horas esta semana
                  </p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-ink">
                    {formatMinutesToHoursMinutes(weeklyWorkSummary.plannedMinutesThisWeek)}{' '}
                    <span className="text-xs font-semibold text-ink-subtle">
                      / {formatMinutesToHoursMinutes(weeklyWorkSummary.weeklyTargetMinutes)}
                    </span>
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
                  <p className="text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
                    Próximo día libre
                  </p>
                  <p className="mt-1 text-xl font-bold text-ink">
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

      {coworkerOnly && coworkerTodayShifts.length > 0 ? (
        <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-brand-primary" />
              <h2 className="text-sm font-bold text-ink">En el cuadrante hoy</h2>
            </div>
            <Link href="/calendar" className="text-xs font-semibold text-brand-primary hover:underline">
              Ver cuadrante
            </Link>
          </div>
          <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {coworkerTodayShifts.map((shift) => (
              <li
                key={shift.id}
                className="flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-muted px-3 py-2.5"
              >
                <span
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                  style={{ backgroundColor: shift.color }}
                >
                  {shift.initials}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">
                    {shift.displayName}
                  </p>
                  <p className="text-xs tabular-nums text-ink-subtle">
                    {shift.startTimeLabel} - {shift.endTimeLabel}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {shouldShowTimeClockWidget({
        coworkerOnly,
        hasActiveClockEntry: activeClockEntry !== null,
      }) ? (
        <TimeClockWidget
          userId={userId}
          timeZone={timeZone}
          primaryOrgId={primaryOrgId}
          activeEntry={activeClockEntry}
          recentEntries={recentClockEntries}
          todayShifts={myTodayShifts}
          schemaPending={timeClockSchemaPending}
          forcePersonalMode={coworkerOnly}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-brand-primary" />
              <h2 className="text-sm font-bold text-ink">Mi próximo turno</h2>
            </div>
            <Link href="/calendar" className="text-xs font-semibold text-brand-primary hover:underline">
              Mi horario
            </Link>
          </div>

          {myUpcomingWorkShift ? (
            <div className="mt-4 rounded-lg border border-border-subtle bg-surface-muted p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-brand-primary tabular-nums">
                  {formatShortDateEs(
                    getLocalDateParts(new Date(myUpcomingWorkShift.start_time), timeZone).dateStr,
                  )}
                </p>
                {upcomingShiftCountdown ? (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                      upcomingShiftCountdown.status === 'in_progress'
                        ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                        : 'bg-blue-50 text-brand-primary ring-1 ring-blue-200/80'
                    }`}
                  >
                    {upcomingShiftCountdown.label}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-base font-bold text-ink">
                {myUpcomingWorkShift.title}
              </p>
              <p className="mt-0.5 text-xs tabular-nums text-ink-subtle">
                {formatTimeInZone(myUpcomingWorkShift.start_time, timeZone)} -{' '}
                {formatTimeInZone(myUpcomingWorkShift.end_time, timeZone)}
              </p>
              {todaySplitShiftSummary ? (
                <p className="mt-2 rounded-md border border-amber-200/80 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium tabular-nums text-amber-900">
                  {todaySplitShiftSummary.label}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              <p className="rounded-lg border border-dashed border-border-subtle bg-surface-muted p-4 text-xs text-ink-subtle">
                No tienes turnos próximos asignados en este momento.
              </p>
              {todaySplitShiftSummary ? (
                <p className="rounded-md border border-amber-200/80 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium tabular-nums text-amber-900">
                  {todaySplitShiftSummary.label}
                </p>
              ) : null}
            </div>
          )}

          <Link
            href="/calendar"
            className="mt-4 inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted"
          >
            Ver mi calendario completo
            <ArrowRight className="h-3.5 w-3.5 text-brand-primary" />
          </Link>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-brand-primary" />
              <h2 className="text-sm font-bold text-ink">Mi bolsa de horas</h2>
            </div>
            <Link href="/overtime" className="text-xs font-semibold text-brand-primary hover:underline">
              Ver historial
            </Link>
          </div>

          <div className="mt-4 flex items-baseline justify-between gap-2">
            <p
              className={`text-3xl font-bold tracking-tight tabular-nums ${
                netMinutes < 0 ? 'text-rose-700' : 'text-ink'
              }`}
            >
              {netMinutes > 0 ? '+' : ''}
              {formatMinutesToHoursMinutes(netMinutes)}
            </p>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              {pendingCount === 1 ? '1 pendiente' : `${pendingCount} pendientes`}
            </span>
          </div>

          {overtimeAlertThresholdMinutes && overtimeAlertThresholdMinutes > 0 ? (
            <>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-[#1E3A8A] transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((Math.max(0, netMinutes) / overtimeAlertThresholdMinutes) * 100),
                    )}%`,
                  }}
                />
              </div>
              <p className="mt-1.5 text-[11px] font-medium tabular-nums text-ink-subtle">
                {formatMinutesToHoursMinutes(Math.max(0, netMinutes))} / límite{' '}
                {formatMinutesToHoursMinutes(overtimeAlertThresholdMinutes)}
              </p>
            </>
          ) : null}

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-border-subtle bg-surface-muted px-3 py-2">
              <p className="text-[10px] font-bold tracking-wider text-ink-subtle uppercase">
                + Ganadas
              </p>
              <p className="mt-0.5 text-sm font-bold tabular-nums text-emerald-700">
                +{formatMinutesToHoursMinutes(earnedMinutes)}
              </p>
            </div>
            <div className="rounded-lg border border-border-subtle bg-surface-muted px-3 py-2">
              <p className="text-[10px] font-bold tracking-wider text-ink-subtle uppercase">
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

      <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-brand-primary" />
            <h2 className="text-sm font-bold text-ink">Mis temas personales</h2>
          </div>
          <Link
            href="/calendar?scope=personal&new=true"
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border-subtle bg-surface-muted px-3 text-xs font-semibold text-ink transition hover:border-[#1E3A8A]/40 hover:bg-surface-card"
          >
            <Plus className="h-3.5 w-3.5 text-brand-primary" />
            Añadir tema personal
          </Link>
        </div>

        {myPersonalEvents.length > 0 ? (
          <ul className="mt-3 divide-y divide-border-subtle rounded-lg border border-border-subtle">
            {myPersonalEvents.map((ev) => {
              const cal = calendarMetaById[ev.calendar_id];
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
                      <p className="truncate text-sm font-semibold text-ink">{ev.title}</p>
                      <p className="text-xs tabular-nums text-ink-subtle">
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
          <p className="mt-3 rounded-lg border border-dashed border-border-subtle bg-surface-muted p-4 text-xs text-ink-subtle">
            Aún no tienes citas ni temas personales próximos. Este espacio es privado: solo tú
            puedes verlo.
          </p>
        )}

        {showMedications ? (
          <div className="mt-3 flex items-center justify-end">
            <Link
              href="/meds"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary hover:underline"
            >
              Control de medicación (privado)
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : null}
      </div>

      {personalNotesAvailable ? (
        <Link
          href="/notes"
          className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-card px-5 py-4 shadow-xs transition hover:border-[#1E3A8A]/40 hover:bg-surface-muted"
        >
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[#2D6A4F]" />
              <h2 className="text-sm font-bold text-ink">Bitácora privada</h2>
            </div>
            <p className="text-xs tabular-nums text-ink-subtle">
              {personalNotesCount}{' '}
              {personalNotesCount === 1 ? 'apunte' : 'apuntes'} · Solo tú puedes verlos
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-primary">
            Abrir
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </Link>
      ) : null}
    </section>
  );
}
