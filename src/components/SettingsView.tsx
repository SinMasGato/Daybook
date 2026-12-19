'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, BellOff, Check, Loader2, Smartphone } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

interface SettingsViewProps {
  initialTimezone: string;
  initialOvertimeEnabled: boolean;
  initialOvertimeDelay: number;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function SettingsView({
  initialTimezone,
  initialOvertimeEnabled,
  initialOvertimeDelay,
}: SettingsViewProps) {
  const router = useRouter();
  const [timezone, setTimezone] = useState(initialTimezone);
  const [overtimeEnabled, setOvertimeEnabled] = useState(initialOvertimeEnabled);
  const [overtimeDelay, setOvertimeDelay] = useState(initialOvertimeDelay);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [isStandalone, setIsStandalone] = useState(true);
  const [pushSupported, setPushSupported] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const supported =
      'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setPushSupported(supported);

    if (supported) {
      navigator.serviceWorker.getRegistration('/sw.js').then((reg) => {
        reg?.pushManager.getSubscription().then((sub) => {
          setPushActive(Boolean(sub));
        });
      });
    }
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

      const { error: upsertError } = await supabase.from('user_settings').upsert({
        user_id: user.id,
        timezone: timezone.trim() || 'Europe/Madrid',
        overtime_reminder_enabled: overtimeEnabled,
        overtime_reminder_delay_minutes: Math.max(0, Math.min(240, Number(overtimeDelay) || 0)),
      });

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
      if (permission !== 'granted') {
        setError('Permiso de notificaciones denegado.');
        return;
      }

      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-stone-800">Ajustes</h1>
        <p className="text-sm text-stone-500">
          Configura tu zona horaria y los avisos de horas extras y medicación.
        </p>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <form
        onSubmit={handleSaveSettings}
        className="space-y-4 rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-sm"
      >
        <h2 className="text-base font-semibold text-stone-800">Preferencias</h2>

        <div>
          <label htmlFor="timezone" className="mb-1 block text-sm font-medium text-stone-700">
            Zona horaria
          </label>
          <input
            id="timezone"
            type="text"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            placeholder="Europe/Madrid"
            className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-800"
          />
        </div>

        <label className="flex items-center justify-between gap-3 rounded-xl border border-stone-200/80 p-3">
          <div>
            <span className="block text-sm font-medium text-stone-800">
              Recordatorio de horas extras
            </span>
            <span className="block text-xs text-stone-500">
              Avisa al terminar tu turno de trabajo.
            </span>
          </div>
          <input
            type="checkbox"
            checked={overtimeEnabled}
            onChange={(e) => setOvertimeEnabled(e.target.checked)}
            className="h-5 w-5 rounded border-stone-300 text-stone-800"
          />
        </label>

        <div>
          <label htmlFor="overtime-delay" className="mb-1 block text-sm font-medium text-stone-700">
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
            className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-800 disabled:bg-stone-100 disabled:text-stone-400"
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            Guardar ajustes
          </button>
          {saveMessage ? <span className="text-sm text-emerald-700">{saveMessage}</span> : null}
        </div>
      </form>

      <section className="space-y-4 rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-stone-700" />
          <h2 className="text-base font-semibold text-stone-800">Avisos Push en iPhone</h2>
        </div>

        {!isStandalone ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            Para recibir notificaciones en iOS: pulsa <strong>Compartir</strong> en Safari y elige{' '}
            <strong>Añadir a pantalla de inicio</strong>.
          </div>
        ) : null}

        {!pushSupported ? (
          <p className="text-sm text-stone-500">
            Este navegador no admite notificaciones Push web.
          </p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-stone-500">
              Estado:{' '}
              <strong className={pushActive ? 'text-emerald-700' : 'text-stone-700'}>
                {pushActive ? 'Activados en este dispositivo' : 'Desactivados'}
              </strong>
            </p>

            <div className="flex flex-wrap gap-2">
              {!pushActive ? (
                <button
                  type="button"
                  onClick={handleEnablePush}
                  disabled={pushBusy}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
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
                  className="inline-flex items-center gap-2 rounded-xl border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700 hover:bg-[#FAF8F5] disabled:opacity-50"
                >
                  {pushBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <BellOff className="h-4 w-4" />
                  )}
                  Desactivar avisos
                </button>
              )}
            </div>

            {pushMessage ? <p className="text-sm text-emerald-700">{pushMessage}</p> : null}
          </div>
        )}
      </section>
    </div>
  );
}
