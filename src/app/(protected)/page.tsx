import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarDays, Clock, Pill, Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import {
  formatMinutesToHoursMinutes,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

export const dynamic = 'force-dynamic';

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
  const todayStr = getLocalDateParts(new Date(), timeZone).dateStr;

  // Ventana amplia UTC para cubrir cualquier offset horario del día local.
  const [y, m, d] = todayStr.split('-').map(Number);
  const windowStart = new Date(Date.UTC(y, m - 1, d - 1, 0, 0, 0)).toISOString();
  const windowEnd = new Date(Date.UTC(y, m - 1, d + 2, 0, 0, 0)).toISOString();

  const [calendarsResult, eventsResult, medsResult, medLogsResult, overtimeResult] =
    await Promise.all([
      supabase
        .from('calendars')
        .select('id, name, color')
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

  const calendarMap = new Map<string, { name: string; color: string }>();
  for (const cal of calendarsResult.data ?? []) {
    calendarMap.set(cal.id, { name: cal.name, color: cal.color });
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
    <section className="space-y-4">
      <div>
        <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Hoy</p>
        <h1 className="text-2xl font-bold text-slate-900">Resumen del día</h1>
        <p className="text-xs text-slate-500">{todayStr}</p>
      </div>

      {/* 1. Agenda de hoy */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">Agenda de hoy</h2>
          </div>
          <Link href="/calendar" className="text-xs font-semibold text-slate-600 hover:text-slate-900">
            Ver calendario
          </Link>
        </div>

        {todayEvents.length === 0 ? (
          <p className="text-sm text-slate-500">
            No tienes turnos ni eventos hoy.{' '}
            <Link href="/calendar" className="font-semibold text-slate-900 underline">
              Añadir en calendario
            </Link>
          </p>
        ) : (
          <ul className="space-y-2">
            {todayEvents.map((ev) => {
              const cal = calendarMap.get(ev.calendar_id);
              return (
                <li
                  key={ev.id}
                  className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5"
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: cal?.color ?? '#3B82F6' }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">{ev.title}</p>
                    <p className="text-xs text-slate-500">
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
        className="block rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-slate-300"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Pill className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-bold text-slate-900">Medicinas de hoy</h2>
          </div>
          <span className="text-xs font-semibold text-slate-600">Abrir checklist</span>
        </div>

        <div className="mt-3 flex items-baseline justify-between">
          <p className="text-lg font-bold text-slate-900">
            {completedMedSlots}/{totalMedSlots} completadas
          </p>
          <p
            className={`text-xs font-semibold ${
              pendingMedSlots > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {pendingMedSlots > 0 ? `${pendingMedSlots} pendientes` : 'Todo al día'}
          </p>
        </div>
      </Link>

      {/* 3. Bolsa de horas extras */}
      <div className="rounded-2xl border border-slate-200 bg-slate-900 p-4 text-white shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-300" />
            <h2 className="text-sm font-bold">Bolsa de horas extras</h2>
          </div>
          <Link href="/overtime" className="text-xs font-semibold text-slate-300 hover:text-white">
            Ver historial
          </Link>
        </div>

        <p
          className={`mt-2 text-2xl font-bold ${
            netMinutes < 0 ? 'text-rose-300' : 'text-emerald-300'
          }`}
        >
          {netMinutes > 0 ? '+' : ''}
          {formatMinutesToHoursMinutes(netMinutes)}
        </p>

        <Link
          href="/overtime?new=true"
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-100"
        >
          <Plus className="h-4 w-4" />
          Apuntar horas extras
        </Link>
      </div>
    </section>
  );
}
