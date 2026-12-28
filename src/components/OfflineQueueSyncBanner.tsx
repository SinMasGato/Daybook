'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  flushOfflineMedMutations,
  listPendingOfflineMedMutations,
  OFFLINE_QUEUE_UPDATED_EVENT,
} from '@/lib/offlineMutationQueue';

interface OfflineQueueSyncBannerProps {
  userId?: string;
}

export function OfflineQueueSyncBanner({ userId }: OfflineQueueSyncBannerProps) {
  const router = useRouter();
  const [resolvedUserId, setResolvedUserId] = useState<string>(userId ?? '');
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncAuthError, setSyncAuthError] = useState<string | null>(null);

  const effectiveUserId = userId ?? resolvedUserId;

  const runSync = useCallback(
    async (targetUserId: string) => {
      if (!targetUserId) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const pending = await listPendingOfflineMedMutations(targetUserId);
        setPendingCount(pending.length);
        return;
      }

      setSyncing(true);
      try {
        const supabase = createClient();
        const result = await flushOfflineMedMutations({
          supabase,
          currentUserId: targetUserId,
        });
        setPendingCount(result.remainingCount);
        setSyncAuthError(result.authError ? result.errorMessage : null);
        if (result.syncedCount > 0 && result.remainingCount === 0) {
          router.refresh();
        }
      } finally {
        setSyncing(false);
      }
    },
    [router],
  );

  useEffect(() => {
    let active = true;

    async function init() {
      let uid = userId ?? '';
      if (!uid) {
        const supabase = createClient();
        const { data } = await supabase.auth.getUser();
        uid = data.user?.id ?? '';
        if (active && uid) {
          setResolvedUserId(uid);
        }
      }
      if (!active || !uid) return;

      const pending = await listPendingOfflineMedMutations(uid);
      if (!active) return;
      setPendingCount(pending.length);

      if (pending.length > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        await runSync(uid);
      }
    }

    void init();

    return () => {
      active = false;
    };
  }, [userId, runSync]);

  useEffect(() => {
    if (!effectiveUserId) return;
    let active = true;

    async function refreshCount() {
      const pending = await listPendingOfflineMedMutations(effectiveUserId);
      if (active) {
        setPendingCount(pending.length);
      }
    }

    function handleOnline() {
      if (active) {
        void runSync(effectiveUserId);
      }
    }

    function handleVisibility() {
      if (active && document.visibilityState === 'visible') {
        void runSync(effectiveUserId);
      }
    }

    function handleQueueUpdated() {
      void refreshCount();
    }

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handleQueueUpdated);

    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener(OFFLINE_QUEUE_UPDATED_EVENT, handleQueueUpdated);
    };
  }, [effectiveUserId, runSync]);

  if (pendingCount === 0 && !syncAuthError) {
    return null;
  }

  return (
    <div
      role="status"
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
        syncAuthError
          ? 'border-rose-200 bg-rose-50 text-rose-900'
          : 'border-amber-200 bg-amber-50 text-amber-950'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {syncAuthError ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
        ) : (
          <CloudOff className="h-4 w-4 shrink-0 text-amber-700" />
        )}
        <div className="min-w-0">
          {syncAuthError ? (
            <p className="font-semibold">
              {syncAuthError} ({pendingCount} pendiente{pendingCount === 1 ? '' : 's'})
            </p>
          ) : (
            <p className="font-semibold">
              {pendingCount} toma{pendingCount === 1 ? '' : 's'} pendiente
              {pendingCount === 1 ? '' : 's'} de sincronizar
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        disabled={syncing || !effectiveUserId}
        onClick={() => void runSync(effectiveUserId)}
        className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-950 shadow-xs transition hover:bg-amber-100 disabled:opacity-60"
      >
        {syncing ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="h-3.5 w-3.5" />
        )}
        Sincronizar ahora
      </button>
    </div>
  );
}
