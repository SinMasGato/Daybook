import { NextResponse } from 'next/server';
import * as webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { getLocalDateParts } from '@/lib/time';
import {
  PERSONAL_24H_MAX_MINUTES,
  SHIFT_1H_MAX_MINUTES,
  SHIFT_30M_MIN_MINUTES,
  classifyPersonalReminderWindow,
  classifyShiftReminderWindow,
  fetchWorkEventsForUser,
  formatPersonalNotificationTargetTime,
  isAuthorizedCronHeader,
  isMissingColumnError,
  isTimeInWindow,
  resolveUserWorkContext,
} from '@/lib/cron/reminders';
import type { NotificationType } from '@/types/database';

export const dynamic = 'force-dynamic';

const WINDOW_MS = 10 * 60 * 1000;

interface UserReminderSettings {
  user_id: string;
  timezone: string;
  roster_name?: string | null;
  overtime_reminder_enabled: boolean;
  overtime_reminder_delay_minutes: number;
  shift_reminder_1h_enabled?: boolean;
  shift_reminder_30m_enabled?: boolean;
}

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

  let settingsRows: UserReminderSettings[] | null = null;
  const { data: fullSettingsRows, error: fullSettingsError } = await supabase
    .from('user_settings')
    .select(
      'user_id, timezone, roster_name, overtime_reminder_enabled, overtime_reminder_delay_minutes, shift_reminder_1h_enabled, shift_reminder_30m_enabled',
    )
    .in('user_id', userIds);

  if (isMissingColumnError(fullSettingsError)) {
    const { data: baseSettingsRows } = await supabase
      .from('user_settings')
      .select('user_id, timezone, roster_name, overtime_reminder_enabled, overtime_reminder_delay_minutes')
      .in('user_id', userIds);
    settingsRows = (baseSettingsRows ?? []).map((row) => ({
      ...row,
      shift_reminder_1h_enabled: true,
      shift_reminder_30m_enabled: true,
    }));
  } else {
    settingsRows = (fullSettingsRows as UserReminderSettings[] | null) ?? [];
  }

  const settingsByUser = new Map<string, UserReminderSettings>(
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

    const workContext = await resolveUserWorkContext(supabase, {
      userId,
      rosterName: settings?.roster_name,
    });

    async function reserveAndSendWithType(params: {
      notificationType: NotificationType;
      referenceId: string;
      targetDate: string;
      targetTime: string;
      payload: { title: string; body: string; url: string };
    }): Promise<{ status: 'sent' | 'duplicate' | 'error'; errorCode?: string }> {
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

      if (alreadySent) return { status: 'duplicate' };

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

      // Si el insert falla (ej. 23514 sin migración o 23505 duplicado), no enviamos push
      // para evitar spam repetido cada 5 minutos.
      if (reserveError || !insertedLog) {
        return { status: 'error', errorCode: reserveError?.code };
      }

      const delivered = await sendToUser(userId, payload);
      if (!delivered) {
        await supabase.from('notification_logs').delete().eq('id', insertedLog.id);
      }

      return { status: 'sent' };
    }

    async function tryReserveAndSendNotification(params: {
      notificationType: NotificationType;
      referenceId: string;
      targetDate: string;
      targetTime: string;
      payload: { title: string; body: string; url: string };
    }): Promise<void> {
      const result = await reserveAndSendWithType(params);

      if (
        result.status === 'error' &&
        result.errorCode === '23514' &&
        params.notificationType === 'shift_upcoming_1h'
      ) {
        // Fallback temporal si la migración 015 aún no se ejecutó en Supabase.
        await reserveAndSendWithType({
          ...params,
          notificationType: 'shift_upcoming',
          targetTime: `${params.targetTime}#1h`,
        });
      }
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
    const min15Iso = new Date(nowMs + SHIFT_30M_MIN_MINUTES * 60_000).toISOString();
    const max75Iso = new Date(nowMs + SHIFT_1H_MAX_MINUTES * 60_000).toISOString();
    const max24hIso = new Date(nowMs + PERSONAL_24H_MAX_MINUTES * 60_000).toISOString();

    const shift1hEnabled = settings?.shift_reminder_1h_enabled ?? true;
    const shift30mEnabled = settings?.shift_reminder_30m_enabled ?? true;

    // 2. Turnos de trabajo próximos en dos fases: 1h antes (46-75m) y 30m salida (15-45m)
    const upcomingShifts = await fetchWorkEventsForUser(supabase, {
      userId,
      context: workContext,
      column: 'start_time',
      rangeStart: min15Iso,
      rangeEnd: max75Iso,
    });
    for (const ev of upcomingShifts) {
      const window = classifyShiftReminderWindow(ev.start_time, nowMs);
      if (!window) continue;

      const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
      if (window === '1h' && shift1hEnabled) {
        await tryReserveAndSendNotification({
          notificationType: 'shift_upcoming_1h',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime: evLocal.timeStr,
          payload: {
            title: 'Turno en 1 hora',
            body: `"${ev.title}" empieza a las ${evLocal.timeStr}. Prepárate con tiempo.`,
            url: '/',
          },
        });
      } else if (window === '30m' && shift30mEnabled) {
        await tryReserveAndSendNotification({
          notificationType: 'shift_upcoming',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime: evLocal.timeStr,
          payload: {
            title: 'Hora de salir a trabajar',
            body: `"${ev.title}" empieza a las ${evLocal.timeStr}. ¡Ya es hora de salir!`,
            url: '/',
          },
        });
      }
    }

    // 3. Temas personales próximos: 24h antes (1410-1455 min) y 30m antes (15-45 min)
    if (workContext.ownPersonalCalIds.length > 0) {
      const { data: upcomingPersonal } = await supabase
        .from('events')
        .select('id, title, start_time, organization_id')
        .eq('user_id', userId)
        .in('calendar_id', workContext.ownPersonalCalIds)
        .is('organization_id', null)
        .gte('start_time', min15Iso)
        .lte('start_time', max24hIso)
        .order('start_time', { ascending: true })
        .limit(200);

      for (const ev of upcomingPersonal ?? []) {
        const window = classifyPersonalReminderWindow(ev.start_time, nowMs);
        if (!window) continue;

        const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
        const targetTime = formatPersonalNotificationTargetTime(evLocal.timeStr, window);

        await tryReserveAndSendNotification({
          notificationType: 'personal_event',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime,
          payload:
            window === '24h'
              ? {
                  title: 'Recordatorio para mañana',
                  body: `"${ev.title}" es mañana a las ${evLocal.timeStr}.`,
                  url: '/calendar?scope=personal',
                }
              : {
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

      const finishedEvents = await fetchWorkEventsForUser(supabase, {
        userId,
        context: workContext,
        column: 'end_time',
        rangeStart,
        rangeEnd,
      });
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
