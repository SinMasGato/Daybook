'use client';

import {
  CalendarDays,
  Loader2,
  Moon,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  groupAgendaDayEvents,
  type RosterCalendarCandidate,
  type RosterEmployeeCandidate,
} from '@/lib/services/scheduleService';
import { formatShortDateEs } from '@/lib/time';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Omit<Database['public']['Tables']['events']['Row'], 'created_at'> & { created_at?: string };

function formatDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const raw = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatFullDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const raw = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dt);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}


export interface CalendarAgendaViewsProps {
  viewMode: 'day' | 'week' | 'month' | 'matrix';
  scope: 'all' | 'org' | 'personal';
  timeZone: string;
  todayStr: string;
  selectedDate: string;
  weekDates: string[];
  eventsByDate: Map<string, EventRow[]>;
  calendarMap: Map<string, CalendarRow>;
  employees?: RosterEmployeeCandidate[];
  calendars?: RosterCalendarCandidate[];
  ownWorkCalendarIds?: ReadonlySet<string>;
  displayedEvents: Array<{ dateStr: string; event: EventRow }>;
  canManage: boolean;
  employeeOnly: boolean;
  selectionMode: boolean;
  onToggleSelectionMode: () => void;
  selectedEventIds: Set<string>;
  onToggleEventSelection: (id: string) => void;
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  bulkTargetCalendarId: string;
  onChangeBulkTargetCalendarId: (id: string) => void;
  bulkMoveTargetCalendars: CalendarRow[];
  bulkBusy: boolean;
  confirmBulkDelete: boolean;
  onRequestBulkDelete: () => void;
  onCancelBulkDelete: () => void;
  onBulkMove: () => void;
  onBulkDelete: () => void;
  bulkFeedback: { type: 'success' | 'error'; text: string } | null;
  onDismissBulkFeedback: () => void;
  onSelectEvent: (event: EventRow) => void;
  onCreateForDate: (dateStr: string) => void;
}

