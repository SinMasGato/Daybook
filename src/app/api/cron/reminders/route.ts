import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import * as webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { getLocalDateParts } from '@/lib/time';

export const dynamic = 'force-dynamic';

const WINDOW_MS = 10 * 60 * 1000;

function isAuthorized(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7);
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getMinutesOfDay(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function isTimeInWindow(targetTime: string, nowTime: string, windowMinutes: number): boolean {
  const target = getMinutesOfDay(targetTime);
  const now = getMinutesOfDay(nowTime);
  const diff = now - target;
  return diff >= 0 && diff <= windowMinutes;
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'CRON_SECRET no está configurado.' },
      { status: 503 },
    );
  }

  if (!isAuthorized(request.headers.get('authorization'), cronSecret)) {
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

          const { data: alreadySent } = await supabase
            .from('notification_logs')
            .select('id')
            .eq('user_id', userId)
            .eq('notification_type', 'medication')
            .eq('reference_id', med.id)
            .eq('target_date', localNow.dateStr)
            .eq('target_time', time)
            .maybeSingle();

          if (alreadySent) continue;

          const delivered = await sendToUser(userId, {
            title: `Medicina: ${med.name}`,
            body: med.dosage
              ? `Toma programada a las ${time} (${med.dosage}).`
              : `Toma programada a las ${time}.`,
            url: '/meds',
          });

          if (delivered) {
            await supabase.from('notification_logs').insert({
              user_id: userId,
              notification_type: 'medication',
              reference_id: med.id,
              target_date: localNow.dateStr,
              target_time: time,
            });
          }
        }
      }
    }

    // 2. Recordatorio de horas extras
    if (settings?.overtime_reminder_enabled ?? true) {
      const delayMinutes = settings?.overtime_reminder_delay_minutes ?? 15;
      const delayMs = delayMinutes * 60 * 1000;

      const { data: workCalendars } = await supabase
        .from('calendars')
        .select('id')
        .eq('user_id', userId)
        .eq('category', 'work');

      const workCalendarIds = (workCalendars ?? []).map((c) => c.id);

      if (workCalendarIds.length > 0) {
        const rangeStart = new Date(windowStart.getTime() - delayMs).toISOString();
        const rangeEnd = new Date(now.getTime() - delayMs).toISOString();

        const { data: finishedEvents } = await supabase
          .from('events')
          .select('id, title, end_time')
          .eq('user_id', userId)
          .in('calendar_id', workCalendarIds)
          .gte('end_time', rangeStart)
          .lte('end_time', rangeEnd);

        for (const ev of finishedEvents ?? []) {
          const evLocal = getLocalDateParts(new Date(ev.end_time), timezone);

          const { data: alreadySent } = await supabase
            .from('notification_logs')
            .select('id')
            .eq('user_id', userId)
            .eq('notification_type', 'overtime_check')
            .eq('reference_id', ev.id)
            .eq('target_date', evLocal.dateStr)
            .eq('target_time', evLocal.timeStr)
            .maybeSingle();

          if (alreadySent) continue;

          const delivered = await sendToUser(userId, {
            title: '¿Hiciste horas extras hoy?',
            body: `Terminaste "${ev.title}". ¿Hiciste horas extras hoy? Apúntalas aquí.`,
            url: '/overtime?new=true',
          });

          if (delivered) {
            await supabase.from('notification_logs').insert({
              user_id: userId,
              notification_type: 'overtime_check',
              reference_id: ev.id,
              target_date: evLocal.dateStr,
              target_time: evLocal.timeStr,
            });
          }
        }
      }
    }
  }

  return NextResponse.json({ sent, cleaned });
}
