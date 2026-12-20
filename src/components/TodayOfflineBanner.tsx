'use client';

import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { formatMinutesToHoursMinutes } from '@/lib/time';

interface TodayOfflineBannerProps {
  userId: string;
  dateStr: string;
  eventsCount: number;
  plannedMinutesToday: number;
  netMinutes: number;
}

interface CachedSnapshot {
  dateStr: string;
  eventsCount: number;
  plannedMinutesToday: number;
  netMinutes: number;
  savedAt: string;
}

/**
 * Nivel 1 Offline: guarda en localStorage un resumen de lectura del día actual
 * para mostrar un indicador claro si se pierde cobertura en cocina o sótano.
 */
export function TodayOfflineBanner({
  userId,
  dateStr,
  eventsCount,
  plannedMinutesToday,
  netMinutes,
}: TodayOfflineBannerProps) {
  const [isOffline, setIsOffline] = useState(false);
  const [snapshot, setSnapshot] = useState<CachedSnapshot | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const storageKey = `daybook_today_snapshot_${userId}`;
    let active = true;

    async function syncOfflineState() {
      await Promise.resolve();
      if (!active) return;

      const offlineNow = !navigator.onLine;
      setIsOffline(offlineNow);

      if (!offlineNow) {
        const nextSnapshot: CachedSnapshot = {
          dateStr,
          eventsCount,
          plannedMinutesToday,
          netMinutes,
          savedAt: new Date().toLocaleTimeString('es-ES', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        };
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(nextSnapshot));
          setSnapshot(nextSnapshot);
        } catch {
          // Ignorar errores de cuota de almacenamiento privado.
        }
      } else {
        try {
          const raw = window.localStorage.getItem(storageKey);
          if (raw) {
            setSnapshot(JSON.parse(raw) as CachedSnapshot);
          }
        } catch {
          // Ignorar JSON corrupto.
        }
      }
    }

    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      void syncOfflineState();
    };

    void syncOfflineState();
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    return () => {
      active = false;
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [userId, dateStr, eventsCount, plannedMinutesToday, netMinutes]);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-[#FFFAE6] px-4 py-2.5 text-xs text-[#974F0C] shadow-xs"
    >
      <div className="flex items-center gap-2 font-medium">
        <WifiOff className="h-4 w-4 shrink-0" />
        <span>
          Sin conexión · Mostrando últimos datos guardados
          {snapshot ? ` (${snapshot.savedAt})` : ''}
        </span>
      </div>
      {snapshot ? (
        <span className="font-semibold tabular-nums">
          {snapshot.eventsCount} turnos · {formatMinutesToHoursMinutes(snapshot.plannedMinutesToday)}
        </span>
      ) : null}
    </div>
  );
}
