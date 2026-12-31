'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import {
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  type ThemePreference,
  applyThemeToDocument,
  readStoredThemePreference,
  writeStoredThemePreference,
} from '@/lib/theme';

const NEXT_THEME: Record<ThemePreference, ThemePreference> = {
  system: 'light',
  light: 'dark',
  dark: 'night',
  night: 'system',
};

const THEME_LABELS: Record<ThemePreference, string> = {
  system: 'Sistema',
  light: 'Claro',
  dark: 'Oscuro',
  night: 'Nocturno',
};

/**
 * Mantiene sincronizada la clase `.dark` en `<html>` ante cambios del sistema operativo,
 * de otras pestañas (`storage`) o del propio selector de la aplicación.
 */
export function ThemeSync() {
  useEffect(() => {
    const sync = () => {
      applyThemeToDocument(readStoredThemePreference());
    };

    sync();

    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === THEME_STORAGE_KEY) {
        sync();
      }
    };

    media?.addEventListener('change', sync);
    window.addEventListener('storage', handleStorage);
    window.addEventListener(THEME_CHANGE_EVENT, sync);
    const nightInterval =
      readStoredThemePreference() === 'night' ? window.setInterval(sync, 60_000) : null;

    return () => {
      media?.removeEventListener('change', sync);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(THEME_CHANGE_EVENT, sync);
      if (nightInterval !== null) {
        window.clearInterval(nightInterval);
      }
    };
  }, []);

  return null;
}

/**
 * Botón compacto para alternar rápidamente el tema (Sistema -> Claro -> Oscuro).
 */
export function ThemeQuickToggle() {
  const [preference, setPreference] = useState<ThemePreference>('system');

  useEffect(() => {
    const refresh = () => {
      setPreference(readStoredThemePreference());
    };
    refresh();
    window.addEventListener(THEME_CHANGE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const handleCycle = () => {
    const next = NEXT_THEME[preference];
    setPreference(next);
    writeStoredThemePreference(next);
  };

  const Icon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor;
  const label = THEME_LABELS[preference];

  return (
    <button
      type="button"
      onClick={handleCycle}
      title={`Cambiar tema (actual: ${label})`}
      aria-label={`Cambiar tema (actual: ${label})`}
      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border-subtle bg-surface-card text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}
