import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Lock, Pill, Settings } from 'lucide-react';
import {
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';
import {
  computeMedicationAdherenceSummary,
  computeMedicationWeekStrip,
  parseMedsFocusParam,
  parseMedsTabParam,
  resolveMedsLogDate,
} from '@/lib/services/medicationAdherenceService';
import { MedsWorkspace } from '@/components/meds/MedsWorkspace';
import { listRecentPersonalNotes } from '@/lib/services/personalNotesService';
import { isMissingSchemaError } from '@/lib/services/organizationService';

export const dynamic = 'force-dynamic';

interface MedsPageProps {
  searchParams?: Promise<{
    date?: string | string[];
    focus?: string | string[];
    tab?: string | string[];
  }>;
}

export default async function MedsPage({ searchParams }: MedsPageProps) {
  const [supabase, user, resolvedSearchParams] = await Promise.all([
    getRequestSupabase(),
    requireAuthenticatedUser(),
    searchParams ??
      Promise.resolve<{
        date?: string | string[];
        focus?: string | string[];
        tab?: string | string[];
      }>({}),
  ]);

  const settings = await getCurrentUserSettings(user.id);
  const timeZone = settings?.timezone ?? 'Europe/Madrid';
  const showMedications = settings?.show_medications ?? true;

  if (!showMedications) {
    return (
      <section className="mx-auto max-w-2xl space-y-4">
        <div className="rounded-xl border border-border-subtle bg-surface-card p-6 shadow-xs">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-muted text-ink-subtle">
              <Pill className="h-5 w-5" />
            </span>
            <div className="space-y-2">
              <h1 className="text-lg font-bold text-ink">Control de medicación oculto</h1>
              <p className="text-sm text-ink-muted">
                Tienes desactivado el módulo privado de medicación en tus preferencias. Puedes
                volver a mostrarlo cuando quieras desde Ajustes.
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <Link
                  href="/settings"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Ir a Ajustes
                </Link>
                <Link
                  href="/notes"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                >
                  Ir a mi Bitácora
                </Link>
                <Link
                  href="/"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Volver al panel
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const rawDate = Array.isArray(resolvedSearchParams.date)
    ? resolvedSearchParams.date[0]
    : resolvedSearchParams.date;
  const focusMode = parseMedsFocusParam(resolvedSearchParams.focus);
  const initialTab = parseMedsTabParam(resolvedSearchParams.tab, resolvedSearchParams.focus);
  const nowParts = getLocalDateParts(new Date(), timeZone);
  const logDateToday = nowParts.dateStr;
  const selectedDate = resolveMedsLogDate(rawDate, logDateToday, 14);
  const adherenceStartDate = addDaysToIsoDate(logDateToday, -6);
  const queryStartDate = selectedDate < adherenceStartDate ? selectedDate : adherenceStartDate;

  const [medsResInitial, { data: logs, error: logsError }, personalNotesResult] =
    await Promise.all([
      supabase
        .from('medications')
        .select(
          'id, user_id, name, dosage, schedule_times, days_of_week, is_prn, stock_remaining, low_stock_threshold, notes, active, created_at',
        )
        .eq('user_id', user.id)
        .order('active', { ascending: false })
        .order('created_at', { ascending: true }),
      supabase
        .from('medication_logs')
        .select('id, user_id, medication_id, log_date, scheduled_time, taken, taken_at, created_at')
        .eq('user_id', user.id)
        .gte('log_date', queryStartDate)
        .lte('log_date', logDateToday)
        .limit(2000),
      listRecentPersonalNotes(supabase, user.id, 30),
    ]);

  let meds = medsResInitial.data;
  let medsError = medsResInitial.error;

  if (medsError && isMissingSchemaError(medsError)) {
    const fallback020Res = await supabase
      .from('medications')
      .select('id, user_id, name, dosage, schedule_times, days_of_week, notes, active, created_at')
      .eq('user_id', user.id)
      .order('active', { ascending: false })
      .order('created_at', { ascending: true });

    if (fallback020Res.error && isMissingSchemaError(fallback020Res.error)) {
      const fallbackBaseRes = await supabase
        .from('medications')
        .select('id, user_id, name, dosage, schedule_times, notes, active, created_at')
        .eq('user_id', user.id)
        .order('active', { ascending: false })
        .order('created_at', { ascending: true });
      meds = (fallbackBaseRes.data ?? []).map((row) => ({
        ...row,
        days_of_week: null,
        is_prn: false,
        stock_remaining: null,
        low_stock_threshold: null,
      }));
      medsError = fallbackBaseRes.error;
    } else {
      meds = (fallback020Res.data ?? []).map((row) => ({
        ...row,
        is_prn: false,
        stock_remaining: null,
        low_stock_threshold: null,
      }));
      medsError = fallback020Res.error;
    }
  }

  if (medsError || logsError) {
    return (
      <section className="mx-auto max-w-2xl space-y-4">
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div className="space-y-1">
            <p className="font-semibold">No se pudo cargar tu medicación</p>
            <p className="text-xs text-red-700">
              Ha ocurrido un error al consultar tus tomas de hoy. Inténtalo de nuevo en unos
              instantes.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const selectedLogs = (logs ?? []).filter((l) => l.log_date === selectedDate);
  const adherenceSummary = computeMedicationAdherenceSummary({
    medications: meds ?? [],
    logs: logs ?? [],
    todayDateStr: logDateToday,
    timeZone,
    windowDays: 7,
  });
  const weekStrip = computeMedicationWeekStrip({
    medications: meds ?? [],
    logs: logs ?? [],
    todayDateStr: logDateToday,
  });

  return (
    <section className="mx-auto max-w-3xl space-y-5">
      <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200/80">
              <Lock className="h-3 w-3" />
              Espacio privado · Solo tú puedes verlo
            </div>
            <h2 className="text-lg font-bold tracking-tight text-ink">
              Medicación y bitácora privada
            </h2>
            <p className="text-xs text-ink-subtle">
              Lleva el control diario de tus tomas, avisos privados y apuntes personales de salud.
            </p>
          </div>
        </div>
      </div>

      <MedsWorkspace
        initialTab={initialTab}
        userId={user.id}
        timeZone={timeZone}
        logDate={selectedDate}
        todayDateStr={logDateToday}
        medications={meds ?? []}
        initialLogs={selectedLogs}
        focusNext={focusMode === 'next'}
        initialNowTimeStr={nowParts.timeStr}
        initialNotes={personalNotesResult.notes}
        notesSchemaPending={personalNotesResult.schemaPending}
        notesLoadError={personalNotesResult.error}
        adherenceSummary={adherenceSummary}
        weekStrip={weekStrip}
      />
    </section>
  );
}
