'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Globe, Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

interface TimezoneNoticeProps {
  savedTimezone: string;
}

/**
 * Avisa de forma discreta si el dispositivo está en una zona horaria IANA distinta
 * a la configurada en user_settings (por ejemplo al viajar a Canarias o el extranjero).
 */
export function TimezoneNotice({ savedTimezone }: TimezoneNoticeProps) {
  const router = useRouter();
  const [deviceTimezone, setDeviceTimezone] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkTimezone() {
      await Promise.resolve();
      if (!active || typeof window === 'undefined') return;

      const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!resolved || resolved === savedTimezone) {
        setDeviceTimezone(null);
        return;
      }

      try {
        if (window.sessionStorage.getItem(`daybook_tz_dismissed_${resolved}`) === '1') {
          setDismissed(true);
        }
      } catch {
        // Ignorar errores de sessionStorage.
      }
      setDeviceTimezone(resolved);
    }

    void checkTimezone();
    return () => {
      active = false;
    };
  }, [savedTimezone]);

  async function handleUpdateTimezone() {
    if (!deviceTimezone) return;
    setUpdating(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { error } = await supabase.from('user_settings').upsert({
        user_id: user.id,
        timezone: deviceTimezone,
      });

      if (!error) {
        setDeviceTimezone(null);
        router.refresh();
      }
    } finally {
      setUpdating(false);
    }
  }

  function handleDismiss() {
    if (deviceTimezone) {
      try {
        window.sessionStorage.setItem(`daybook_tz_dismissed_${deviceTimezone}`, '1');
      } catch {
        // Silencioso.
      }
    }
    setDismissed(true);
  }

  if (!deviceTimezone || dismissed) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-card px-4 py-2.5 text-xs text-ink shadow-xs"
    >
      <div className="flex items-center gap-2">
        <Globe className="h-4 w-4 shrink-0 text-brand-primary" />
        <span>
          Tu dispositivo está en <strong>{deviceTimezone}</strong> (ajustes:{' '}
          <strong>{savedTimezone}</strong>). ¿Actualizar zona horaria?
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={updating}
          onClick={handleUpdateTimezone}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-60"
        >
          {updating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Actualizar
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Mantener zona actual"
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-border-subtle px-2.5 text-xs font-medium text-ink-muted hover:bg-surface-muted"
        >
          <X className="h-3.5 w-3.5" />
          Mantener
        </button>
      </div>
    </div>
  );
}
