'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Bell, BellOff, CalendarPlus, Check, CheckCircle2, ChevronRight, Copy, Download, FileText, Loader2, LogOut, RefreshCw, Send, ShieldCheck, Smartphone, Stethoscope, Trash2, Users, XCircle } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { MfaSetupCard } from '@/components/auth/MfaSetupCard';
import { exportFullBackupPdf } from '@/lib/export/pdfReport';
import {
  evaluateDiagnosticChecks,
  type DiagnosticCheckItem,
  type PushDiagnosticResponse,
} from '@/lib/push/diagnostic';
import { urlBase64ToUint8Array, vapidKeysMatch } from '@/lib/push/vapid';

interface SettingsViewProps {
  userEmail?: string;
  initialTimezone: string;
  initialOvertimeEnabled: boolean;
  initialOvertimeDelay: number;
  initialShift1hEnabled?: boolean;
  initialShift30mEnabled?: boolean;
  initialShowMedications?: boolean;
  initialRosterName?: string;
  initialIcalToken?: string | null;
  isEmployeeOnly?: boolean;
  isCoworkerGroupOnly?: boolean;
}

function generateSecureIcalToken(): string {
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function SettingsView({
  userEmail = 'Usuario',
  initialTimezone,
  initialOvertimeEnabled,
  initialOvertimeDelay,
  initialShift1hEnabled = true,
  initialShift30mEnabled = true,
  initialShowMedications = true,
  initialRosterName = '',
  initialIcalToken = null,
  isEmployeeOnly = false,
  isCoworkerGroupOnly = false,
}: SettingsViewProps) {
  const router = useRouter();
  const [timezone, setTimezone] = useState(initialTimezone);
  const [rosterName, setRosterName] = useState(initialRosterName);
  const [showMedications, setShowMedications] = useState(initialShowMedications);
  const [overtimeEnabled, setOvertimeEnabled] = useState(initialOvertimeEnabled);
  const [overtimeDelay, setOvertimeDelay] = useState(initialOvertimeDelay);
  const [shift1hEnabled, setShift1hEnabled] = useState(initialShift1hEnabled);
  const [shift30mEnabled, setShift30mEnabled] = useState(initialShift30mEnabled);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [isStandalone, setIsStandalone] = useState(true);
  const [swActive, setSwActive] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >('unsupported');
  const [pushSupported, setPushSupported] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [runningDiagnostic, setRunningDiagnostic] = useState(false);
  const [diagnosticChecks, setDiagnosticChecks] = useState<DiagnosticCheckItem[] | null>(null);
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backingUpPdf, setBackingUpPdf] = useState(false);
  const [icalToken, setIcalToken] = useState<string | null>(initialIcalToken);
  const [icalBusy, setIcalBusy] = useState(false);
  const [copiedIcal, setCopiedIcal] = useState(false);
  const [icalMessage, setIcalMessage] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function checkDeviceCapabilities() {
      await Promise.resolve();
      if (!active) return;

      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      setIsStandalone(standalone);

      const supported =
        'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      setPushSupported(supported);

      if ('Notification' in window) {
        setNotificationPermission(Notification.permission);
      }

      if (supported) {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js');
        if (!active) return;
        setSwActive(Boolean(reg));
        const sub = await reg?.pushManager.getSubscription();
        if (!active) return;
        setPushActive(Boolean(sub));
      }
    }

    void checkDeviceCapabilities();
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaveMessage(null);

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('Sesión expirada. Vuelve a iniciar sesión.');
        return;
      }

      const trimmedRosterName = rosterName.trim();
      const basePayload = {
        user_id: user.id,
        timezone: timezone.trim() || 'Europe/Madrid',
        overtime_reminder_enabled: overtimeEnabled,
        overtime_reminder_delay_minutes: Math.max(0, Math.min(240, Number(overtimeDelay) || 0)),
        show_medications: showMedications,
        roster_name: trimmedRosterName ? trimmedRosterName.slice(0, 80) : null,
      };

      const { error: upsertError } = await supabase.from('user_settings').upsert({
        ...basePayload,
        shift_reminder_1h_enabled: shift1hEnabled,
        shift_reminder_30m_enabled: shift30mEnabled,
      });

      if (upsertError?.code === '42703' || upsertError?.code === 'PGRST204') {
        const { error: fallbackError } = await supabase.from('user_settings').upsert(basePayload);
        if (fallbackError) {
          setError('No se pudieron guardar los ajustes.');
          return;
        }
        setSaveMessage(
          'Ajustes básicos guardados. Para personalizar los avisos previos de 1h y 30m, ejecuta la migración 015 en Supabase.',
        );
        router.refresh();
        return;
      }

      if (upsertError) {
        setError('No se pudieron guardar los ajustes.');
        return;
      }

      setSaveMessage('Ajustes guardados.');
      router.refresh();
    } catch {
      setError('Error al guardar los ajustes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleEnablePush() {
    setPushBusy(true);
    setError(null);
    setPushMessage(null);

    try {
      const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!vapidPublicKey) {
        setError('Falta la clave pública VAPID en la configuración del sitio.');
        return;
      }

      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
      if (permission !== 'granted') {
        setError('Permiso de notificaciones denegado.');
        return;
      }

      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      setSwActive(Boolean(registration));

      let subscription = await registration.pushManager.getSubscription();
      if (subscription && !vapidKeysMatch(subscription.options?.applicationServerKey, vapidPublicKey)) {
        // Evita InvalidStateError en Safari iOS/Android cuando ha rotado la clave VAPID.
        await subscription.unsubscribe().catch(() => false);
        subscription = null;
      }

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });

      if (!res.ok) {
        setError('No se pudo registrar este dispositivo en el servidor.');
        return;
      }

      setPushActive(true);
      setPushMessage('Avisos activados en este dispositivo.');
    } catch {
      setError('No se pudieron activar las notificaciones en este navegador.');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisablePush() {
    setPushBusy(true);
    setError(null);
    setPushMessage(null);

    try {
      const registration = await navigator.serviceWorker.getRegistration('/sw.js');
      const subscription = await registration?.pushManager.getSubscription();

      if (subscription) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }

      setPushActive(false);
      setPushMessage('Avisos desactivados en este dispositivo.');
    } catch {
      setError('No se pudieron desactivar las notificaciones.');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPush() {
    setTestingPush(true);
    setError(null);
    setPushMessage(null);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = (await res.json()) as { sent?: number; cleaned?: number; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'No se pudo enviar el aviso de prueba.');
        return;
      }
      setPushMessage(`Aviso de prueba enviado (${data.sent ?? 0} dispositivo/s).`);
    } catch {
      setError('Error de conexión al enviar el aviso de prueba.');
    } finally {
      setTestingPush(false);
    }
  }

  async function handleRunDiagnostic() {
    setRunningDiagnostic(true);
    setDiagnosticError(null);
    setError(null);

    try {
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
      setIsStandalone(standalone);

      const supported =
        'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      setPushSupported(supported);

      const permission: NotificationPermission | 'unsupported' =
        'Notification' in window ? Notification.permission : 'unsupported';
      setNotificationPermission(permission);

      let currentEndpoint: string | undefined;
      let localSwActive = false;
      let localPushActive = false;
      let vapidMatches = true;

      if (supported) {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js');
        localSwActive = Boolean(reg);
        setSwActive(localSwActive);

        const sub = await reg?.pushManager.getSubscription();
        localPushActive = Boolean(sub);
        setPushActive(localPushActive);

        if (sub) {
          currentEndpoint = sub.endpoint;
          const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';
          vapidMatches = vapidKeysMatch(sub.options?.applicationServerKey, vapidPublicKey);
        }
      }

      const res = await fetch('/api/push/diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(currentEndpoint ? { currentEndpoint } : {}),
      });

      const data = (await res.json()) as PushDiagnosticResponse & { error?: string };
      if (!res.ok) {
        setDiagnosticError(data.error ?? 'No se pudo completar el diagnóstico.');
        return;
      }

      const checks = evaluateDiagnosticChecks(
        {
          isStandalone: standalone,
          pushSupported: supported,
          swActive: localSwActive,
          notificationPermission: permission,
          pushActive: localPushActive,
          vapidKeyMatches: vapidMatches,
        },
        data,
      );
      setDiagnosticChecks(checks);
    } catch {
      setDiagnosticError('Error de conexión al ejecutar el diagnóstico.');
    } finally {
      setRunningDiagnostic(false);
    }
  }

  async function handleDownloadBackup() {
    setBackingUp(true);
    setError(null);
    setBackupMessage(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setError('Sesión expirada. Vuelve a iniciar sesión.');
        return;
      }

      const [calendars, events, overtimeEntries, medications, medicationLogs] = await Promise.all([
        supabase.from('calendars').select('*').eq('user_id', user.id),
        supabase.from('events').select('*').eq('user_id', user.id),
        supabase.from('overtime_entries').select('*').eq('user_id', user.id),
        supabase.from('medications').select('*').eq('user_id', user.id),
        supabase.from('medication_logs').select('*').eq('user_id', user.id),
      ]);

      const todayStr = new Date().toISOString().slice(0, 10);
      const payload = {
        exportedAt: new Date().toISOString(),
        calendars: calendars.data ?? [],
        events: events.data ?? [],
        overtime_entries: overtimeEntries.data ?? [],
        medications: medications.data ?? [],
        medication_logs: medicationLogs.data ?? [],
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `daybook-backup-${todayStr}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setBackupMessage(`Copia descargada: daybook-backup-${todayStr}.json`);
    } catch {
      setError('No se pudo generar la copia de seguridad.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleDownloadBackupPdf() {
    setBackingUpPdf(true);
    setError(null);
    setBackupMessage(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setError('Sesión expirada. Vuelve a iniciar sesión.');
        return;
      }

      const [calendars, events, overtimeEntries] = await Promise.all([
        supabase.from('calendars').select('id, name, category, organization_id, deleted_at'),
        supabase.from('events').select('calendar_id, title, start_time, end_time, notes').order('start_time', { ascending: false }).limit(250),
        supabase.from('overtime_entries').select('entry_date, entry_type, minutes, status, notes').order('entry_date', { ascending: false }),
      ]);

      const todayStr = new Date().toISOString().slice(0, 10);
      const fileName = `daybook-informe-${todayStr}.pdf`;
      const activeCalendars = (calendars.data ?? []).filter((c) => !c.deleted_at);

      await exportFullBackupPdf({
        userEmail: user.email ?? 'Usuario',
        timeZone: timezone.trim() || 'Europe/Madrid',
        calendars: activeCalendars,
        events: events.data ?? [],
        overtimeEntries: overtimeEntries.data ?? [],
        fileName,
      });

      setBackupMessage(`Informe PDF descargado: ${fileName}`);
    } catch {
      setError('No se pudo generar el informe en PDF.');
    } finally {
      setBackingUpPdf(false);
    }
  }

  async function handleGenerateOrRotateIcal() {
    setIcalBusy(true);
    setError(null);
    setIcalMessage(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setError('Sesión expirada. Vuelve a iniciar sesión.');
        return;
      }

      const newToken = generateSecureIcalToken();
      const { error: upsertError } = await supabase.from('user_settings').upsert({
        user_id: user.id,
        ical_token: newToken,
      });

      if (upsertError) {
        setError(
          'No se pudo activar el enlace iCal. Ejecuta la migración 008_ical_feed_and_overtime_snapshots.sql en Supabase.',
        );
        return;
      }

      setIcalToken(newToken);
      setIcalMessage('Enlace iCal generado. Cópialo para suscribirte en Apple o Google Calendar.');
      router.refresh();
    } catch {
      setError('Error al generar el enlace iCal.');
    } finally {
      setIcalBusy(false);
    }
  }

  async function handleRevokeIcal() {
    setIcalBusy(true);
    setError(null);
    setIcalMessage(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { error: upsertError } = await supabase.from('user_settings').upsert({
        user_id: user.id,
        ical_token: null,
      });

      if (!upsertError) {
        setIcalToken(null);
        setIcalMessage('Enlace iCal revocado. El calendario externo dejará de sincronizarse.');
        router.refresh();
      }
    } finally {
      setIcalBusy(false);
    }
  }

  async function handleCopyIcalUrl() {
    if (!icalToken || typeof window === 'undefined') return;
    const feedUrl = `${window.location.origin}/api/calendar/ics?token=${icalToken}`;
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopiedIcal(true);
      setTimeout(() => setCopiedIcal(false), 2500);
    } catch {
      setIcalMessage(feedUrl);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      try {
        for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith('daybook_today_snapshot_')) {
            window.localStorage.removeItem(key);
          }
        }
      } catch {
        // Silencioso si localStorage no está disponible.
      }
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <p className="text-[11px] font-bold tracking-wider text-[#1E3A8A] uppercase">
          Preferencias y Seguridad
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">Ajustes</h1>
        <p className="mt-0.5 text-sm text-[#64748B]">
          Configura tu zona horaria, verificación 2FA, avisos Push, exportación y sesión.
        </p>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      ) : null}

      {!isEmployeeOnly ? (
        <div className="rounded-2xl border border-stone-900/[0.06] bg-white shadow-sm">
          <Link
            href="/team"
            className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-[#1C1917] transition hover:bg-[#FAF8F5]"
          >
            <span className="flex items-center gap-2.5">
              <Users className="h-4 w-4 text-[#2D6A4F]" />
              {isCoworkerGroupOnly ? 'Compañeros y Grupo' : 'Panel de Encargado y Empresa'}
            </span>
            <ChevronRight className="h-4 w-4 text-stone-400" />
          </Link>
        </div>
      ) : null}

      <form onSubmit={handleSaveSettings} className="space-y-2">
        <h2 className="px-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">
          Preferencias
        </h2>

        <div className="divide-y divide-stone-100 rounded-2xl border border-stone-900/[0.06] bg-white shadow-sm">
          <div className="p-4">
            <label htmlFor="timezone" className="mb-1.5 block text-xs font-semibold text-stone-600">
              Zona horaria
            </label>
            <input
              id="timezone"
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Europe/Madrid"
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3.5 py-2 text-base text-[#1C1917] outline-none transition focus:border-[#2D6A4F] focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/15"
            />
          </div>

          <div className="p-4">
            <label htmlFor="roster-name" className="mb-1.5 block text-xs font-semibold text-stone-600">
              Nombre en el cuadrante
            </label>
            <input
              id="roster-name"
              type="text"
              maxLength={80}
              value={rosterName}
              onChange={(e) => setRosterName(e.target.value)}
              placeholder="Ej. Naye o Soto"
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3.5 py-2 text-base text-[#1C1917] outline-none transition focus:border-[#2D6A4F] focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/15"
            />
            <p className="mt-1 text-xs text-[#6B7280]">
              Como apareces en la foto del horario, p. ej. Naye o Soto. Ayuda a destacar tus turnos
              y calcular tus horas semanales.
            </p>
          </div>

          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 p-4">
            <div>
              <span className="block text-sm font-medium text-[#1C1917]">
                Mostrar control de medicación
              </span>
              <span className="block text-xs text-[#6B7280]">
                Muestra el acceso privado a tus tomas en el panel principal.
              </span>
            </div>
            <input
              type="checkbox"
              checked={showMedications}
              onChange={(e) => setShowMedications(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded border-stone-300 text-[#2D6A4F]"
            />
          </label>

          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 p-4">
            <div>
              <span className="block text-sm font-medium text-[#1C1917]">
                Aviso 1 hora antes del turno
              </span>
              <span className="block text-xs text-[#6B7280]">
                Recibe un aviso previo una hora antes de empezar.
              </span>
            </div>
            <input
              type="checkbox"
              checked={shift1hEnabled}
              onChange={(e) => setShift1hEnabled(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded border-stone-300 text-[#2D6A4F]"
            />
          </label>

          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 p-4">
            <div>
              <span className="block text-sm font-medium text-[#1C1917]">
                Aviso 30 minutos antes (salir a trabajar)
              </span>
              <span className="block text-xs text-[#6B7280]">
                Recibe el aviso de salida media hora antes del turno.
              </span>
            </div>
            <input
              type="checkbox"
              checked={shift30mEnabled}
              onChange={(e) => setShift30mEnabled(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded border-stone-300 text-[#2D6A4F]"
            />
          </label>

          <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 p-4">
            <div>
              <span className="block text-sm font-medium text-[#1C1917]">
                Recordatorio de horas extras
              </span>
              <span className="block text-xs text-[#6B7280]">
                Avisa al terminar tu turno de trabajo.
              </span>
            </div>
            <input
              type="checkbox"
              checked={overtimeEnabled}
              onChange={(e) => setOvertimeEnabled(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded border-stone-300 text-[#2D6A4F]"
            />
          </label>

          <div className="p-4">
            <label htmlFor="overtime-delay" className="mb-1.5 block text-xs font-semibold text-stone-600">
              Retraso tras finalizar el turno (minutos)
            </label>
            <input
              id="overtime-delay"
              type="number"
              min={0}
              max={240}
              value={overtimeDelay}
              onChange={(e) => setOvertimeDelay(Number(e.target.value))}
              disabled={!overtimeEnabled}
              className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3.5 py-2 text-base tabular-nums text-[#1C1917] outline-none transition focus:border-[#2D6A4F] focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/15 disabled:bg-stone-100 disabled:text-stone-400"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 p-4">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Guardar ajustes
            </button>
            {saveMessage ? <span className="text-sm font-medium text-emerald-700">{saveMessage}</span> : null}
          </div>
        </div>
      </form>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">
          <Smartphone className="h-3.5 w-3.5" />
          Avisos Push en iPhone
        </h2>

        <div className="divide-y divide-stone-100 rounded-2xl border border-stone-900/[0.06] bg-white shadow-sm">
          <div className="grid grid-cols-1 gap-2 bg-[#FAF8F5]/70 p-4 text-xs sm:grid-cols-3">
            <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
              <span className="text-stone-500">Modo App (standalone)</span>
              <span
                className={`font-semibold ${isStandalone ? 'text-emerald-700' : 'text-amber-700'}`}
              >
                {isStandalone ? 'Sí' : 'Abrir desde Safari'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
              <span className="text-stone-500">Service Worker</span>
              <span className={`font-semibold ${swActive ? 'text-emerald-700' : 'text-stone-600'}`}>
                {swActive ? 'Activo' : 'Inactivo'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-start">
              <span className="text-stone-500">Permiso iOS</span>
              <span
                className={`font-semibold ${
                  notificationPermission === 'granted'
                    ? 'text-emerald-700'
                    : notificationPermission === 'denied'
                      ? 'text-red-700'
                      : 'text-amber-700'
                }`}
              >
                {notificationPermission === 'granted'
                  ? 'Concedido'
                  : notificationPermission === 'denied'
                    ? 'Bloqueado'
                    : 'Pendiente'}
              </span>
            </div>
          </div>

          {!isStandalone ? (
            <div className="bg-amber-50/70 p-4 text-sm text-amber-900">
              Para recibir notificaciones en iOS: pulsa <strong>Compartir</strong> en Safari y elige{' '}
              <strong>Añadir a pantalla de inicio</strong>.
            </div>
          ) : null}

          {!pushSupported ? (
            <p className="p-4 text-sm text-[#6B7280]">
              Este navegador no admite notificaciones Push web.
            </p>
          ) : (
            <div className="flex items-center justify-between p-4 text-sm">
              <span className="font-medium text-[#1C1917]">Estado en este dispositivo</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  pushActive
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-stone-100 text-stone-600'
                }`}
              >
                {pushActive ? 'Activados' : 'Desactivados'}
              </span>
            </div>
          )}

          <div className="flex flex-wrap gap-2 p-4">
            {pushSupported ? (
              <>
                {!pushActive ? (
                  <button
                    type="button"
                    onClick={handleEnablePush}
                    disabled={pushBusy}
                    className="inline-flex min-h-11 select-none items-center gap-2 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50"
                  >
                    {pushBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Bell className="h-4 w-4" />
                    )}
                    Activar avisos en este iPhone
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleDisablePush}
                    disabled={pushBusy}
                    className="inline-flex min-h-11 select-none items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-[#1C1917] transition-all duration-150 hover:bg-[#FAF8F5] active:scale-[0.98] disabled:opacity-50"
                  >
                    {pushBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <BellOff className="h-4 w-4" />
                    )}
                    Desactivar avisos
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleTestPush}
                  disabled={testingPush || pushBusy || !pushActive}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-[#2D6A4F] transition-all duration-150 hover:bg-emerald-100 active:scale-[0.98] disabled:opacity-50"
                >
                  {testingPush ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Enviar aviso de prueba
                </button>
              </>
            ) : null}

            <button
              type="button"
              onClick={handleRunDiagnostic}
              disabled={runningDiagnostic || pushBusy}
              className="inline-flex min-h-11 select-none items-center gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-2 text-sm font-semibold text-[#0F172A] transition-all duration-150 hover:bg-[#F1F5F9] active:scale-[0.98] disabled:opacity-50"
            >
              {runningDiagnostic ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
              ) : (
                <Stethoscope className="h-4 w-4 text-[#1E3A8A]" />
              )}
              Comprobar avisos y cuadrante
            </button>
          </div>

          {pushMessage ? (
            <p className="px-4 py-3 text-sm font-medium text-emerald-700">{pushMessage}</p>
          ) : null}

          {diagnosticError ? (
            <p className="bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {diagnosticError}
            </p>
          ) : null}

          {diagnosticChecks ? (
            <div className="space-y-2.5 bg-[#FAF8F5]/60 p-4">
              <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                Resultado del diagnóstico
              </p>
              <ul className="space-y-2">
                {diagnosticChecks.map((check) => {
                  const badgeClass =
                    check.status === 'ok'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : check.status === 'warning'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-red-50 text-red-700 border-red-200';
                  return (
                    <li
                      key={check.id}
                      className="rounded-xl border border-stone-200/80 bg-white p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                          {check.status === 'ok' ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          ) : check.status === 'warning' ? (
                            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                          ) : (
                            <XCircle className="h-4 w-4 shrink-0 text-red-600" />
                          )}
                          {check.label}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}
                        >
                          {check.statusLabel}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
                        {check.detail}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">
          <ShieldCheck className="h-3.5 w-3.5" />
          Seguridad de cuenta (2FA)
        </h2>
        <div className="overflow-hidden rounded-2xl border border-stone-900/[0.06] bg-white shadow-sm">
          <MfaSetupCard />
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[#5E6C84] uppercase">
          <CalendarPlus className="h-3.5 w-3.5" />
          Suscripción a Calendario (.ics)
        </h2>
        <div className="divide-y divide-[#EBECF0] rounded-xl border border-[#DFE1E6] bg-white shadow-xs">
          <p className="p-4 text-sm text-[#5E6C84]">
            Sincroniza tus turnos de Daybook en modo solo lectura dentro de Apple Calendar (iPhone) o Google Calendar sin OAuth.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 p-4">
            {!icalToken ? (
              <button
                type="button"
                disabled={icalBusy}
                onClick={handleGenerateOrRotateIcal}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                {icalBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4 text-[#1E3A8A]" />}
                Activar enlace privado .ics
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleCopyIcalUrl}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                >
                  {copiedIcal ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4 text-[#1E3A8A]" />}
                  {copiedIcal ? 'Enlace copiado' : 'Copiar URL .ics'}
                </button>
                <button
                  type="button"
                  disabled={icalBusy}
                  onClick={handleGenerateOrRotateIcal}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50"
                >
                  <RefreshCw className="h-4 w-4 text-[#64748B]" />
                  Rotar enlace
                </button>
                <button
                  type="button"
                  disabled={icalBusy}
                  onClick={handleRevokeIcal}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Revocar
                </button>
              </>
            )}
          </div>
          {icalMessage ? (
            <p className="px-4 py-3 text-sm font-medium text-[#006644]">{icalMessage}</p>
          ) : null}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[#5E6C84] uppercase">
          <Download className="h-3.5 w-3.5" />
          Copia de seguridad y exportación
        </h2>
        <div className="divide-y divide-[#EBECF0] rounded-xl border border-[#DFE1E6] bg-white shadow-xs">
          <p className="p-4 text-sm text-[#5E6C84]">
            Descarga tus calendarios, turnos y horas extras en JSON técnico o en informe PDF listo para compartir.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 p-4">
            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={backingUp || backingUpPdf}
              className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98] disabled:opacity-50"
            >
              {backingUp ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4 text-[#64748B]" />
              )}
              Descargar JSON
            </button>
            <button
              type="button"
              onClick={handleDownloadBackupPdf}
              disabled={backingUp || backingUpPdf}
              className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98] disabled:opacity-50"
            >
              {backingUpPdf ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
              ) : (
                <FileText className="h-4 w-4 text-[#1E3A8A]" />
              )}
              Descargar informe (PDF)
            </button>
            {backupMessage ? <span className="text-sm font-medium text-emerald-700">{backupMessage}</span> : null}
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="px-2 text-xs font-semibold tracking-wider text-[#64748B] uppercase">
          Cuenta y sesión
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#0F172A]">Sesión iniciada</p>
            <p className="truncate text-xs text-[#64748B]">{userEmail}</p>
          </div>
          <button
            type="button"
            disabled={signingOut}
            onClick={handleSignOut}
            className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 active:scale-[0.98] disabled:opacity-50"
          >
            {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            Cerrar sesión
          </button>
        </div>
      </section>

      <div className="flex items-center justify-center gap-3 pt-1 text-xs text-[#6B7280]">
        <Link href="/privacy" className="underline-offset-2 hover:text-[#2D6A4F] hover:underline">
          Privacidad
        </Link>
        <span>·</span>
        <Link href="/terms" className="underline-offset-2 hover:text-[#2D6A4F] hover:underline">
          Condiciones
        </Link>
      </div>
    </div>
  );
}
