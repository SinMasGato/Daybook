'use client';

import { Loader2, Trash2, X } from 'lucide-react';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

interface CalendarBulkActionBarProps {
  /** Número de eventos seleccionados. */
  selectedCount: number;
  /** Calendarios disponibles como destino para mover en bloque. */
  targetCalendars: CalendarRow[];
  /** ID del calendario destino seleccionado. */
  targetCalendarId: string;
  /** Indica si hay una operación masiva en curso. */
  busy: boolean;
  /** Actualiza el calendario destino. */
  onTargetCalendarChange: (calendarId: string) => void;
  /** Ejecuta el traslado en bloque al calendario destino. */
  onBulkMove: () => void;
  /** Ejecuta el borrado en bloque de los eventos seleccionados. */
  onBulkDelete: () => void;
  /** Limpia la selección actual. */
  onClearSelection: () => void;
}

/**
 * Barra flotante/inline de acciones masivas sobre eventos seleccionados:
 * mover en bloque a otro calendario o eliminar en lote.
 */
export function CalendarBulkActionBar({
  selectedCount,
  targetCalendars,
  targetCalendarId,
  busy,
  onTargetCalendarChange,
  onBulkMove,
  onBulkDelete,
  onClearSelection,
}: CalendarBulkActionBarProps) {
  if (selectedCount === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E3A8A]/25 bg-blue-50/80 px-3.5 py-2.5 text-xs shadow-xs">
      <div className="flex items-center gap-2">
        <span className="font-bold text-brand-primary tabular-nums">
          {selectedCount} {selectedCount === 1 ? 'seleccionado' : 'seleccionados'}
        </span>
        <button
          type="button"
          onClick={onClearSelection}
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-card"
          aria-label="Limpiar selección"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {targetCalendars.length > 0 ? (
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Calendario destino"
              value={targetCalendarId}
              onChange={(e) => onTargetCalendarChange(e.target.value)}
              className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs font-medium text-ink outline-none focus:border-[#1E3A8A]"
            >
              <option value="">Mover a...</option>
              {targetCalendars.map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {cal.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!targetCalendarId || busy}
              onClick={onBulkMove}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#1E3A8A] px-3 text-xs font-semibold text-white transition hover:bg-[#0F172A] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Mover
            </button>
          </div>
        ) : null}

        <button
          type="button"
          disabled={busy}
          onClick={onBulkDelete}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          Eliminar ({selectedCount})
        </button>
      </div>
    </div>
  );
}
