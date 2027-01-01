import { NextResponse } from 'next/server';
import * as webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSafePushEndpoint } from '@/lib/security/push-endpoint';
import { getLocalDateParts, isMedicationScheduledOnDate } from '@/lib/time';
import {
  PERSONAL_24H_MAX_MINUTES,
  PERSONAL_NOTE_REMINDER_CATEGORIES,
  PERSONAL_NOTE_REMINDER_TIME,
  PERSONAL_NOTE_WINDOW_MINUTES,
  SHIFT_1H_MAX_MINUTES,
  SHIFT_30M_MIN_MINUTES,
  buildMedicationReminderPayload,
  buildOvertimeCheckReminderPayload,
  buildPersonalEventReminderPayload,
  buildPersonalNoteReminderPayload,
  buildShiftReminderPayload,
  classifyNotificationReserveError,
  classifyPersonalReminderWindow,
  classifyShiftReminderWindow,
  formatPersonalNotificationTargetTime,
  isAuthorizedCronHeader,
  isMissingColumnError,
  isTimeInWindow,
  PAYROLL_CUTOFF_REMINDER_TIME,
  PAYROLL_CUTOFF_WINDOW_MINUTES,
  isPayrollCutoffDay,
  buildOpenClockReminderPayload,
  buildPayrollCutoffReminderPayload,
  isOpenClockEntryOverdue,
  shouldMaskPushContent,
  shouldSendMedicationReminders,
  isUserOnAbsenceDate,
} from '@/lib/cron/reminders';
import {
  fetchWorkEventsForUser,
  resolveUserWorkContext,
} from '@/lib/services/workContextService';
import { resolvePayrollPeriodKey } from '@/lib/services/overtimeService';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import type { NotificationType } from '@/types/database';

export const dynamic = 'force-dynamic';

const WINDOW_MS = 10 * 60 * 1000;
const USER_BATCH_SIZE = 5;

interface UserReminderSettings {
  user_id: string;
  timezone: string;
  roster_name?: string | null;
  overtime_reminder_enabled: boolean;
  overtime_reminder_delay_minutes: number;
  shift_reminder_1h_enabled?: boolean;
  shift_reminder_30m_enabled?: boolean;
  payroll_cutoff_day?: number | null;
  push_discrete_mode?: boolean;
  show_medications?: boolean;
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
  const vapidSubject = process.env.VAPID_SUBJECT ?? 'mailto:admin@daybook.local';

  if (!vapidPublic || !vapidPrivate) {
    return NextResponse.json(
      { error: 'Faltan claves VAPID en el servidor.' },
      { status: 503 },
    );
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const supabase = createAdminClient();
  const now = new Date();
  const nowMs = now.getTime();
  const windowStart = new Date(nowMs - WINDOW_MS);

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
      'user_id, timezone, roster_name, overtime_reminder_enabled, overtime_reminder_delay_minutes, shift_reminder_1h_enabled, shift_reminder_30m_enabled, push_discrete_mode, show_medications, payroll_cutoff_day',
    )
    .in('user_id', userIds);

  if (isMissingColumnError(fullSettingsError)) {
    const { data: pre022SettingsRows, error: pre022SettingsError } = await supabase
      .from('user_settings')
      .select(
        'user_id, timezone, roster_name, overtime_reminder_enabled, overtime_reminder_delay_minutes, shift_reminder_1h_enabled, shift_reminder_30m_enabled, show_medications',
      )
      .in('user_id', userIds);

    if (isMissingColumnError(pre022SettingsError)) {
      const { data: baseSettingsRows } = await supabase
        .from('user_settings')
        .select('user_id, timezone, roster_name, overtime_reminder_enabled, overtime_reminder_delay_minutes')
        .in('user_id', userIds);
      settingsRows = (baseSettingsRows ?? []).map((row) => ({
        ...row,
        shift_reminder_1h_enabled: true,
        shift_reminder_30m_enabled: true,
        push_discrete_mode: false,
        show_medications: true,
      }));
    } else {
      settingsRows = ((pre022SettingsRows as UserReminderSettings[] | null) ?? []).map((row) => ({
        ...row,
        push_discrete_mode: false,
      }));
    }
  } else {
    settingsRows = (fullSettingsRows as UserReminderSettings[] | null) ?? [];
  }

