import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Pill,
  Plus,
  Users,
} from 'lucide-react';
import { DashboardPdfButton } from '@/components/DashboardPdfButton';
import { TimeClockWidget, type ClockShiftOption } from '@/components/TimeClockWidget';
import { TodayOfflineBanner } from '@/components/TodayOfflineBanner';
import {
  groupCompanyTodayEvents,
  type DashboardWindowEventItem,
  type OnDutySummary,
} from '@/lib/services/dashboardService';
import type { EmployeeRow } from '@/lib/services/organizationService';
import type { TimeClockEntryRow } from '@/lib/services/timeClockService';
import type { CalendarPdfInfo } from '@/lib/export/pdfReport';
import { formatMinutesToHoursMinutes } from '@/lib/time';

export interface CompanyDashboardViewProps {
  userId: string;
  userEmail: string;
  todayStr: string;
  formattedToday: string;
  timeZone: string;
  greeting: string;
  primaryOrgId: string | null;
  primaryOrgName: string | null;
  todayEvents: DashboardWindowEventItem[];
  activeCalendars: CalendarPdfInfo[];
  calendarMap: Map<string, { name: string; color: string; category: string }>;
  departmentNameById: Map<string, string>;
  employeeById: Map<string, EmployeeRow>;
  employeeByLegacyCalId: Map<string, EmployeeRow>;
  onDuty: OnDutySummary;
  plannedMinutesToday: number;
  peopleCountToday: number;
  pendingCount: number;
  netMinutes: number;
  earnedMinutes: number;
  usedMinutes: number;
  earnedRatio: number;
  showMedications?: boolean;
  overtimeAlertThresholdMinutes?: number | null;
  myTodayShifts: ClockShiftOption[];
  activeClockEntry: TimeClockEntryRow | null;
  recentClockEntries: TimeClockEntryRow[];
  timeClockSchemaPending: boolean;
}

