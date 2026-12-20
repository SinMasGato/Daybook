'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

/**
 * Muestra un aviso discreto cuando existe un Service Worker nuevo en espera
 * para evitar pantallas rotas en iOS PWA tras un despliegue.
 */
export function SwUpdateBanner() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let cancelled = false;
    let refreshing = false;

    const handleControllerChange = () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    async function watchSwUpdates() {
      try {
        const registration = await navigator.serviceWorker.getRegistration('/sw.js');
        if (!registration || cancelled) return;

        if (registration.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller &&
              !cancelled
            ) {
              setWaitingWorker(installing);
              setDismissed(false);
            }
          });
        });
      } catch {
        // Silencioso si el navegador bloquea el registro del Service Worker.
      }
    }

    void watchSwUpdates();

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  if (!waitingWorker || dismissed) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0052CC]/25 bg-[#E9F2FF] px-4 py-2.5 text-xs text-[#172B4D] shadow-xs"
    >
      <span className="font-medium">Hay una nueva versión de Daybook disponible.</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => waitingWorker.postMessage({ type: 'SKIP_WAITING' })}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0052CC] px-3 text-xs font-semibold text-white transition hover:bg-[#0747A6]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Actualizar
        </button>
        <button
          type="button"
          aria-label="Cerrar aviso de actualización"
          onClick={() => setDismissed(true)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#42526E] hover:bg-blue-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
