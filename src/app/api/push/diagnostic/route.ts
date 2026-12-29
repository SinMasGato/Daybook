import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isMissingColumnError } from '@/lib/cron/reminders';
import {
  fetchWorkEventsForUser,
  resolveUserWorkContext,
} from '@/lib/services/workContextService';
import {
  isValidIanaTimezone,
  pushDiagnosticRequestSchema,
  type PushDiagnosticResponse,
} from '@/lib/push/diagnostic';
import { getLocalDateParts } from '@/lib/time';

export const dynamic = 'force-dynamic';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface DiagnosticSettingsRow {
  timezone: string | null;
  roster_name?: string | null;
  overtime_reminder_enabled: boolean | null;
  shift_reminder_1h_enabled?: boolean | null;
  shift_reminder_30m_enabled?: boolean | null;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  // Límite distribuido en Supabase (fail-open si la RPC aún no existe).
  try {
    const { data: allowed, error: rateLimitError } = await supabase.rpc('check_rate_limit', {
      p_endpoint: 'push_diagnostic',
      p_max_requests: 10,
      p_window_seconds: 300,
    });
    if (!rateLimitError && allowed === false) {
      return NextResponse.json(
        {
          error:
            'Has superado el límite temporal de diagnósticos (10 cada 5 minutos). Espera un poco.',
        },
        { status: 429 },
      );
    }
  } catch {
    // Fail-open: no bloquear el diagnóstico si la RPC aún no existe.
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 });
  }

  const parsed = pushDiagnosticRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Solicitud de diagnóstico inválida.' }, { status: 400 });
  }

  try {
    const currentEndpoint = parsed.data.currentEndpoint;

    const { data: subscriptions, error: subsError } = await supabase
      .from('push_subscriptions')
      .select('endpoint')
      .eq('user_id', user.id);

    if (subsError) {
      throw subsError;
    }

    const subscriptionRows = subscriptions ?? [];
    const currentDeviceRegistered = Boolean(
      currentEndpoint && subscriptionRows.some((sub) => sub.endpoint === currentEndpoint),
    );

    let shiftReminderSchemaReady = true;
    let settingsRow: DiagnosticSettingsRow | null = null;

    const { data: fullSettings, error: fullSettingsError } = await supabase
      .from('user_settings')
      .select(
        'timezone, roster_name, overtime_reminder_enabled, shift_reminder_1h_enabled, shift_reminder_30m_enabled',
      )
      .eq('user_id', user.id)
      .maybeSingle();

    if (isMissingColumnError(fullSettingsError)) {
      shiftReminderSchemaReady = false;
      const { data: midSettings, error: midSettingsError } = await supabase
        .from('user_settings')
        .select('timezone, roster_name, overtime_reminder_enabled')
        .eq('user_id', user.id)
        .maybeSingle();

      if (isMissingColumnError(midSettingsError)) {
        const { data: baseSettings, error: baseSettingsError } = await supabase
          .from('user_settings')
          .select('timezone, overtime_reminder_enabled')
          .eq('user_id', user.id)
          .maybeSingle();

        if (baseSettingsError) {
          throw baseSettingsError;
        }
        settingsRow = (baseSettings as DiagnosticSettingsRow | null) ?? null;
      } else if (midSettingsError) {
        throw midSettingsError;
      } else {
        settingsRow = (midSettings as DiagnosticSettingsRow | null) ?? null;
      }
    } else if (fullSettingsError) {
      throw fullSettingsError;
    } else {
      settingsRow = (fullSettings as DiagnosticSettingsRow | null) ?? null;
    }

    const timezone = settingsRow?.timezone?.trim() || 'Europe/Madrid';
    const timezoneValid = isValidIanaTimezone(timezone);
    const formatZone = timezoneValid ? timezone : 'Europe/Madrid';
    const rosterName = settingsRow?.roster_name?.trim() ?? '';

    const workContext = await resolveUserWorkContext(supabase, {
      userId: user.id,
      rosterName: rosterName || null,
    });

    const now = new Date();
    const nowMs = now.getTime();
    const sevenDaysLater = new Date(nowMs + SEVEN_DAYS_MS);

    const candidateShifts = await fetchWorkEventsForUser(supabase, {
      userId: user.id,
      context: workContext,
      column: 'start_time',
      rangeStart: now.toISOString(),
      rangeEnd: sevenDaysLater.toISOString(),
      limitPerQuery: 100,
    });

    const upcomingShifts = candidateShifts
      .filter((ev) => {
        const startMs = Date.parse(ev.start_time);
        return Number.isFinite(startMs) && startMs >= nowMs && startMs <= sevenDaysLater.getTime();
      })
      .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));

    const earliestShift = upcomingShifts[0] ?? null;

    let nextShift: PushDiagnosticResponse['nextShift'] = null;
    if (earliestShift) {
      const startParts = getLocalDateParts(new Date(earliestShift.start_time), formatZone);
      const endDate = new Date(earliestShift.end_time);
      const localEndTime = Number.isNaN(endDate.getTime())
        ? '--:--'
        : getLocalDateParts(endDate, formatZone).timeStr;

      nextShift = {
        title: earliestShift.title,
        startTime: earliestShift.start_time,
        endTime: earliestShift.end_time,
        localDate: startParts.dateStr,
        localStartTime: startParts.timeStr,
        localEndTime,
      };
    }

    const vapidConfigured = Boolean(
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() &&
        process.env.VAPID_PRIVATE_KEY?.trim(),
    );

    const payload: PushDiagnosticResponse = {
      vapidConfigured,
      device: {
        currentDeviceRegistered,
        totalSubscriptions: subscriptionRows.length,
      },
      schema: {
        shiftReminderSchemaReady,
      },
      preferences: {
        timezone,
        timezoneValid,
        shift1hEnabled: settingsRow?.shift_reminder_1h_enabled ?? true,
        shift30mEnabled: settingsRow?.shift_reminder_30m_enabled ?? true,
        overtimeEnabled: settingsRow?.overtime_reminder_enabled ?? true,
      },
      roster: {
        rosterNameConfigured: Boolean(rosterName),
        hasLinkedEmployee: workContext.linkedEmployeeIds.length > 0,
        rosterEmployeeMatched: workContext.rosterEmployeeIds.size > 0,
        hasOwnWorkCalendar: workContext.ownWorkCalIds.length > 0,
        activeOrganizationCount: workContext.activeOrgIds.length,
      },
      nextShift,
    };

    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json(
      { error: 'No se pudo completar el diagnóstico.' },
      { status: 500 },
    );
  }
}
