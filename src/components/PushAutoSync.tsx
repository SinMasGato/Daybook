'use client';

import { useEffect } from 'react';
import { urlBase64ToUint8Array, vapidKeysMatch } from '@/lib/push/vapid';

/**
 * Auto-reparación silenciosa de la suscripción Web Push cuando el usuario ya otorgó permiso.
 * Detecta también si se rotó la clave pública VAPID y re-suscribe el dispositivo automáticamente.
 */
export function PushAutoSync() {
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return;
    }

    if (Notification.permission !== 'granted') {
      return;
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) {
      return;
    }

    let cancelled = false;

    async function syncSubscription() {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        if (cancelled) return;

        let sub = await registration.pushManager.getSubscription();
        if (sub && !vapidKeysMatch(sub.options?.applicationServerKey, vapidPublicKey!)) {
          await sub.unsubscribe().catch(() => false);
          sub = null;
        }

        if (!sub) {
          sub = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey!),
          });
        }
        if (cancelled || !sub) return;

        await fetch('/api/push/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sub.toJSON()),
        });
      } catch {
        // Silencioso: no interrumpir la sesión si la red o el navegador fallan.
      }
    }

    void syncSubscription();

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
