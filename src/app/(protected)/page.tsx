import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarDays, Clock, Heart, Pill, Plus, Sparkles } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getDailyLoveMessage } from '@/lib/daily-love';
import {
  BoxingGloveIcon,
  ChefKnifeIcon,
  PuppyIcon,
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
  const dailyLoveMessage = getDailyLoveMessage(todayStr);

  // Ventana amplia UTC para cubrir cualquier offset horario del día local.
  const [y, m, d] = todayStr.split('-').map(Number);
  const windowStart = new Date(Date.UTC(y, m - 1, d - 1, 0, 0, 0)).toISOString();
  const windowEnd = new Date(Date.UTC(y, m - 1, d + 2, 0, 0, 0)).toISOString();

  const [calendarsResult, eventsResult, medsResult, medLogsResult, overtimeResult] =
    await Promise.all([
      supabase
        .from('calendars')
        .select('id, name, color, category')
        .eq('user_id', user.id),
      supabase
        .from('events')
        .select('id, calendar_id, title, start_time, end_time')
        .eq('user_id', user.id)
        .gte('start_time', windowStart)
        .lt('start_time', windowEnd)
        .order('start_time', { ascending: true }),
      supabase
        .from('medications')
        .select('id, name, schedule_times')
        .eq('user_id', user.id)
        .eq('active', true),
      supabase
        .from('medication_logs')
        .select('medication_id, scheduled_time, taken')
        .eq('user_id', user.id)
        .eq('log_date', todayStr),
      supabase
        .from('overtime_entries')
        .select('entry_type, minutes')
        .eq('user_id', user.id),
    ]);

  const calendarMap = new Map<string, { name: string; color: string; category: string }>();
  for (const cal of calendarsResult.data ?? []) {
    calendarMap.set(cal.id, { name: cal.name, color: cal.color, category: cal.category });
  }

  const todayEvents = (eventsResult.data ?? []).filter(
    (ev) => getLocalDateParts(new Date(ev.start_time), timeZone).dateStr === todayStr,
  );

  const takenSet = new Set<string>();
  for (const log of medLogsResult.data ?? []) {
    if (log.taken) {
      takenSet.add(`${log.medication_id}__${log.scheduled_time}`);
    }
  }

  let totalMedSlots = 0;
  let completedMedSlots = 0;
  for (const med of medsResult.data ?? []) {
    for (const scheduledTime of med.schedule_times) {
      totalMedSlots += 1;
      if (takenSet.has(`${med.id}__${scheduledTime}`)) {
        completedMedSlots += 1;
      }
    }
  }
  const pendingMedSlots = totalMedSlots - completedMedSlots;
  const medProgress = totalMedSlots > 0 ? Math.round((completedMedSlots / totalMedSlots) * 100) : 100;

  let earned = 0;
  let used = 0;
  for (const row of overtimeResult.data ?? []) {
    if (row.entry_type === 'earned') {
      earned += row.minutes;
    } else {
      used += row.minutes;
    }
  }
  const netMinutes = earned - used;

  return (
    <section className="space-y-5">
      <div className="rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-[0_2px_12px_rgba(28,25,23,0.04)]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50/90 ring-1 ring-amber-200/60">
            <PuppyIcon className="h-9 w-9" />
          </div>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-[#2D6A4F]">
              <Sparkles className="h-3.5 w-3.5" />
              {todayStr}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-stone-800">{greeting}</h1>
            <p className="text-xs text-stone-500">Todo organizado, un paso a la vez.</p>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-200/60 bg-gradient-to-br from-rose-50/80 via-amber-50/40 to-white px-4 py-3.5">
          <Heart className="mt-0.5 h-4 w-4 shrink-0 fill-rose-400 text-rose-400" />
          <p className="text-sm leading-relaxed text-stone-700">{dailyLoveMessage}</p>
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

      {/* 2. Medicinas de hoy */}
      <Link
        href="/meds"
        className="block rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-[0_2px_12px_rgba(28,25,23,0.04)] transition hover:border-emerald-700/30"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-2xl bg-emerald-50 text-[#2D6A4F]">
              <Pill className="h-4 w-4" />
            </div>
            <h2 className="text-sm font-bold text-stone-800">Medicinas de hoy</h2>
          </div>
          <span className="text-xs font-semibold text-[#2D6A4F]">Abrir checklist</span>
        </div>

        <div className="mt-4 flex items-baseline justify-between">
          <p className="text-lg font-bold text-stone-800">
            {completedMedSlots}/{totalMedSlots} completadas
          </p>
          <p
            className={`text-xs font-semibold ${
              pendingMedSlots > 0 ? 'text-amber-700' : 'text-[#2D6A4F]'
            }`}
          >
            {pendingMedSlots > 0 ? `${pendingMedSlots} pendientes` : 'Todo al día'}
          </p>
        </div>

        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-stone-100">
          <div
            className="h-full rounded-full bg-[#2D6A4F] transition-all duration-500"
            style={{ width: `${medProgress}%` }}
          />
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