export function CalendarAgendaViews({
  viewMode,
  scope,
  timeZone,
  todayStr,
  selectedDate,
  weekDates,
  eventsByDate,
  calendarMap,
  employees = [],
  calendars = [],
  ownWorkCalendarIds,
  displayedEvents,
  selectionMode,
  onToggleSelectionMode,
  selectedEventIds,
  onToggleEventSelection,
  onSelectAllVisible,
  onClearSelection,
  bulkTargetCalendarId,
  onChangeBulkTargetCalendarId,
  bulkMoveTargetCalendars,
  bulkBusy,
  confirmBulkDelete,
  onRequestBulkDelete,
  onCancelBulkDelete,
  onBulkMove,
  onBulkDelete,
  bulkFeedback,
  onDismissBulkFeedback,
  onSelectEvent,
  onCreateForDate,
}: CalendarAgendaViewsProps) {
  return (
    <>
      {bulkFeedback ? (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            bulkFeedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span>{bulkFeedback.text}</span>
          <button
            type="button"
            onClick={() => onDismissBulkFeedback()}
            aria-label="Cerrar aviso"
            className="rounded p-0.5 hover:bg-black/5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {selectionMode ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1E3A8A]/25 bg-blue-50/70 p-3 shadow-xs">
          <button
            type="button"
            onClick={() => {
              onSelectAllVisible();
              onCancelBulkDelete();
            }}
            className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            Todos visibles
          </button>
          <button
            type="button"
            onClick={() => {
              onClearSelection();
              onCancelBulkDelete();
            }}
            className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink-subtle hover:bg-surface-muted"
          >
            Ninguno
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-xs">
            <select
              aria-label="Mover eventos seleccionados a"
              value={bulkTargetCalendarId}
              onChange={(e) => onChangeBulkTargetCalendarId(e.target.value)}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs text-ink"
            >
              <option value="">Mover a...</option>
              {bulkMoveTargetCalendars.map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {cal.name} ({cal.organization_id || cal.category === 'work' ? 'Trabajo' : 'Personal'})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={bulkBusy || selectedEventIds.size === 0 || !bulkTargetCalendarId}
              onClick={onBulkMove}
              className="min-h-10 shrink-0 rounded-lg bg-[#1E3A8A] px-3 text-xs font-semibold text-white hover:bg-[#0F172A] disabled:opacity-50"
            >
              Mover
            </button>
          </div>
          {!confirmBulkDelete ? (
            <button
              type="button"
              disabled={bulkBusy || selectedEventIds.size === 0}
              onClick={() => onRequestBulkDelete()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Borrar ({selectedEventIds.size})
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={onBulkDelete}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {bulkBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Confirmar borrado
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => onCancelBulkDelete()}
                className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs font-semibold text-ink-subtle"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>
      ) : null}

      {viewMode === 'week' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-semibold tracking-wider text-ink-subtle uppercase">
              Semana del {formatShortDateEs(weekDates[0])}
            </h2>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-ink-subtle">
                {displayedEvents.length} {displayedEvents.length === 1 ? 'evento' : 'eventos'}
              </span>
              {displayedEvents.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onToggleSelectionMode();
                    onClearSelection();
                    onCancelBulkDelete();
                  }}
                  className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    selectionMode
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
                  }`}
                >
                  {selectionMode ? 'Listo' : 'Seleccionar'}
                </button>
              ) : null}
            </div>
          </div>

          <div className="space-y-2.5">
            {weekDates.map((dateStr) => {
              const dayEvents = eventsByDate.get(dateStr) ?? [];
              const isToday = dateStr === todayStr;

              return (
                <div
                  key={dateStr}
                  className={`rounded-xl border p-3.5 shadow-xs ${
                    isToday
                      ? 'border-blue-200 bg-blue-50/40'
                      : 'border-border-subtle bg-surface-card'
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold tabular-nums text-ink">
                      {formatDateHeading(dateStr)}
                      {isToday ? (
                        <span className="ml-2 rounded-full bg-[#1E3A8A] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Hoy
                        </span>
                      ) : null}
                    </h3>
                    <button
                      type="button"
                      onClick={() => onCreateForDate(dateStr)}
                      aria-label={`Añadir turno el ${formatShortDateEs(dateStr)}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-surface-card text-ink-subtle transition hover:bg-surface-muted hover:text-brand-primary"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {dayEvents.length === 0 ? (
                    <p className="text-xs text-slate-400">Sin eventos</p>
                  ) : (
                    <ul className="space-y-2">
                      {groupAgendaDayEvents({
                        dateStr,
                        events: dayEvents,
                        employees,
                        calendars,
                        ownWorkCalendarIds,
                        calendarMap,
                        timeZone,
                      }).map((group) => {
                        const event = group.primaryEvent;
                        const cal = event.calendar_id ? calendarMap.get(event.calendar_id) : undefined;
                        const color = cal?.color ?? (group.isWorkEvent ? '#1E3A8A' : '#059669');
                        const checked = group.eventIds.every((id) => selectedEventIds.has(id));
                        const toggleGroupSelection = () => {
                          if (checked) {
                            for (const id of group.eventIds) {
                              if (selectedEventIds.has(id)) onToggleEventSelection(id);
                            }
                          } else {
                            for (const id of group.eventIds) {
                              if (!selectedEventIds.has(id)) onToggleEventSelection(id);
                            }
                          }
                        };

                        return (
                          <li key={group.groupKey} className="flex items-stretch gap-2">
                            {selectionMode ? (
                              <label className="flex min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border-subtle bg-surface-card">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={toggleGroupSelection}
                                  aria-label={`Seleccionar ${group.displayTitle}`}
                                  className="h-5 w-5 rounded border-slate-300 text-ink"
                                />
                              </label>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                selectionMode
                                  ? toggleGroupSelection()
                                  : onSelectEvent(event)
                              }
                              className={`flex w-full items-stretch overflow-hidden rounded-xl border bg-surface-muted text-left transition hover:border-slate-300 active:scale-[0.99] ${
                                checked ? 'border-[#1E3A8A] ring-1 ring-[#1E3A8A]/25' : 'border-border-subtle'
                              }`}
                            >
                              <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                              <div className="min-w-0 flex-1 px-3 py-2.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-sm font-semibold text-ink">
                                    {group.displayTitle}
                                  </p>
                                  {scope === 'all' ? (
                                    <span
                                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                        group.isWorkEvent
                                          ? 'bg-blue-50 text-brand-primary'
                                          : 'bg-emerald-50 text-emerald-700'
                                      }`}
                                    >
                                      {group.isWorkEvent ? group.durationLabel : 'Personal'}
                                    </span>
                                  ) : null}
                                  {group.hasOvernight ? (
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                                      <Moon className="h-2.5 w-2.5" />
                                      Nocturno (+1d)
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-ink-subtle">
                                  <span>
                                    {group.timeRangeLabel}
                                    {group.hasOvernight ? ' (+1d)' : ''}
                                  </span>
                                  {cal ? (
                                    <span className="inline-flex items-center gap-1">
                                      <span>·</span>
                                      <span
                                        className="inline-block h-2 w-2 rounded-full"
                                        style={{ backgroundColor: color }}
                                      />
                                      <span>{cal.name}</span>
                                    </span>
                                  ) : null}
                                </p>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-semibold tracking-wider text-ink-subtle uppercase">
              {viewMode === 'day'
                ? formatFullDateHeading(selectedDate)
                : `Eventos del ${formatShortDateEs(selectedDate)}`}
            </h2>
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-ink-subtle">
                {displayedEvents.length} {displayedEvents.length === 1 ? 'evento' : 'eventos'}
              </span>
              {displayedEvents.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onToggleSelectionMode();
                    onClearSelection();
                    onCancelBulkDelete();
                  }}
                  className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    selectionMode
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
                  }`}
                >
                  {selectionMode ? 'Listo' : 'Seleccionar'}
                </button>
              ) : null}
            </div>
          </div>

          {displayedEvents.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border-subtle bg-surface-card px-4 py-10 text-center">
              <CalendarDays className="mb-2 h-8 w-8 text-slate-300" />
              <p className="text-sm font-medium text-ink">No hay eventos visibles</p>
              <p className="mt-1 text-xs text-ink-subtle">
                Pulsa &ldquo;Importar&rdquo; o crea un nuevo evento arriba.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {groupAgendaDayEvents({
                dateStr: selectedDate,
                events: displayedEvents.map((d) => d.event),
                employees,
                calendars,
                ownWorkCalendarIds,
                calendarMap,
                timeZone,
              }).map((group) => {
                const event = group.primaryEvent;
                const cal = event.calendar_id ? calendarMap.get(event.calendar_id) : undefined;
                const color = cal?.color ?? (group.isWorkEvent ? '#1E3A8A' : '#059669');
                const checked = group.eventIds.every((id) => selectedEventIds.has(id));
                const toggleGroupSelection = () => {
                  if (checked) {
                    for (const id of group.eventIds) {
                      if (selectedEventIds.has(id)) onToggleEventSelection(id);
                    }
                  } else {
                    for (const id of group.eventIds) {
                      if (!selectedEventIds.has(id)) onToggleEventSelection(id);
                    }
                  }
                };

                return (
                  <li key={group.groupKey} className="flex items-stretch gap-2">
                    {selectionMode ? (
                      <label className="flex min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border-subtle bg-surface-card">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={toggleGroupSelection}
                          aria-label={`Seleccionar ${group.displayTitle}`}
                          className="h-5 w-5 rounded border-slate-300 text-ink"
                        />
                      </label>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        selectionMode
                          ? toggleGroupSelection()
                          : onSelectEvent(event)
                      }
                      className={`flex w-full items-stretch overflow-hidden rounded-xl border bg-surface-card text-left shadow-xs transition hover:border-slate-300 active:scale-[0.99] ${
                        checked ? 'border-[#1E3A8A] ring-1 ring-[#1E3A8A]/25' : 'border-border-subtle'
                      }`}
                    >
                      <div className="w-1.5 shrink-0" style={{ backgroundColor: color }} />
                      <div className="flex flex-1 items-center justify-between gap-3 px-4 py-3.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-ink">
                              {group.displayTitle}
                            </p>
                            {scope === 'all' ? (
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  group.isWorkEvent
                                    ? 'bg-blue-50 text-brand-primary'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {group.isWorkEvent ? group.durationLabel : 'Personal'}
                              </span>
                            ) : null}
                            {group.hasOvernight ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                                <Moon className="h-2.5 w-2.5" />
                                Nocturno (+1d)
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-ink-subtle">
                            <span>
                              {group.timeRangeLabel}
                              {group.hasOvernight ? ' (+1d)' : ''}
                            </span>
                            {cal ? (
                              <span className="inline-flex items-center gap-1">
                                <span>·</span>
                                <span
                                  className="inline-block h-2 w-2 rounded-full"
                                  style={{ backgroundColor: color }}
                                />
                                <span>{cal.name}</span>
                              </span>
                            ) : null}
                          </p>
                          {event.notes ? (
                            <p className="mt-1 line-clamp-2 text-xs text-ink-subtle">{event.notes}</p>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