  const settingsByUser = new Map<string, UserReminderSettings>(
    (settingsRows ?? []).map((row) => [row.user_id, row]),
  );

  async function sendToUser(
    userId: string,
    payload: { title: string; body: string; url: string },
  ): Promise<{
    delivered: boolean;
    sentCount: number;
    cleanedCount: number;
    skippedUnsafeCount: number;
  }> {
    const userSubs = subsByUser.get(userId) ?? [];
    let delivered = false;
    let sentCount = 0;
    let cleanedCount = 0;
    let skippedUnsafeCount = 0;

    for (const sub of userSubs) {
      if (!isSafePushEndpoint(sub.endpoint)) {
        skippedUnsafeCount += 1;
        console.warn('Suscripción push omitida por endpoint no seguro.', {
          subscriptionId: sub.id,
        });
        continue;
      }

      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          JSON.stringify(payload),
        );
        delivered = true;
        sentCount += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? (err as { statusCode?: number }).statusCode
            : undefined;
        if (statusCode === 404 || statusCode === 410) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id);
          cleanedCount += 1;
        }
      }
    }

    return { delivered, sentCount, cleanedCount, skippedUnsafeCount };
  }

  async function processUserReminders(userId: string): Promise<{ sent: number; cleaned: number }> {
    let userSent = 0;
    let userCleaned = 0;

    const settings = settingsByUser.get(userId);
    const timezone = settings?.timezone ?? 'Europe/Madrid';
    const localNow = getLocalDateParts(now, timezone);
    const discrete = shouldMaskPushContent(settings);
    const medsEnabled = shouldSendMedicationReminders(settings);
    const shouldCheckPersonalNotes = isTimeInWindow(
      PERSONAL_NOTE_REMINDER_TIME,
      localNow.timeStr,
      PERSONAL_NOTE_WINDOW_MINUTES,
    );

    // Fase A: contexto laboral + (solo si medicación está activa) medicamentos y tomas del día + (en ventana 09:00) apuntes del día
    const [workContext, medsRes, takenLogsRes, personalNotesRes, openClockRes] = await Promise.all([
      resolveUserWorkContext(supabase, {
        userId,
        rosterName: settings?.roster_name,
      }),
      medsEnabled
        ? supabase
            .from('medications')
            .select('id, name, dosage, schedule_times, days_of_week')
            .eq('user_id', userId)
            .eq('active', true)
        : Promise.resolve({ data: null, error: null }),
      medsEnabled
        ? supabase
            .from('medication_logs')
            .select('medication_id, scheduled_time, taken')
            .eq('user_id', userId)
            .eq('log_date', localNow.dateStr)
            .eq('taken', true)
        : Promise.resolve({ data: null }),
      shouldCheckPersonalNotes
        ? supabase
            .from('personal_notes')
            .select('id, category')
            .eq('user_id', userId)
            .eq('note_date', localNow.dateStr)
            .in('category', [...PERSONAL_NOTE_REMINDER_CATEGORIES])
            .limit(50)
        : Promise.resolve({ data: null, error: null }),
      (async () =>
        supabase
          .from('time_clock_entries')
          .select('id, clock_in, clock_out, planned_end')
          .eq('user_id', userId)
          .is('clock_out', null)
          .order('clock_in', { ascending: false })
          .limit(1))().catch(() => ({ data: null, error: null })),
    ]);

    async function reserveAndSendWithType(params: {
      notificationType: NotificationType;
      referenceId: string;
      targetDate: string;
      targetTime: string;
      payload: { title: string; body: string; url: string };
    }): Promise<{ status: 'sent' | 'duplicate' | 'error'; errorCode?: string }> {
      const { notificationType, referenceId, targetDate, targetTime, payload } = params;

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

      const reserveResult = classifyNotificationReserveError(reserveError, Boolean(insertedLog));
      if (reserveResult.status === 'duplicate') {
        return { status: 'duplicate' };
      }
      if (reserveResult.status !== 'reserved' || !insertedLog) {
        return { status: 'error', errorCode: reserveResult.errorCode };
      }

      const sendResult = await sendToUser(userId, payload);
      userSent += sendResult.sentCount;
      userCleaned += sendResult.cleanedCount;

      if (!sendResult.delivered) {
        await supabase
          .from('notification_logs')
          .delete()
          .eq('id', insertedLog.id)
          .eq('user_id', userId);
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

      if (result.status === 'error' && result.errorCode === '23514') {
        if (params.notificationType === 'shift_upcoming_1h') {
          // Fallback temporal si la migración 015 aún no se ejecutó en Supabase.
          await reserveAndSendWithType({
            ...params,
            notificationType: 'shift_upcoming',
            targetTime: `${params.targetTime}#1h`,
          });
        } else if (params.notificationType === 'personal_note') {
          // Fallback temporal si la migración 019 aún no se ejecutó en Supabase.
          await reserveAndSendWithType({
            ...params,
            notificationType: 'personal_event',
            targetTime: `${params.targetTime}#note`,
          });
        } else if (params.notificationType === 'payroll_cutoff') {
          // Fallback temporal si la migración 028 aún no se ejecutó en Supabase.
          await reserveAndSendWithType({
            ...params,
            notificationType: 'overtime_check',
            targetTime: `${params.targetTime}#cutoff`,
          });
        }
      }
    }

    // 1. Recordatorios de medicación
    let meds: Array<{
      id: string;
      name: string;
      dosage: string | null;
      schedule_times: string[];
      days_of_week?: number[] | null;
    }> | null = medsRes.data as Array<{
      id: string;
      name: string;
      dosage: string | null;
      schedule_times: string[];
      days_of_week?: number[] | null;
    }> | null;
    if (medsEnabled && medsRes.error && isMissingSchemaError(medsRes.error)) {
      const fallbackMedsRes = await supabase
        .from('medications')
        .select('id, name, dosage, schedule_times')
        .eq('user_id', userId)
        .eq('active', true);
      meds = (fallbackMedsRes.data ?? []).map((row) => ({ ...row, days_of_week: null }));
    }
    if (medsEnabled && meds && meds.length > 0) {
      const takenSet = new Set(
        (takenLogsRes.data ?? []).map((log) => `${log.medication_id}|${log.scheduled_time}`),
      );

      for (const med of meds) {
        if (!isMedicationScheduledOnDate(med.days_of_week, localNow.dateStr)) continue;
        for (const time of med.schedule_times) {
          if (!isTimeInWindow(time, localNow.timeStr, 10)) continue;
          if (takenSet.has(`${med.id}|${time}`)) continue;

          await tryReserveAndSendNotification({
            notificationType: 'medication',
            referenceId: med.id,
            targetDate: localNow.dateStr,
            targetTime: time,
            payload: buildMedicationReminderPayload({
              name: med.name,
              dosage: med.dosage,
              time,
              discrete,
            }),
          });
        }
      }
    }

    const min15Iso = new Date(nowMs + SHIFT_30M_MIN_MINUTES * 60_000).toISOString();
    const max75Iso = new Date(nowMs + SHIFT_1H_MAX_MINUTES * 60_000).toISOString();
    const max24hIso = new Date(nowMs + PERSONAL_24H_MAX_MINUTES * 60_000).toISOString();

    const shift1hEnabled = settings?.shift_reminder_1h_enabled ?? true;
    const shift30mEnabled = settings?.shift_reminder_30m_enabled ?? true;
    const overtimeEnabled = settings?.overtime_reminder_enabled ?? true;
    const delayMinutes = settings?.overtime_reminder_delay_minutes ?? 15;
    const delayMs = delayMinutes * 60 * 1000;
    const overtimeRangeStart = new Date(windowStart.getTime() - delayMs).toISOString();
    const overtimeRangeEnd = new Date(nowMs - delayMs).toISOString();

    // Fase B: turnos próximos, eventos personales próximos y turnos finalizados en paralelo
    const [upcomingShifts, upcomingPersonalRes, finishedEvents] = await Promise.all([
      fetchWorkEventsForUser(supabase, {
        userId,
        context: workContext,
        column: 'start_time',
        rangeStart: min15Iso,
        rangeEnd: max75Iso,
      }),
      workContext.ownPersonalCalIds.length > 0
        ? supabase
            .from('events')
            .select('id, title, start_time, organization_id')
            .eq('user_id', userId)
            .in('calendar_id', workContext.ownPersonalCalIds)
            .is('organization_id', null)
            .gte('start_time', min15Iso)
            .lte('start_time', max24hIso)
            .order('start_time', { ascending: true })
            .limit(200)
        : Promise.resolve({ data: null }),
      overtimeEnabled
        ? fetchWorkEventsForUser(supabase, {
            userId,
            context: workContext,
            column: 'end_time',
            rangeStart: overtimeRangeStart,
            rangeEnd: overtimeRangeEnd,
          })
        : Promise.resolve([]),
    ]);

    const nextLocalDateStr = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    let absenceEntries: Array<{ entry_date: string; entry_type: string }> = [];
    try {
      const { data: absenceRows, error: absenceError } = await supabase
        .from('leave_and_holiday_entries')
        .select('entry_date, entry_type')
        .eq('user_id', userId)
        .in('entry_type', ['sick_leave', 'justified_absence'])
        .gte('entry_date', localNow.dateStr)
        .lte('entry_date', nextLocalDateStr);
      if (!absenceError && absenceRows) {
        absenceEntries = absenceRows;
      }
    } catch {
      // Tolerar entornos pre-032 o sin tabla leave_and_holiday_entries
    }

    // 2. Turnos de trabajo próximos en dos fases: 1h antes (46-75m) y 30m salida (15-45m)
    for (const ev of upcomingShifts) {
      const window = classifyShiftReminderWindow(ev.start_time, nowMs);
      if (!window) continue;

      const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
      if (isUserOnAbsenceDate(absenceEntries, evLocal.dateStr)) continue;
      if (window === '1h' && shift1hEnabled) {
        await tryReserveAndSendNotification({
          notificationType: 'shift_upcoming_1h',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime: evLocal.timeStr,
          payload: buildShiftReminderPayload({
            window: '1h',
            title: ev.title,
            startTimeStr: evLocal.timeStr,
            discrete,
          }),
        });
      } else if (window === '30m' && shift30mEnabled) {
        await tryReserveAndSendNotification({
          notificationType: 'shift_upcoming',
          referenceId: ev.id,
          targetDate: evLocal.dateStr,
          targetTime: evLocal.timeStr,
          payload: buildShiftReminderPayload({
            window: '30m',
            title: ev.title,
            startTimeStr: evLocal.timeStr,
            discrete,
          }),
        });
      }
    }

    // 3. Temas personales próximos: 24h antes (1410-1455 min) y 30m antes (15-45 min)
    for (const ev of upcomingPersonalRes.data ?? []) {
      const window = classifyPersonalReminderWindow(ev.start_time, nowMs);
      if (!window) continue;

      const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
      const targetTime = formatPersonalNotificationTargetTime(evLocal.timeStr, window);

      await tryReserveAndSendNotification({
        notificationType: 'personal_event',
        referenceId: ev.id,
        targetDate: evLocal.dateStr,
        targetTime,
        payload: buildPersonalEventReminderPayload({
          window,
          title: ev.title,
          startTimeStr: evLocal.timeStr,
          discrete,
        }),
      });
    }

    // 3b. Resumen matutino de apuntes personales (citas y recordatorios, Zero-PII)
    if (shouldCheckPersonalNotes) {
      if (personalNotesRes.error) {
        if (!isMissingSchemaError(personalNotesRes.error)) {
          console.error('[cron/reminders] error al consultar personal_notes');
        }
      } else {
        let appointments = 0;
        let reminders = 0;
        for (const note of personalNotesRes.data ?? []) {
          if (note.category === 'appointment') appointments += 1;
          else if (note.category === 'reminder') reminders += 1;
        }
        const notesPayload = buildPersonalNoteReminderPayload({
          appointments,
          reminders,
          discrete,
        });
        if (notesPayload) {
          await tryReserveAndSendNotification({
            notificationType: 'personal_note',
            referenceId: userId,
            targetDate: localNow.dateStr,
            targetTime: PERSONAL_NOTE_REMINDER_TIME,
            payload: notesPayload,
          });
        }
      }
    }

    // 4. Recordatorio de horas extras (propios y asignados por empresa)
    for (const ev of finishedEvents) {
      const evLocal = getLocalDateParts(new Date(ev.end_time), timezone);
      if (isUserOnAbsenceDate(absenceEntries, evLocal.dateStr)) continue;
      await tryReserveAndSendNotification({
        notificationType: 'overtime_check',
        referenceId: ev.id,
        targetDate: evLocal.dateStr,
        targetTime: evLocal.timeStr,
        payload: buildOvertimeCheckReminderPayload({
          title: ev.title,
          discrete,
        }),
      });
    }

    // 5. Aviso de cierre mensual de nómina (día de corte a las 10:00 local)
    const cutoffDay = settings?.payroll_cutoff_day ?? 1;
    if (
      settings?.overtime_reminder_enabled !== false &&
      isPayrollCutoffDay(localNow.dateStr, cutoffDay) &&
      isTimeInWindow(
        PAYROLL_CUTOFF_REMINDER_TIME,
        localNow.timeStr,
        PAYROLL_CUTOFF_WINDOW_MINUTES,
      )
    ) {
      const { data: pendingEntries, error: pendingError } = await supabase
        .from('overtime_entries')
        .select('id, entry_date, status, voided_at, payroll_verified')
        .eq('user_id', userId)
        .is('voided_at', null);

      if (!pendingError && pendingEntries) {
        const activePeriodKey = resolvePayrollPeriodKey(localNow.dateStr, cutoffDay);
        const pendingVerificationCount = pendingEntries.filter(
          (entry) =>
            entry.status !== 'rejected' &&
            entry.payroll_verified !== true &&
            resolvePayrollPeriodKey(entry.entry_date, cutoffDay) === activePeriodKey,
        ).length;

        const cutoffPayload = buildPayrollCutoffReminderPayload({
          cutoffDay,
          pendingVerificationCount,
          discrete,
        });

        if (cutoffPayload) {
          await tryReserveAndSendNotification({
            notificationType: 'payroll_cutoff',
            referenceId: userId,
            targetDate: localNow.dateStr,
            targetTime: PAYROLL_CUTOFF_REMINDER_TIME,
            payload: cutoffPayload,
          });
        }
      }
    }

    const openClockEntry =
      !openClockRes.error && Array.isArray(openClockRes.data) && openClockRes.data.length > 0
        ? (openClockRes.data[0] as {
            id: string;
            clock_in: string;
            clock_out: string | null;
            planned_end?: string | null;
          })
        : null;

    if (openClockEntry && isOpenClockEntryOverdue(openClockEntry, now.getTime())) {
      const clockInTimeStr = getLocalDateParts(new Date(openClockEntry.clock_in), timezone).timeStr;
      await tryReserveAndSendNotification({
        notificationType: 'overtime_check',
        referenceId: openClockEntry.id,
        targetDate: localNow.dateStr,
        targetTime: '#open_clock',
        payload: buildOpenClockReminderPayload({ clockInTimeStr, discrete }),
      });
    }

    return { sent: userSent, cleaned: userCleaned };
  }

  let sent = 0;
  let cleaned = 0;

  for (let i = 0; i < userIds.length; i += USER_BATCH_SIZE) {
    const batch = userIds.slice(i, i + USER_BATCH_SIZE);
    const results = await Promise.all(batch.map(processUserReminders));
    for (const res of results) {
      sent += res.sent;
      cleaned += res.cleaned;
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
