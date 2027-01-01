'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, Clock, Loader2, ShieldAlert } from 'lucide-react';
import type { PublicSchedulePayload } from '@/lib/security/scheduleShareToken';

interface PublicEmployeeScheduleViewProps {
  token: string;
}

const SHIFT_TYPE_LABELS: Record<'regular' | 'split' | 'night', string> = {
  regular: 'Turno',
  split: 'Partido',
  night: 'Nocturno',
};

function formatDateLabel(iso: string): string {
  const dt = new Date(iso);
  return new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  }).format(dt);
}

function formatTimeRange(startIso: string, endIso: string): string {
  const fmt = new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))}`;
}

export function PublicEmployeeScheduleView({ token }: PublicEmployeeScheduleViewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PublicSchedulePayload | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!token) {
        setError('Falta el token de acceso en el enlace.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/schedule/public?token=${encodeURIComponent(token)}`,
          { cache: 'no-store' },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          if (!cancelled) {
            setError(body?.error ?? 'Este enlace no es válido o ha caducado.');
          }
          return;
        }
        const json = (await res.json()) as PublicSchedulePayload;
        if (!cancelled) {
          setData(json);
        }
      } catch {
        if (!cancelled) {
          setError('No se pudo conectar para cargar tu cuadrante.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <main className="min-h-screen bg-surface-muted px-4 py-8 text-ink">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="rounded-2xl border border-border-subtle bg-surface-card p-5 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-primary">
            Daybook · Solo lectura
          </p>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-ink">
            {data ? `Cuadrante de ${data.employeeName}` : 'Mi cuadrante'}
          </h1>
          {data ? (
            <p className="mt-1 text-xs text-ink-subtle">
              {data.organizationName} · Próximos turnos
            </p>
          ) : null}
        </header>

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-border-subtle bg-surface-card p-8 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Cargando cuadrante…
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-800 dark:text-rose-200"
          >
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">Enlace no disponible</p>
              <p className="text-xs opacity-90">{error}</p>
            </div>
          </div>
        ) : data && data.shifts.length === 0 ? (
          <div className="rounded-2xl border border-border-subtle bg-surface-card p-6 text-center text-sm text-ink-muted">
            No hay turnos publicados en este periodo.
          </div>
        ) : data ? (
          <ul className="space-y-2.5">
            {data.shifts.map((shift) => (
              <li
                key={shift.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface-card p-4 shadow-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-ink-subtle">
                    <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="capitalize">{formatDateLabel(shift.startTime)}</span>
                    <span className="rounded-full border border-border-subtle bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                      {SHIFT_TYPE_LABELS[shift.shiftType]}
                    </span>
                  </div>
                  <p className="truncate text-sm font-bold text-ink">{shift.title}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-ink">
                    <Clock className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                    {formatTimeRange(shift.startTime, shift.endTime)}
                  </p>
                  {shift.breakMinutes > 0 ? (
                    <p className="text-[11px] text-ink-subtle">
                      Descanso: {shift.breakMinutes}m
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </main>
  );
}
