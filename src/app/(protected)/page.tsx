import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  ArrowRight,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Plus,
  Settings,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getDailyFocusMessage } from '@/lib/daily-focus';
import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import { listUserOrganizations } from '@/lib/services/organizationService';
import { DashboardPdfButton } from '@/components/DashboardPdfButton';
import { TodayOfflineBanner } from '@/components/TodayOfflineBanner';
import {
  formatMinutesToHoursMinutes,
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
    .select('timezone')
    .eq('user_id', user.id)
    .maybeSingle();

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const localNow = getLocalDateParts(new Date(), timeZone);
  const todayStr = localNow.dateStr;
  const greeting = getGreeting(localNow.timeStr);
  const dailyFocusMessage = getDailyFocusMessage(todayStr);

  // Ventana amplia UTC para cubrir cualquier offset horario del día local.
  const [y, m, d] = todayStr.split('-').map(Number);
  const windowStart = new Date(Date.UTC(y, m - 1, d - 1, 0, 0, 0)).toISOString();
  const windowEnd = new Date(Date.UTC(y, m - 1, d + 2, 0, 0, 0)).toISOString();

  const [calendarsResult, eventsResult, overtimeResult, orgsResult] = await Promise.all([
    // Sin filtro por user_id: RLS devuelve calendarios y eventos propios y de la organización.
    // select('*') evita errores si la columna deleted_at (migración 005) aún no existe.
    supabase.from('calendars').select('*'),
    supabase
      .from('events')
      .select('id, calendar_id, title, start_time, end_time, notes')
      .gte('start_time', windowStart)
      .lt('start_time', windowEnd)
      .order('start_time', { ascending: true }),
    supabase
      .from('overtime_entries')
      .select('entry_type, minutes, status')
      .eq('user_id', user.id),
    listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
  ]);

  const activeCalendars = (calendarsResult.data ?? []).filter((cal) => !cal.deleted_at);
  const calendarMap = new Map<string, { name: string; color: string; category: string }>();
  for (const cal of activeCalendars) {
    calendarMap.set(cal.id, { name: cal.name, color: cal.color, category: cal.category });
  }

  const todayEvents = (eventsResult.data ?? []).filter(
    (ev) =>
      calendarMap.has(ev.calendar_id) &&
      getLocalDateParts(new Date(ev.start_time), timeZone).dateStr === todayStr,
  );

  const plannedMinutesToday = todayEvents.reduce((total, ev) => {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return total;
    return total + Math.round((endMs - startMs) / 60000);
  }, 0);
  const peopleCountToday = new Set(todayEvents.map((ev) => ev.calendar_id)).size;

  const overtimeRows = overtimeResult.data ?? [];
  const { netMinutes, earnedMinutes, usedMinutes } = computeOvertimeSummary(overtimeRows);
  const pendingCount = overtimeRows.filter((row) => row.status === 'pending').length;
  const organizations = orgsResult.ok ? orgsResult.data : [];
  const primaryOrg = organizations[0] ?? null;

  const earnedRatio =
    earnedMinutes + usedMinutes > 0
      ? Math.round((earnedMinutes / (earnedMinutes + usedMinutes)) * 100)
      : 0;

  return (
    <section className="space-y-5">
      <TodayOfflineBanner
        userId={user.id}
        dateStr={todayStr}
        eventsCount={todayEvents.length}
        plannedMinutesToday={plannedMinutesToday}
        netMinutes={netMinutes}
      />

      {/* Cabecera de consola estilo Salesforce / Jira */}
      <div className="rounded-xl border border-[#DFE1E6] bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#5E6C84]">
              <span className="inline-flex items-center gap-1 text-[#0052CC]">
                <Building2 className="h-3.5 w-3.5" />
                {primaryOrg ? primaryOrg.name : 'Espacio personal'}
              </span>
              <span>/</span>
              <span>Panel operativo</span>
              <span className="rounded bg-[#F4F5F7] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#42526E]">
                {todayStr}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-[#172B4D]">{greeting}</h1>
            <p className="text-xs text-[#5E6C84]">{dailyFocusMessage}</p>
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
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#DFE1E6] bg-white px-3 text-xs font-semibold text-[#172B4D] shadow-xs transition hover:bg-[#F4F5F7]"
            >
              <CalendarDays className="h-3.5 w-3.5 text-[#5E6C84]" />
              Cuadrante
            </Link>
            <Link
              href="/overtime?new=true"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0052CC] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#0747A6]"
            >
              <Plus className="h-3.5 w-3.5" />
              Apuntar horas
            </Link>
          </div>
        </div>
      </div>

      {/* Tira de KPIs ejecutivos (4 métricas clave) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#DFE1E6] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#5E6C84] uppercase">
              Turnos hoy
            </span>
            <CalendarDays className="h-4 w-4 text-[#0052CC]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#172B4D]">
            {todayEvents.length}
          </p>
          <p className="mt-1 text-xs text-[#5E6C84]">
            {peopleCountToday} {peopleCountToday === 1 ? 'calendario activo' : 'calendarios activos'}
          </p>
        </div>

        <div className="rounded-xl border border-[#DFE1E6] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#5E6C84] uppercase">
              Cobertura hoy
            </span>
            <Users className="h-4 w-4 text-[#006644]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#172B4D]">
            {formatMinutesToHoursMinutes(plannedMinutesToday)}
          </p>
          <p className="mt-1 text-xs text-[#5E6C84]">Horas programadas</p>
        </div>

        <div className="rounded-xl border border-[#DFE1E6] bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#5E6C84] uppercase">
              Bolsa neta
            </span>
            <Clock className="h-4 w-4 text-[#0052CC]" />
          </div>
          <p
            className={`mt-2 text-2xl font-bold tabular-nums ${
              netMinutes < 0 ? 'text-[#BF2600]' : 'text-[#006644]'
            }`}
          >
            {netMinutes > 0 ? '+' : ''}
            {formatMinutesToHoursMinutes(netMinutes)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#5E6C84]">
            +{formatMinutesToHoursMinutes(earnedMinutes)} / -{formatMinutesToHoursMinutes(usedMinutes)}
          </p>
        </div>

        <Link
          href="/team"
          className="rounded-xl border border-[#DFE1E6] bg-white p-4 shadow-xs transition hover:border-[#0052CC]/40 hover:bg-[#FAFBFC]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-wider text-[#5E6C84] uppercase">
              Estado equipo
            </span>
            <CheckCircle2 className="h-4 w-4 text-[#974F0C]" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#172B4D]">
            {pendingCount}
          </p>
          <p className="mt-1 flex items-center justify-between text-xs text-[#5E6C84]">
            <span>{pendingCount === 1 ? 'Solicitud pendiente' : 'Solicitudes pendientes'}</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#0052CC]" />
          </p>
        </Link>
      </div>

      {/* Consola principal de 12 columnas */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Cola de turnos del día (7 columnas) */}
        <div className="rounded-xl border border-[#DFE1E6] bg-white shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#DFE1E6] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-[#0052CC]" />
              <h2 className="text-sm font-bold text-[#172B4D]">Agenda operativa de hoy</h2>
              <span className="rounded-full bg-[#F4F5F7] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#42526E]">
                {todayEvents.length}
              </span>
            </div>
            <Link
              href="/calendar"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0052CC] hover:underline"
            >
              Ver calendario
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {todayEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-semibold text-[#172B4D]">Sin turnos programados hoy</p>
              <p className="mt-1 text-xs text-[#5E6C84]">
                Puedes crear un turno manualmente o importar una captura de cuadrante.
              </p>
              <Link
                href="/calendar"
                className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#E9F2FF] px-3 text-xs font-semibold text-[#0052CC] hover:bg-blue-100"
              >
                Abrir calendario
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-[#EBECF0]">
              {todayEvents.map((ev) => {
                const cal = calendarMap.get(ev.calendar_id);
                const categoryLabel =
                  cal?.category === 'work'
                    ? 'Turno'
                    : cal?.category === 'boxing'
                      ? 'Actividad'
                      : 'Agenda';
                return (
                  <li
                    key={ev.id}
                    className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-[#FAFBFC]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="h-8 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: cal?.color ?? '#0052CC' }}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#172B4D]">{ev.title}</p>
                        <p className="mt-0.5 text-xs tabular-nums text-[#5E6C84]">
                          {formatTimeInZone(ev.start_time, timeZone)} -{' '}
                          {formatTimeInZone(ev.end_time, timeZone)}
                          {cal ? ` · ${cal.name}` : ''}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-bold uppercase ${
                        cal?.category === 'work'
                          ? 'bg-[#DEEBFF] text-[#0747A6]'
                          : cal?.category === 'boxing'
                            ? 'bg-[#FFFAE6] text-[#974F0C]'
                            : 'bg-[#F4F5F7] text-[#42526E]'
                      }`}
                    >
                      {categoryLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Panel derecho de métricas y acciones rápidas (5 columnas) */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-xl border border-[#DFE1E6] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#0052CC]" />
                <h2 className="text-sm font-bold text-[#172B4D]">Balance de Horas Extras</h2>
              </div>
              <Link href="/overtime" className="text-xs font-semibold text-[#0052CC] hover:underline">
                Historial
              </Link>
            </div>

            <div className="mt-4 flex items-baseline justify-between gap-2">
              <p
                className={`text-3xl font-bold tracking-tight tabular-nums ${
                  netMinutes < 0 ? 'text-[#BF2600]' : 'text-[#172B4D]'
                }`}
              >
                {netMinutes > 0 ? '+' : ''}
                {formatMinutesToHoursMinutes(netMinutes)}
              </p>
              <span className="rounded bg-[#E3FCEF] px-2 py-0.5 text-[11px] font-bold text-[#006644]">
                Saldo neto
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#EBECF0]">
              <div
                className="h-full rounded-full bg-[#0052CC] transition-all"
                style={{ width: `${earnedRatio}%` }}
              />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-[#DFE1E6] bg-[#F4F5F7] px-3 py-2">
                <p className="text-[10px] font-bold tracking-wider text-[#5E6C84] uppercase">
                  + Ganadas
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-[#006644]">
                  +{formatMinutesToHoursMinutes(earnedMinutes)}
                </p>
              </div>
              <div className="rounded-lg border border-[#DFE1E6] bg-[#F4F5F7] px-3 py-2">
                <p className="text-[10px] font-bold tracking-wider text-[#5E6C84] uppercase">
                  - Disfrutadas
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-[#974F0C]">
                  -{formatMinutesToHoursMinutes(usedMinutes)}
                </p>
              </div>
            </div>

            <Link
              href="/overtime?new=true"
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0052CC] px-4 text-sm font-semibold text-white transition hover:bg-[#0747A6] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" />
              Registrar horas extras
            </Link>
          </div>

          <div className="rounded-xl border border-[#DFE1E6] bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-[#172B4D]">Accesos rápidos</h2>
            <div className="mt-3 divide-y divide-[#EBECF0] rounded-lg border border-[#DFE1E6]">
              <Link
                href="/team"
                className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-[#172B4D] hover:bg-[#FAFBFC]"
              >
                <span className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#0052CC]" />
                  Aprobaciones y equipo
                </span>
                <ArrowRight className="h-4 w-4 text-[#5E6C84]" />
              </Link>
              <Link
                href="/settings"
                className="flex min-h-11 items-center justify-between px-3.5 text-sm font-medium text-[#172B4D] hover:bg-[#FAFBFC]"
              >
                <span className="flex items-center gap-2">
                  <Settings className="h-4 w-4 text-[#5E6C84]" />
                  Copias (JSON / PDF) y 2FA
                </span>
                <ArrowRight className="h-4 w-4 text-[#5E6C84]" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
