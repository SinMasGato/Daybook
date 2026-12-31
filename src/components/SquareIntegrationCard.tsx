'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Link2,
  Loader2,
  RefreshCw,
  Unlink,
} from 'lucide-react';
import type { OrganizationRole } from '@/types/database';
import { formatShortDateEs, formatTimeInZone, getLocalDateParts } from '@/lib/time';

interface SquareStatusResponse {
  configured: boolean;
  connected: boolean;
  merchantId: string | null;
  locationIds: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  tokenExpiresAt: string | null;
}

interface SquareIntegrationCardProps {
  organizationId: string;
  actorRole: OrganizationRole;
  timeZone: string;
  initialCallbackStatus?: string | null;
}

export function SquareIntegrationCard({
  organizationId,
  actorRole,
  timeZone,
  initialCallbackStatus = null,
}: SquareIntegrationCardProps) {
  const isOwner = actorRole === 'owner';
  const [status, setStatus] = useState<SquareStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    initialCallbackStatus === 'connected'
      ? { type: 'ok', text: 'Square POS conectado correctamente.' }
      : initialCallbackStatus === 'error'
        ? { type: 'error', text: 'No se pudo completar la conexión con Square POS.' }
        : null,
  );

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/integrations/square/status?organizationId=${encodeURIComponent(organizationId)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        setStatus(null);
        return;
      }
      const data = (await res.json()) as SquareStatusResponse;
      setStatus(data);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    let active = true;
    fetch(
      `/api/integrations/square/status?organizationId=${encodeURIComponent(organizationId)}`,
      { cache: 'no-store' },
    )
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setStatus(null);
          return;
        }
        const data = (await res.json()) as SquareStatusResponse;
        if (active) setStatus(data);
      })
      .catch(() => {
        if (active) setStatus(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/integrations/square/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        summary?: {
          employeesSynced: number;
          shiftsSynced: number;
          timecardsSynced: number;
        };
      };

      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error ?? 'Error al sincronizar Square POS.' });
        return;
      }

      const s = data.summary;
      setFeedback({
        type: 'ok',
        text: s
          ? `Sincronización completada: ${s.employeesSynced} empleados, ${s.shiftsSynced} turnos y ${s.timecardsSynced} fichajes.`
          : 'Sincronización completada.',
      });
      await loadStatus();
    } catch {
      setFeedback({ type: 'error', text: 'Error de conexión al sincronizar Square POS.' });
    } finally {
      setSyncing(false);
    }
  }

  async function handleDisconnect() {
    if (disconnecting || !isOwner) return;
    setDisconnecting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/integrations/square/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error ?? 'No se pudo desconectar Square POS.' });
        return;
      }
      setConfirmDisconnect(false);
      setFeedback({ type: 'ok', text: 'Square POS desconectado.' });
      await loadStatus();
    } catch {
      setFeedback({ type: 'error', text: 'Error de conexión al desconectar Square POS.' });
    } finally {
      setDisconnecting(false);
    }
  }

  if (!loading && (!status || !status.configured) && !feedback) {
    return null;
  }

  const lastSyncLabel = status?.lastSyncAt
    ? `${formatShortDateEs(getLocalDateParts(new Date(status.lastSyncAt), timeZone).dateStr)} ${formatTimeInZone(status.lastSyncAt, timeZone)}`
    : null;

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-ink">Integración Square POS</h3>
            {loading ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                <Loader2 className="h-3 w-3 animate-spin" />
                Comprobando...
              </span>
            ) : !status || !status.configured ? (
              <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                Pendiente de configurar
              </span>
            ) : status.connected ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-3 w-3" />
                Conectado
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                Desconectado
              </span>
            )}
          </div>

          {!loading && (!status || !status.configured) ? (
            <p className="text-xs text-ink-subtle">
              Integración no activada en este centro.
            </p>
          ) : !loading && status?.connected ? (
            <p className="text-xs tabular-nums text-ink-subtle">
              Merchant {status.merchantId ?? '—'}
              {lastSyncLabel ? ` · Última sync: ${lastSyncLabel}` : ' · Sin sincronizar aún'}
            </p>
          ) : (
            <p className="text-xs text-ink-subtle">
              Sincroniza empleados, turnos publicados y fichajes desde Square POS.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!loading && status?.configured && !status.connected && isOwner ? (
            <a
              href={`/api/integrations/square/connect?organizationId=${encodeURIComponent(organizationId)}`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A]"
            >
              <Link2 className="h-3.5 w-3.5" />
              Conectar Square POS
            </a>
          ) : null}

          {!loading && status?.connected ? (
            <>
              <button
                type="button"
                disabled={syncing}
                onClick={handleSync}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-60"
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Sincronizar ahora
              </button>

              {isOwner && !confirmDisconnect ? (
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(true)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Desconectar
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {confirmDisconnect ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2.5 text-xs text-rose-900">
          <span>¿Seguro que quieres desconectar Square POS de este centro?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={disconnecting}
              onClick={handleDisconnect}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-rose-700 px-3 font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
            >
              {disconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Confirmar
            </button>
            <button
              type="button"
              disabled={disconnecting}
              onClick={() => setConfirmDisconnect(false)}
              className="inline-flex min-h-9 items-center rounded-lg border border-border-subtle bg-surface-card px-3 font-semibold text-slate-700 hover:bg-surface-muted"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : null}

      {status?.lastError ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Último aviso de sync: {status.lastError}</span>
        </div>
      ) : null}

      {feedback ? (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
            feedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}
    </div>
  );
}
