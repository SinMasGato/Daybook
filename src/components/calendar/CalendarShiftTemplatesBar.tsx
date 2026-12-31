'use client';

import { Loader2, Plus, Trash2, X } from 'lucide-react';
import { type ShiftTemplateItem } from '@/lib/services/shiftTemplateService';
import { MAX_PAINT_MONTH_DAYS } from '@/lib/validation/shiftTemplates';

interface PaintCalendarOption {
  id: string;
  name: string;
}

interface CalendarShiftTemplatesBarProps {
  paintFeedback: { type: 'success' | 'error'; text: string } | null;
  onDismissFeedback: () => void;
  paintMode: boolean;
  editablePaintCalendars: PaintCalendarOption[];
  paintedDatesCount: number;
  resolvedPaintCalendarId: string;
  onChangePaintCalendarId: (id: string) => void;
  templatesSchemaPending: boolean;
  newTplOpen: boolean;
  onToggleNewTplOpen: () => void;
  availableTemplates: ShiftTemplateItem[];
  activePaintTemplate: ShiftTemplateItem | null;
  onSelectTemplateId: (id: string) => void;
  tplBusy: boolean;
  onDeleteTemplate: (id: string) => void;
  newTplName: string;
  onChangeNewTplName: (val: string) => void;
  newTplStart: string;
  onChangeNewTplStart: (val: string) => void;
  newTplEnd: string;
  onChangeNewTplEnd: (val: string) => void;
  newTplBreakMinutes: string;
  onChangeNewTplBreakMinutes: (val: string) => void;
  newTplColor: string;
  onChangeNewTplColor: (val: string) => void;
  onCreateTemplate: () => void;
  paintBusy: boolean;
  onCancelPaint: () => void;
  onSavePaintedShifts: () => void;
}

export function CalendarShiftTemplatesBar({
  paintFeedback,
  onDismissFeedback,
  paintMode,
  editablePaintCalendars,
  paintedDatesCount,
  resolvedPaintCalendarId,
  onChangePaintCalendarId,
  templatesSchemaPending,
  newTplOpen,
  onToggleNewTplOpen,
  availableTemplates,
  activePaintTemplate,
  onSelectTemplateId,
  tplBusy,
  onDeleteTemplate,
  newTplName,
  onChangeNewTplName,
  newTplStart,
  onChangeNewTplStart,
  newTplEnd,
  onChangeNewTplEnd,
  newTplBreakMinutes,
  onChangeNewTplBreakMinutes,
  newTplColor,
  onChangeNewTplColor,
  onCreateTemplate,
  paintBusy,
  onCancelPaint,
  onSavePaintedShifts,
}: CalendarShiftTemplatesBarProps) {
  return (
    <>
      {paintFeedback ? (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            paintFeedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span>{paintFeedback.text}</span>
          <button
            type="button"
            aria-label="Cerrar aviso"
            onClick={onDismissFeedback}
            className="rounded p-0.5 hover:bg-black/5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {paintMode && editablePaintCalendars.length > 0 ? (
        <div className="space-y-3 rounded-xl border border-[#1E3A8A]/25 bg-blue-50/40 p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-ink">Modo pintar mes</p>
              <p className="text-[11px] text-ink-subtle">
                Elige plantilla y calendario, pulsa los días y guarda todo en un solo lote.
              </p>
            </div>
            <span className="rounded-full bg-surface-card px-2.5 py-1 text-xs font-semibold tabular-nums text-brand-primary ring-1 ring-[#1E3A8A]/20">
              {paintedDatesCount} / {MAX_PAINT_MONTH_DAYS} días
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label
                htmlFor="paint-calendar-select"
                className="mb-1 block text-[11px] font-semibold text-ink-subtle uppercase"
              >
                Calendario destino
              </label>
              <select
                id="paint-calendar-select"
                value={resolvedPaintCalendarId}
                onChange={(e) => onChangePaintCalendarId(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-sm text-ink outline-none focus:border-[#1E3A8A]"
              >
                {editablePaintCalendars.map((cal) => (
                  <option key={cal.id} value={cal.id}>
                    {cal.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end justify-end gap-2">
              {!templatesSchemaPending ? (
                <button
                  type="button"
                  onClick={onToggleNewTplOpen}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                >
                  <Plus className="h-3.5 w-3.5 text-brand-primary" />
                  Nueva plantilla
                </button>
              ) : null}
            </div>
          </div>

          {templatesSchemaPending ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Las plantillas propias requieren aplicar la migración 023; mientras tanto puedes usar las plantillas base.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {availableTemplates.map((tpl) => {
              const selected = tpl.id === activePaintTemplate?.id;
              return (
                <div key={tpl.id} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelectTemplateId(tpl.id)}
                    className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition ${
                      selected
                        ? 'border-[#0F172A] bg-[#0F172A] text-white'
                        : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: tpl.color }}
                    />
                    <span>{tpl.name}</span>
                    <span className={`tabular-nums ${selected ? 'text-slate-200' : 'text-ink-subtle'}`}>
                      {tpl.startTime}–{tpl.endTime}
                      {tpl.breakMinutes > 0 ? ` · ${tpl.breakMinutes}m pausa` : ''}
                    </span>
                  </button>
                  {!tpl.isPreset && !templatesSchemaPending ? (
                    <button
                      type="button"
                      aria-label={`Borrar plantilla ${tpl.name}`}
                      disabled={tplBusy}
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle bg-surface-card text-ink-subtle hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          {newTplOpen && !templatesSchemaPending ? (
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-border-subtle bg-surface-card p-3 sm:grid-cols-6">
              <input
                type="text"
                placeholder="Nombre (ej. Guardia)"
                value={newTplName}
                onChange={(e) => onChangeNewTplName(e.target.value)}
                className="min-h-9 rounded-lg border border-border-subtle px-2.5 text-sm sm:col-span-2"
              />
              <input
                type="time"
                value={newTplStart}
                onChange={(e) => onChangeNewTplStart(e.target.value)}
                className="min-h-9 rounded-lg border border-border-subtle px-2 text-sm tabular-nums"
              />
              <input
                type="time"
                value={newTplEnd}
                onChange={(e) => onChangeNewTplEnd(e.target.value)}
                className="min-h-9 rounded-lg border border-border-subtle px-2 text-sm tabular-nums"
              />
              <input
                type="number"
                min={0}
                max={240}
                aria-label="Pausa comida (min)"
                placeholder="Pausa (min)"
                value={newTplBreakMinutes}
                onChange={(e) => onChangeNewTplBreakMinutes(e.target.value)}
                className="min-h-9 rounded-lg border border-border-subtle px-2 text-sm tabular-nums"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  aria-label="Color de la plantilla"
                  value={newTplColor}
                  onChange={(e) => onChangeNewTplColor(e.target.value)}
                  className="h-9 w-10 cursor-pointer rounded border border-border-subtle p-0.5"
                />
                <button
                  type="button"
                  disabled={tplBusy || !newTplName.trim()}
                  onClick={onCreateTemplate}
                  className="inline-flex min-h-9 flex-1 items-center justify-center rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {tplBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Guardar'}
                </button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={paintBusy}
              onClick={onCancelPaint}
              className="inline-flex min-h-10 items-center rounded-lg border border-border-subtle bg-surface-card px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={paintBusy || paintedDatesCount === 0 || !resolvedPaintCalendarId}
              onClick={onSavePaintedShifts}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
            >
              {paintBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {`Guardar ${paintedDatesCount} ${paintedDatesCount === 1 ? 'turno' : 'turnos'}`}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
