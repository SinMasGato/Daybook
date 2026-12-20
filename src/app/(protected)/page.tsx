import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarDays, Clock, Plus, Sparkles, Sun, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getDailyFocusMessage } from '@/lib/daily-focus';
import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import {
  BoxingGloveIcon,
  ChefKnifeIcon,
} from '@/components/icons/FriendlyIcons';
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

  const [calendarsResult, eventsResult, overtimeResult] = await Promise.all([
    // Sin filtro por user_id: RLS devuelve calendarios y eventos propios y de la organización.
    // select('*') evita errores si la columna deleted_at (migración 005) aún no existe.
    supabase.from('calendars').select('*'),
    supabase
      .from('events')
      .select('id, calendar_id, title, start_time, end_time')
      .gte('start_time', windowStart)
      .lt('start_time', windowEnd)
      .order('start_time', { ascending: true }),
    supabase
      .from('overtime_entries')
      .select('entry_type, minutes')
      .eq('user_id', user.id),
  ]);

  const calendarMap = new Map<string, { name: string; color: string; category: string }>();
  for (const cal of calendarsResult.data ?? []) {
    if (cal.deleted_at) continue;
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

  const { netMinutes } = computeOvertimeSummary(overtimeResult.data ?? []);

  return (
    <section className="space-y-5">
      <div className="rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-[0_2px_12px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-[#2D6A4F] ring-1 ring-emerald-200/70">
            <Sun className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#2D6A4F]">
              <Sparkles className="h-3.5 w-3.5" />
              {todayStr}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#1C1917]">{greeting}</h1>
            <p className="text-xs text-[#6B7280]">Resumen y enfoque del día</p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-stone-200/70 bg-[#FAF8F5] px-4 py-3.5">
          <p className="text-[11px] font-semibold tracking-wider text-stone-500 uppercase">
            Enfoque de hoy
          </p>
          <p className="mt-1 text-sm leading-relaxed text-stone-700">{dailyFocusMessage}</p>
        </div>
      </div>

      {/* 1. Agenda de hoy */}
      <div className="rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-[0_2px_12px_rgba(28,25,23,0.04)]">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-emerald-50 text-[#2D6A4F]">
              <CalendarDays className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-bold text-stone-800">Agenda de hoy</h2>
          </div>
          <Link
            href="/calendar"
            className="text-xs font-semibold text-[#2D6A4F] transition hover:text-emerald-900"
          >
            Ver calendario
          </Link>
        </div>

        {todayEvents.length === 0 ? (
          <p className="text-sm leading-relaxed text-stone-500">
            Hoy tienes el día despejado.{' '}
            <Link href="/calendar" className="font-semibold text-[#2D6A4F] underline underline-offset-2">
              Añadir en calendario
            </Link>
          </p>
        ) : (
          <ul className="space-y-2.5">
            {todayEvents.map((ev) => {
              const cal = calendarMap.get(ev.calendar_id);
              return (
                <li
                  key={ev.id}
                  className="flex items-center gap-3 rounded-2xl border border-stone-100 bg-[#FAF8F5] px-3.5 py-3"
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: cal?.color ?? '#2D6A4F' }}
                  />
                  {cal?.category === 'work' ? (
                    <ChefKnifeIcon className="h-5 w-5 shrink-0" />
                  ) : cal?.category === 'boxing' ? (
                    <BoxingGloveIcon className="h-5 w-5 shrink-0" />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#1C1917]">{ev.title}</p>
                    <p className="text-xs text-[#6B7280] tabular-nums">
                      {formatTimeInZone(ev.start_time, timeZone)} -{' '}
                      {formatTimeInZone(ev.end_time, timeZone)}
                      {cal ? ` · ${cal.name}` : ''}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 2. Cobertura de turnos hoy */}
      <Link
        href="/team"
        className="block rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-[0_2px_12px_rgba(28,25,23,0.04)] transition hover:border-emerald-700/30"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-emerald-50 text-[#2D6A4F]">
              <Users className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-bold text-stone-800">Cobertura de turnos hoy</h2>
          </div>
          <span className="text-xs font-semibold text-[#2D6A4F]">Ver equipo</span>
        </div>

        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-lg font-bold tabular-nums text-stone-800">
            {todayEvents.length} {todayEvents.length === 1 ? 'turno' : 'turnos'} ·{' '}
            {formatMinutesToHoursMinutes(plannedMinutesToday)} cubiertas
          </p>
          <p className="text-xs font-semibold tabular-nums text-[#6B7280]">
            {peopleCountToday} {peopleCountToday === 1 ? 'persona' : 'personas'} en agenda
          </p>
        </div>
      </Link>

      {/* 3. Bolsa de horas extras */}
      <div className="rounded-3xl border border-emerald-900/10 bg-[#2D6A4F] p-5 text-white shadow-[0_4px_18px_rgba(45,106,79,0.18)]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-white/15">
              <Clock className="h-4 w-4 text-emerald-50" />
            </div>
            <h2 className="text-sm font-bold">Bolsa de horas extras</h2>
          </div>
          <Link href="/overtime" className="text-xs font-semibold text-emerald-100 hover:text-white">
            Ver historial
          </Link>
        </div>

        <p className="mt-3 text-3xl font-bold tracking-tight text-white tabular-nums">
          {netMinutes > 0 ? '+' : ''}
          {formatMinutesToHoursMinutes(netMinutes)}
        </p>

        <Link
          href="/overtime?new=true"
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#F7F5F2] px-4 text-sm font-semibold text-[#2D6A4F] transition-all duration-150 select-none hover:bg-white active:scale-[0.98]"
        >
          <Plus className="h-4 w-4" />
          Apuntar horas extras
        </Link>
      </div>
    </section>
  );
}
