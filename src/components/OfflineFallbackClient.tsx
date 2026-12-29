'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { RefreshCw, WifiOff } from 'lucide-react';
import { listPendingOfflineMutations } from '@/lib/offlineMutationQueue';
import { parseValidTodaySnapshot, type CachedSnapshot } from '@/lib/offlineSnapshot';

interface OfflineSummaryState {
  snapshot: CachedSnapshot | null;
  pendingCount: number;
  loaded: boolean;
}

/**
 * Vista cliente de respaldo sin conexión. Lee únicamente el último usuario local
 * y su snapshot del día si coincide con la fecha local actual.
 */
export function OfflineFallbackClient() {
  const [state, setState] = useState<OfflineSummaryState>({
    snapshot: null,
    pendingCount: 0,
    loaded: false,
  });

  useEffect(() => {
    let active = true;

    async function loadOfflineState() {
      let lastUserId: string | null = null;
      try {
        lastUserId = window.localStorage.getItem('daybook_last_user_id');
      } catch {
        lastUserId = null;
      }

      if (!lastUserId) {
        if (active) setState({ snapshot: null, pendingCount: 0, loaded: true });
        return;
      }

      const todayStr = new Date().toLocaleDateString('en-CA');
      let snapshot: CachedSnapshot | null = null;
      try {
        const raw = window.localStorage.getItem(`daybook_today_snapshot_${lastUserId}`);
        snapshot = parseValidTodaySnapshot(raw, todayStr);
      } catch {
        snapshot = null;
      }

      let pendingCount = 0;
      try {
        const pending = await listPendingOfflineMutations(lastUserId);
        pendingCount = pending.length;
      } catch {
        pendingCount = 0;
      }

      if (active) {
        setState({ snapshot, pendingCount, loaded: true });
      }
    }

    void loadOfflineState();
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4 py-10 text-ink">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-border-subtle bg-surface-card p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
            <WifiOff className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-ink">Sin conexión</h1>
            <p className="text-xs text-ink-muted">
              No hay acceso a internet en este momento.
            </p>
          </div>
        </div>

        {state.loaded && state.snapshot ? (
          <div className="space-y-2 rounded-xl border border-border-subtle bg-surface-muted p-4 text-xs">
            <p className="font-semibold text-ink">Resumen guardado de hoy ({state.snapshot.dateStr})</p>
            {state.snapshot.nextShiftLabel ? (
              <p className="text-ink-muted">Próximo turno: {state.snapshot.nextShiftLabel}</p>
            ) : null}
            {state.snapshot.nextMedLabel ? (
              <p className="text-ink-muted">Próxima toma: {state.snapshot.nextMedLabel}</p>
            ) : null}
            <p className="text-ink-subtle tabular-nums">
              Eventos hoy: {state.snapshot.eventsCount}
            </p>
          </div>
        ) : (
          <p className="rounded-xl border border-border-subtle bg-surface-muted p-4 text-xs text-ink-muted">
            Cuando recuperes la conexión podrás volver a consultar tu cuadrante y fichar con normalidad.
          </p>
        )}

        {state.loaded && state.pendingCount > 0 ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200">
            Tienes {state.pendingCount} {state.pendingCount === 1 ? 'acción pendiente' : 'acciones pendientes'} por sincronizar.
          </p>
        ) : null}

        <Link
          href="/"
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] dark:bg-brand-primary dark:text-slate-950"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Reintentar conexión
        </Link>
      </div>
    </main>
  );
}
