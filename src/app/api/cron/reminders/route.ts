import { NextResponse } from 'next/server';
import * as webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { getLocalDateParts } from '@/lib/time';
import { isAuthorizedCronHeader, isTimeInWindow, isUpcomingInWindow } from '@/lib/cron/reminders';
import type { NotificationType } from '@/types/database';

export const dynamic = 'force-dynamic';

const WINDOW_MS = 10 * 60 * 1000;
const UPCOMING_MIN_MINUTES = 15;
const UPCOMING_MAX_MINUTES = 45;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'CRON_SECRET no está configurado.' },
      { status: 503 },
    );
  }

  if (!isAuthorizedCronHeader(request.headers.get('authorization'), cronSecret)) {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
  }

  const vapidPublic = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT ?? 'mailto:admin@mi-agenda.local';

  if (!vapidPublic || !vapidPrivate) {
    return NextResponse.json(
      { error: 'Faltan claves VAPID en el servidor.' },
      { status: 503 },
    );
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const supabase = createAdminClient();
  const now = new Date();
  const windowStart = new Date(now.getTime() - WINDOW_MS);

  const { data: subscriptions, error: subsError } = await supabase
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth');

  if (subsError) {
    return NextResponse.json(
      { error: 'No se pudieron leer las suscripciones.' },
      { status: 500 },
    );
  }

  if (!subscriptions || subscriptions.length === 0) {
    return NextResponse.json({ sent: 0, cleaned: 0 });
  }

  const subsByUser = new Map<string, typeof subscriptions>();
  for (const sub of subscriptions) {
    const list = subsByUser.get(sub.user_id) ?? [];
    list.push(sub);
    subsByUser.set(sub.user_id, list);
  }

  const userIds = Array.from(subsByUser.keys());

  const { data: settingsRows } = await supabase
    .from('user_settings')
    .select('user_id, timezone, overtime_reminder_enabled, overtime_reminder_delay_minutes')
    .in('user_id', userIds);

  const settingsByUser = new Map(
    (settingsRows ?? []).map((row) => [row.user_id, row]),
  );

  let sent = 0;
  let cleaned = 0;

  async function sendToUser(
    userId: string,
    payload: { title: string; body: string; url: string },
  ): Promise<boolean> {
    const userSubs = subsByUser.get(userId) ?? [];
    let delivered = false;

    for (const sub of userSubs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          JSON.stringify(payload),
        );
        delivered = true;
        sent += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined;
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id);
          cleaned += 1;
        }
      }
    }

    return delivered;
  }

  for (const userId of userIds) {
    const settings = settingsByUser.get(userId);
    const timezone = settings?.timezone ?? 'Europe/Madrid';
    const localNow = getLocalDateParts(now, timezone);

    const [{ data: userCalendars }, { data: linkedEmployees }] = await Promise.all([
      supabase
        .from('calendars')
        .select('id, category')
        .eq('user_id', userId)
        .is('deleted_at', null),
      supabase
        .from('employees')
        .select('id, legacy_calendar_id')
        .eq('user_id', userId)
        .eq('is_active', true),
    ]);

    const ownWorkCalIds = (userCalendars ?? [])
      .filter((c) => c.category === 'work')
      .map((c) => c.id);
    const ownPersonalCalIds = (userCalendars ?? [])
      .filter((c) => c.category !== 'work')
      .map((c) => c.id);
    const linkedEmployeeIds = (linkedEmployees ?? []).map((e) => e.id);
    const linkedLegacyCalIds = (linkedEmployees ?? [])
      .map((e) => e.legacy_calendar_id)
      .filter((id): id is string => Boolean(id));

    async function tryReserveAndSendNotification(params: {
      notificationType: NotificationType;
      referenceId: string;
      targetDate: string;
      targetTime: string;
      payload: { title: string; body: string; url: string };
    }): Promise<void> {
      const { notificationType, referenceId, targetDate, targetTime, payload } = params;

      const { data: alreadySent } = await supabase
        .from('notification_logs')
        .select('id')
        .eq('user_id', userId)
        .eq('notification_type', notificationType)
        .eq('reference_id', referenceId)
        .eq('target_date', targetDate)
        .eq('target_time', targetTime)
        .maybeSingle();

      if (alreadySent) return;

      const { data: insertedLog, error: reserveError } = await supabase
        .from('notification_logs')
        .insert({
          user_id: userId,
          notification_type: notificationType,
          reference_id: referenceId,
          target_date: targetDate,
          target_time: targetTime,
        })
        .select('id')
        .single();

      // Si el insert falla (ej. 23514 sin migración 013 o 23505 duplicado), no enviamos push
      // para evitar spam repetido cada 5 minutos.
      if (reserveError || !insertedLog) return;

      const delivered = await sendToUser(userId, payload);
      if (!delivered) {
        await supabase.from('notification_logs').delete().eq('id', insertedLog.id);
      }
    }

    async function fetchWorkEvents(
      column: 'start_time' | 'end_time',
      rangeStart: string,
      rangeEnd: string,
    ): Promise<Array<{ id: string; title: string; start_time: string; end_time: string }>> {
      const queries: Array<
        PromiseLike<{
          data: Array<{ id: string; title: string; start_time: string; end_time: string }> | null;
        }>
      > = [];

      if (ownWorkCalIds.length > 0) {
        queries.push(
          supabase
            .from('events')
            .select('id, title, start_time, end_time')
            .eq('user_id', userId)
            .in('calendar_id', ownWorkCalIds)
            .gte(column, rangeStart)
            .lte(column, rangeEnd),
        );
      }

      if (linkedEmployeeIds.length > 0) {
        queries.push(
          supabase
            .from('events')
            .select('id, title, start_time, end_time')
            .in('employee_id', linkedEmployeeIds)
            .gte(column, rangeStart)
            .lte(column, rangeEnd),
        );
      }

      if (linkedLegacyCalIds.length > 0) {
        queries.push(
          supabase
            .from('events')
            .select('id, title, start_time, end_time')
            .in('calendar_id', linkedLegacyCalIds)
            .gte(column, rangeStart)
            .lte(column, rangeEnd),
        );
      }

      if (queries.length === 0) return [];
      const results = await Promise.all(queries);
      const uniqueById = new Map<
        string,
        { id: string; title: string; start_time: string; end_time: string }
      >();
      for (const res of results) {
        for (const ev of res.data ?? []) {
          uniqueById.set(ev.id, ev);
        }
      }
      return Array.from(uniqueById.values());
    }

    // 1. Recordatorios de medicación
    const { data: meds } = await supabase
      .from('medications')
      .select('id, name, dosage, schedule_times')
      .eq('user_id', userId)
      .eq('active', true);

    if (meds && meds.length > 0) {
      const { data: takenLogs } = await supabase
        .from('medication_logs')
        .select('medication_id, scheduled_time, taken')
        .eq('user_id', userId)
        .eq('log_date', localNow.dateStr)
        .eq('taken', true);

      const takenSet = new Set(
        (takenLogs ?? []).map((log) => `${log.medication_id}|${log.scheduled_time}`),
      );

      for (const med of meds) {
        for (const time of med.schedule_times) {
          if (!isTimeInWindow(time, localNow.timeStr, 10)) continue;
          if (takenSet.has(`${med.id}|${time}`)) continue;

          await tryReserveAndSendNotification({
            notificationType: 'medication',
            referenceId: med.id,
            targetDate: localNow.dateStr,
            targetTime: time,
            payload: {
              title: `Medicina: ${med.name}`,
              body: med.dosage
                ? `Toma programada a las ${time} (${med.dosage}).`
                : `Toma programada a las ${time}.`,
              url: '/meds',
            },
          });
        }
      }
    }

    const nowMs = now.getTime();
    const upcomingStartIso = new Date(nowMs + UPCOMING_MIN_MINUTES * 60_000).toISOString();
    const upcomingEndIso = new Date(nowMs + UPCOMING_MAX_MINUTES * 60_000).toISOString();

    // 2. Turnos de trabajo próximos (15-45 min antes)
    const upcomingShifts = await fetchWorkEvents('start_time', upcomingStartIso, upcomingEndIso);
    for (const ev of upcomingShifts) {
      if (!isUpcomingInWindow(ev.start_time, nowMs, UPCOMING_MIN_MINUTES, UPCOMING_MAX_MINUTES)) {
        continue;
      }
      const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
      await tryReserveAndSendNotification({
        notificationType: 'shift_upcoming',
        referenceId: ev.id,
        targetDate: evLocal.dateStr,
        targetTime: evLocal.timeStr,
        payload: {
          title: 'Turno próximo',
          body: `"${ev.title}" empieza a las ${evLocal.timeStr}.`,
          url: '/',
        },
      });
    }

    // 3. Temas personales próximos (15-45 min antes)
    if (ownPersonalCalIds.length > 0) {
      const { data: upcomingPersonal } = await supabase
        .from('events')
        .select('id, title, start_time')
        .eq('user_id', userId)
        .in('calendar_id', ownPersonalCalIds)
        .gte('start_time', upcomingStartIso)
        .lte('start_time', upcomingEndIso);

      for (const ev of upcomingPersonal ?? []) {
        if (!isUpcomingInWindow(ev.start_time, nowMs, UPCOMING_MIN_MINUTES, UPCOMING_MAX_MINUTES)) {
          continue;
        }
        const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
        await tryReserveAndSendNotification({
          notificationType: 'personal_event',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime: evLocal.timeStr,
          payload: {
            title: 'Recordatorio personal',
            body: `"${ev.title}" empieza a las ${evLocal.timeStr}.`,
            url: '/calendar?scope=personal',
          },
        });
      }
    }

    // 4. Recordatorio de horas extras (propios y asignados por empresa)
    if (settings?.overtime_reminder_enabled ?? true) {
      const delayMinutes = settings?.overtime_reminder_delay_minutes ?? 15;
      const delayMs = delayMinutes * 60 * 1000;
      const rangeStart = new Date(windowStart.getTime() - delayMs).toISOString();
      const rangeEnd = new Date(nowMs - delayMs).toISOString();

      const finishedEvents = await fetchWorkEvents('end_time', rangeStart, rangeEnd);
      for (const ev of finishedEvents) {
        const evLocal = getLocalDateParts(new Date(ev.end_time), timezone);
        await tryReserveAndSendNotification({
          notificationType: 'overtime_check',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime: evLocal.timeStr,
          payload: {
            title: '¿Hiciste horas extras hoy?',
            body: `Terminaste "${ev.title}". ¿Hiciste horas extras hoy? Apúntalas aquí.`,
            url: '/overtime?new=true',
          },
        });
      }
    }
  }

  console.info(
    JSON.stringify({
      event: 'cron_reminders_run',
      runAt: now.toISOString(),
      usersChecked: userIds.length,
      sent,
      cleaned,
    }),
  );

  return NextResponse.json({ sent, cleaned });
}