export function CompanyDashboardView({
  userId,
  userEmail,
  todayStr,
  formattedToday,
  timeZone,
  greeting,
  primaryOrgId,
  primaryOrgName,
  todayEvents,
  activeCalendars,
  calendarMap,
  departmentNameById,
  employeeById,
  employeeByLegacyCalId,
  onDuty,
  plannedMinutesToday,
  peopleCountToday,
  pendingCount,
  netMinutes,
  earnedMinutes,
  usedMinutes,
  earnedRatio,
  showMedications = true,
  overtimeAlertThresholdMinutes = 900,
  myTodayShifts,
  activeClockEntry,
  recentClockEntries,
  timeClockSchemaPending,
}: CompanyDashboardViewProps) {
  const groupedEvents = groupCompanyTodayEvents({
    todayEvents,
    calendarMap,
    departmentNameById,
    employeeById,
    employeeByLegacyCalId,
    activeEventIds: onDuty.activeEventIds,
    timeZone,
  });
  const threshold =
    overtimeAlertThresholdMinutes && overtimeAlertThresholdMinutes > 0
      ? overtimeAlertThresholdMinutes
      : null;
  const overtimeBarPercent = threshold
    ? Math.min(100, Math.round((Math.max(0, netMinutes) / threshold) * 100))
    : earnedRatio;

  return (
    <section className="space-y-5">
      <TodayOfflineBanner
        userId={userId}
        dateStr={todayStr}
        eventsCount={todayEvents.length}
        plannedMinutesToday={plannedMinutesToday}
        netMinutes={netMinutes}
      />

      {/* Cabecera corporativa sobria con una sola acción primaria sólida */}
      <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-subtle">
              <span className="inline-flex items-center gap-1.5 text-brand-primary">
                <Building2 className="h-3.5 w-3.5" />
                {primaryOrgName ? `${primaryOrgName} · Control horario` : 'Panel operativo'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-muted">
                {formattedToday}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">{greeting}</h1>
            <p className="text-xs text-ink-subtle">
              Resumen de personal en turno, cobertura del día y estado de equipo.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <DashboardPdfButton
              dateStr={todayStr}
              timeZone={timeZone}
              userEmail={userEmail}
              todayEvents={todayEvents}
              calendars={activeCalendars}
              netMinutes={netMinutes}
              earnedMinutes={earnedMinutes}
              usedMinutes={usedMinutes}
            />
            <Link
              href="/calendar"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted"
            >
              <CalendarDays className="h-3.5 w-3.5 text-ink-subtle" />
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
        primaryOrgId={primaryOrgId}
        activeEntry={activeClockEntry}
        recentEntries={recentClockEntries}
        todayShifts={myTodayShifts}
        schemaPending={timeClockSchemaPending}
      />

      {/* Bloque en tiempo real: En servicio ahora */}
      <div className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                onDuty.onDutyCount > 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-border-subtle bg-surface-muted text-ink-subtle'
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
                <p className="text-sm font-bold text-ink tabular-nums">
                  En servicio ahora:{' '}
                  {onDuty.onDutyCount === 0
                    ? '0 personas'
                    : onDuty.onDutyCount === 1
                      ? '1 persona'
                      : `${onDuty.onDutyCount} personas`}
                </p>
              </div>
              <p className="mt-0.5 text-xs text-ink-subtle tabular-nums">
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
                  className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-muted px-2.5 py-1 text-xs font-semibold text-ink-muted tabular-nums"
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
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
        <div className="col-span-2 rounded-xl border border-border-subtle bg-surface-card p-3.5 shadow-xs sm:col-span-1 sm:p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
              Turnos hoy
            </span>
            <CalendarDays className="h-4 w-4 text-brand-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-ink">
            {todayEvents.length}
          </p>
          <p className="mt-1 text-xs text-ink-subtle">
            {peopleCountToday} {peopleCountToday === 1 ? 'empleado en agenda' : 'empleados en agenda'}
          </p>
        </div>

        <div className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
              Cobertura planificada
            </span>
            <Users className="h-4 w-4 text-brand-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-ink">
            {formatMinutesToHoursMinutes(plannedMinutesToday)}
          </p>
          <p className="mt-1 text-xs text-ink-subtle">Total horas del día</p>
        </div>

        <Link
          href="/team"
          className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs transition hover:border-[#1E3A8A]/40 hover:bg-surface-muted"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
              Aprobaciones equipo
            </span>
            <CheckCircle2 className="h-4 w-4 text-amber-700" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{pendingCount}</p>
          <p className="mt-1 flex items-center justify-between text-xs text-ink-subtle">
            <span>{pendingCount === 1 ? 'Solicitud pendiente' : 'Solicitudes pendientes'}</span>
            <ArrowRight className="h-3.5 w-3.5 text-brand-primary" />
          </p>
        </Link>
      </div>

      {/* Consola principal de 12 columnas */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Agenda operativa de hoy (7 columnas) */}
        <div className="rounded-xl border border-border-subtle bg-surface-card shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3.5">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-brand-primary" />
              <h2 className="text-sm font-bold text-ink">Agenda operativa de hoy</h2>
              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-ink-muted ring-1 ring-[#E2E8F0]">
                {groupedEvents.length}
              </span>
            </div>
            <Link
              href="/calendar"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary hover:underline"
            >
              Ver calendario
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {todayEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-semibold text-ink">Sin turnos programados hoy</p>
              <p className="mt-1 text-xs text-ink-subtle">
                Crea un turno en el calendario o importa un cuadrante.
              </p>
              <Link
                href="/calendar"
                className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                Abrir calendario
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {groupedEvents.map((group) => (
                <li
                  key={group.groupKey}
                  className={`flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-surface-muted ${
                    group.liveStatus === 'finished' ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-xs font-bold text-ink"
                      style={{
                        borderColor: group.color,
                        backgroundColor: `${group.color}15`,
                      }}
                    >
                      {group.initials}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-ink">
                          {group.employeeName}
                        </p>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                          {group.deptLabel}
                        </span>
                        {group.shiftBadge ? (
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              group.shiftBadge === 'Nocturno'
                                ? 'bg-slate-900 text-white'
                                : 'bg-blue-50 text-brand-primary'
                            }`}
                          >
                            {group.shiftBadge}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs tabular-nums text-ink-subtle">
                        {group.timeRangesLabel} · {group.durationLabel}
                      </p>
                      {group.liveStatus === 'live' && group.progressPercent !== null ? (
                        <div
                          role="progressbar"
                          aria-valuenow={group.progressPercent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Progreso del turno de ${group.employeeName}`}
                          className="mt-1.5 h-1.5 w-36 overflow-hidden rounded-full bg-surface-muted"
                        >
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all"
                            style={{ width: `${group.progressPercent}%` }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {group.liveStatus === 'live' ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:ring-emerald-800/60">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                      En vivo
                    </span>
                  ) : group.liveStatus === 'upcoming' ? (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-ink-muted ring-1 ring-border-subtle">
                      Próximo{group.nextStartTimeLabel ? ` · ${group.nextStartTimeLabel}` : ''}
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-ink-subtle ring-1 ring-border-subtle">
                      Finalizado
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Panel derecho: Bolsa única de horas extras y accesos (5 columnas) */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-brand-primary" />
                <h2 className="text-sm font-bold text-ink">Bolsa de horas extras</h2>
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
                Saldo neto
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#1E3A8A] transition-all"
                style={{ width: `${overtimeBarPercent}%` }}
              />
            </div>
            {threshold ? (
              <p className="mt-1.5 text-[11px] font-medium tabular-nums text-ink-subtle">
                {formatMinutesToHoursMinutes(Math.max(0, netMinutes))} / límite{' '}
                {formatMinutesToHoursMinutes(threshold)}
              </p>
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
              href="/overtime?new=true"
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-4 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98]"
            >
              <Plus className="h-4 w-4 text-brand-primary" />
              Registrar movimiento
            </Link>
          </div>

          <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
            <h2 className="text-sm font-bold text-ink">Acciones rápidas</h2>
            <div className="mt-3 divide-y divide-border-subtle rounded-lg border border-border-subtle">
              <Link
                href="/overtime?quick=now"
                className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-ink hover:bg-surface-muted"
              >
                <span className="flex items-center gap-2">
                  <Plus className="h-4 w-4 text-brand-primary" />
                  + Apuntar extras ahora
                </span>
                <ArrowRight className="h-4 w-4 text-ink-subtle" />
              </Link>
              {showMedications ? (
                <Link
                  href="/meds?focus=next"
                  className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-ink hover:bg-surface-muted"
                >
                  <span className="flex items-center gap-2">
                    <Pill className="h-4 w-4 text-[#2D6A4F]" />
                    Mi medicación / Próxima toma
                  </span>
                  <ArrowRight className="h-4 w-4 text-ink-subtle" />
                </Link>
              ) : null}
              <Link
                href="/calendar"
                className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-ink hover:bg-surface-muted"
              >
                <span className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-brand-primary" />
                  Cuadrante semanal
                </span>
                <ArrowRight className="h-4 w-4 text-ink-subtle" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
