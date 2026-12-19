'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Clock, Copy, Loader2, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import type { Database, OvertimeEntryType } from '@/types/database';
import { formatMinutesToHoursMinutes, formatTimeInZone, getLocalDateParts } from '@/lib/time';
import { overtimeEntrySchema } from '@/lib/validation/overtime';

type OvertimeRow = Database['public']['Tables']['overtime_entries']['Row'];

interface WorkEventOption {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
}

interface OvertimeLedgerProps {
  userId: string;
  timeZone: string;
  entries: OvertimeRow[];
  workEvents: WorkEventOption[];
  openNewOnLoad: boolean;
}

const UNDO_TIMEOUT_MS = 6000;

export function OvertimeLedger({
  userId,
  timeZone,
  entries,
  workEvents,
  openNewOnLoad,
}: OvertimeLedgerProps) {
  const router = useRouter();
  const todayStr = useMemo(() => getLocalDateParts(new Date(), timeZone).dateStr, [timeZone]);

  const [formOpen, setFormOpen] = useState(openNewOnLoad);
  const [importOpen, setImportOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<OvertimeRow | null>(null);
  const [entryType, setEntryType] = useState<OvertimeEntryType>('earned');
  const [entryDate, setEntryDate] = useState(todayStr);
  const [hoursInput, setHoursInput] = useState('0');
  const [minutesInput, setMinutesInput] = useState('30');
  const [eventId, setEventId] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deletedBackup, setDeletedBackup] = useState<OvertimeRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const totals = useMemo(() => {
    let earned = 0;
    let used = 0;
    for (const item of entries) {
      if (item.entry_type === 'earned') {
        earned += item.minutes;
      } else {
        used += item.minutes;
      }
    }
    return {
      earned,
      used,
      net: earned - used,
    };
  }, [entries]);

  const workEventMap = useMemo(() => {
    const map = new Map<string, WorkEventOption>();
    for (const ev of workEvents) {
      map.set(ev.id, ev);
    }
    return map;
  }, [workEvents]);

  function openNewForm(defaultType: OvertimeEntryType = 'earned') {
    setEditingEntry(null);
    setEntryType(defaultType);
    setEntryDate(todayStr);
    setHoursInput('0');
    setMinutesInput('30');
    setEventId('');
    setNotes('');
    setFormError(null);
    setFormOpen(true);
  }

  function openEditForm(entry: OvertimeRow) {
    setEditingEntry(entry);
    setEntryType(entry.entry_type);
    setEntryDate(entry.entry_date);
    setHoursInput(String(Math.floor(entry.minutes / 60)));
    setMinutesInput(String(entry.minutes % 60));
    setEventId(entry.event_id ?? '');
    setNotes(entry.notes ?? '');
    setFormError(null);
    setFormOpen(true);
  }

  function applyQuickMinutes(totalMinutes: number) {
    setHoursInput(String(Math.floor(totalMinutes / 60)));
    setMinutesInput(String(totalMinutes % 60));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const h = Number(hoursInput || '0');
    const m = Number(minutesInput || '0');
    const totalMinutes = (Number.isFinite(h) ? Math.trunc(h) : 0) * 60 + (Number.isFinite(m) ? Math.trunc(m) : 0);

    const parsed = overtimeEntrySchema.safeParse({
      entry_date: entryDate,
      entry_type: entryType,
      minutes: totalMinutes,
      event_id: eventId ? eventId : null,
      notes: notes.trim() ? notes.trim() : null,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del registro.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const payload = {
        entry_date: parsed.data.entry_date,
        entry_type: parsed.data.entry_type,
        minutes: parsed.data.minutes,
        event_id: parsed.data.event_id ?? null,
        notes: parsed.data.notes ?? null,
      };

      const { error } = editingEntry
        ? await supabase
            .from('overtime_entries')
            .update(payload)
            .eq('id', editingEntry.id)
            .eq('user_id', userId)
        : await supabase.from('overtime_entries').insert({ ...payload, user_id: userId });

      if (error) {
        setFormError('No se pudo guardar el registro. Inténtalo de nuevo.');
        setSaving(false);
        return;
      }

      setFormOpen(false);
      setEditingEntry(null);
      router.refresh();
    } catch {
      setFormError('Error de conexión al guardar el registro.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(entry: OvertimeRow) {
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('overtime_entries')
        .delete()
        .eq('id', entry.id)
        .eq('user_id', userId);

      if (error) {
        setFormError('No se pudo borrar el registro.');
        return;
      }

      setSelectedIds((prev) => prev.filter((id) => id !== entry.id));
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      setDeletedBackup([entry]);
      undoTimerRef.current = setTimeout(() => {
        setDeletedBackup([]);
      }, UNDO_TIMEOUT_MS);

      router.refresh();
    } catch {
      setFormError('Error de conexión al borrar el registro.');
    }
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    setDeletingBulk(true);
    try {
      const backup = entries.filter((entry) => selectedIds.includes(entry.id));
      const supabase = createClient();
      const { error } = await supabase
        .from('overtime_entries')
        .delete()
        .eq('user_id', userId)
        .in('id', selectedIds);

      if (error) {
        setFormError('No se pudieron borrar los registros seleccionados.');
        return;
      }

      setSelectedIds([]);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      setDeletedBackup(backup);
      undoTimerRef.current = setTimeout(() => {
        setDeletedBackup([]);
      }, UNDO_TIMEOUT_MS);

      router.refresh();
    } catch {
      setFormError('Error de conexión al borrar los registros seleccionados.');
    } finally {
      setDeletingBulk(false);
    }
  }

  async function handleUndoDelete() {
    if (deletedBackup.length === 0) return;
    setRestoring(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('overtime_entries').insert(
        deletedBackup.map((entry) => ({
          id: entry.id,
          user_id: userId,
          event_id: entry.event_id,
          entry_date: entry.entry_date,
          entry_type: entry.entry_type,
          minutes: entry.minutes,
          notes: entry.notes,
        })),
      );

      if (!error) {
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        setDeletedBackup([]);
        router.refresh();
      }
    } finally {
      setRestoring(false);
    }
  }

  const allSelected = entries.length > 0 && selectedIds.length === entries.length;

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(entries.map((entry) => entry.id));
    }
  }

  function toggleSelectOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleCopyMonthSummary() {
    if (entries.length === 0) return;

    const currentMonth = todayStr.slice(0, 7);
    const hasCurrentMonth = entries.some((e) => e.entry_date.startsWith(currentMonth));
    const targetMonth = hasCurrentMonth ? currentMonth : entries[0].entry_date.slice(0, 7);
    const monthEntries = entries
      .filter((e) => e.entry_date.startsWith(targetMonth))
      .sort((a, b) => a.entry_date.localeCompare(b.entry_date));

    const [y, m] = targetMonth.split('-').map(Number);
    const monthLabel = new Intl.DateTimeFormat('es-ES', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, 15)));

    let monthNet = 0;
    const lines = monthEntries.map((entry) => {
      const sign = entry.entry_type === 'earned' ? '+' : '-';
      monthNet += entry.entry_type === 'earned' ? entry.minutes : -entry.minutes;
      const note = entry.notes ? ` · ${entry.notes}` : '';
      return `${entry.entry_date} · ${sign}${formatMinutesToHoursMinutes(entry.minutes)}${note}`;
    });

    const netSign = totals.net > 0 ? '+' : '';
    const monthSign = monthNet > 0 ? '+' : '';
    const text = [
      `*Resumen Horas Extras — ${monthLabel.charAt(0).toUpperCase()}${monthLabel.slice(1)}*`,
      '',
      ...lines,
      '',
      `Saldo del mes: ${monthSign}${formatMinutesToHoursMinutes(monthNet)}`,
      `Saldo neto total: ${netSign}${formatMinutesToHoursMinutes(totals.net)}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 3000);
    } catch {
      setFormError('No se pudo copiar el resumen al portapapeles.');
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-800">Horas Extras</h1>
          <p className="text-xs text-stone-500">Control de bolsa ganada y disfrutada</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {entries.length > 0 ? (
            <button
              type="button"
              onClick={handleCopyMonthSummary}
              className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-semibold text-[#2D6A4F] shadow-xs transition hover:bg-emerald-100"
            >
              {copiedSummary ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copiedSummary ? '¡Copiado para WhatsApp!' : 'Copiar resumen del mes'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-2xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-stone-700 shadow-xs transition hover:bg-emerald-50 hover:text-[#2D6A4F]"
          >
            <Upload className="h-4 w-4" />
            Importar desde captura o foto
          </button>
          <button
            type="button"
            onClick={() => openNewForm('earned')}
            className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[#2D6A4F] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800"
          >
            <Plus className="h-4 w-4" />
            Nuevo apunte
          </button>
        </div>
      </div>

      {/* Tarjeta de saldo neto */}
      <div className="rounded-2xl border border-stone-200/80 bg-[#2D6A4F] p-5 text-white shadow-sm">
        <p className="text-xs font-medium tracking-wide text-slate-300 uppercase">Saldo neto</p>
        <p
          className={`mt-1 text-3xl font-bold ${
            totals.net < 0 ? 'text-rose-300' : 'text-emerald-300'
          }`}
        >
          {totals.net > 0 ? '+' : ''}
          {formatMinutesToHoursMinutes(totals.net)}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/15 pt-3">
          <div>
            <p className="text-[11px] text-stone-400 uppercase">Ganadas</p>
            <p className="text-base font-semibold text-emerald-300">
              +{formatMinutesToHoursMinutes(totals.earned)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-stone-400 uppercase">Disfrutadas</p>
            <p className="text-base font-semibold text-rose-300">
              -{formatMinutesToHoursMinutes(totals.used)}
            </p>
          </div>
        </div>
      </div>

      {/* Banner de deshacer borrado */}
      {deletedBackup.length > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-xs"
        >
          <span>
            {deletedBackup.length === 1
              ? `Registro eliminado (${formatMinutesToHoursMinutes(deletedBackup[0].minutes)}).`
              : `${deletedBackup.length} registros eliminados.`}
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            disabled={restoring}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-amber-900 px-3 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
          >
            {restoring ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            Deshacer
          </button>
        </div>
      ) : null}

      {/* Formulario rápido */}
      {formOpen ? (
        <div className="rounded-3xl border border-stone-200/80 bg-white/95 p-5 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-stone-800">
              {editingEntry ? 'Editar registro' : 'Registrar horas extras'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingEntry(null);
              }}
              aria-label="Cerrar formulario"
              className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEntryType('earned')}
                className={`min-h-11 rounded-xl border text-sm font-semibold transition ${
                  entryType === 'earned'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-stone-300 bg-white text-stone-700'
                }`}
              >
                Ganadas (+)
              </button>
              <button
                type="button"
                onClick={() => setEntryType('used')}
                className={`min-h-11 rounded-xl border text-sm font-semibold transition ${
                  entryType === 'used'
                    ? 'border-rose-600 bg-rose-600 text-white'
                    : 'border-stone-300 bg-white text-stone-700'
                }`}
              >
                Disfrutadas (-)
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {[
                { label: '+15m', minutes: 15 },
                { label: '+30m', minutes: 30 },
                { label: '+1h', minutes: 60 },
              ].map((preset) => (
                <button
                  key={preset.minutes}
                  type="button"
                  onClick={() => applyQuickMinutes(preset.minutes)}
                  className="min-h-9 rounded-full border border-stone-300 bg-[#FAF8F5] px-3 text-xs font-semibold text-stone-700 hover:bg-stone-100"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="ot-date" className="mb-1 block text-xs font-semibold text-stone-700">
                  Fecha
                </label>
                <input
                  id="ot-date"
                  type="date"
                  required
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-2.5 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                />
              </div>
              <div>
                <label htmlFor="ot-hours" className="mb-1 block text-xs font-semibold text-stone-700">
                  Horas
                </label>
                <input
                  id="ot-hours"
                  type="number"
                  min={0}
                  max={24}
                  value={hoursInput}
                  onChange={(e) => setHoursInput(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-2.5 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                />
              </div>
              <div>
                <label htmlFor="ot-minutes" className="mb-1 block text-xs font-semibold text-stone-700">
                  Minutos
                </label>
                <input
                  id="ot-minutes"
                  type="number"
                  min={0}
                  max={59}
                  value={minutesInput}
                  onChange={(e) => setMinutesInput(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-2.5 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                />
              </div>
            </div>

            {workEvents.length > 0 ? (
              <div>
                <label htmlFor="ot-event" className="mb-1 block text-xs font-semibold text-stone-700">
                  Turno asociado (opcional)
                </label>
                <select
                  id="ot-event"
                  value={eventId}
                  onChange={(e) => setEventId(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-300 bg-white px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                >
                  <option value="">Sin turno asociado</option>
                  {workEvents.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {getLocalDateParts(new Date(ev.start_time), timeZone).dateStr} · {ev.title} (
                      {formatTimeInZone(ev.start_time, timeZone)})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div>
              <label htmlFor="ot-notes" className="mb-1 block text-xs font-semibold text-stone-700">
                Notas (opcional)
              </label>
              <input
                id="ot-notes"
                type="text"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Motivo o detalle..."
                className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
              />
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
              >
                {formError}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={saving}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {editingEntry ? 'Guardar cambios' : 'Guardar registro'}
            </button>
          </form>
        </div>
      ) : null}

      {/* Historial */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-stone-700">Historial</h2>
            {entries.length > 0 ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-stone-600">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 rounded border-stone-300 text-[#2D6A4F]"
                />
                Seleccionar todo
              </label>
            ) : null}
          </div>

          {selectedIds.length > 0 ? (
            <button
              type="button"
              onClick={handleBulkDelete}
              disabled={deletingBulk}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-50"
            >
              {deletingBulk ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Eliminar seleccionados ({selectedIds.length})
            </button>
          ) : null}
        </div>
        {entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-10 text-center">
            <Clock className="mb-2 h-8 w-8 text-slate-300" />
            <p className="text-sm font-medium text-stone-700">Sin movimientos todavía</p>
            <p className="mt-1 text-xs text-stone-500">
              Usa &ldquo;Nuevo apunte&rdquo; para añadir tus primeras horas extras.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {entries.map((entry) => {
              const isEarned = entry.entry_type === 'earned';
              const linkedEvent = entry.event_id ? workEventMap.get(entry.event_id) : null;
              const isSelected = selectedIds.includes(entry.id);

              return (
                <li
                  key={entry.id}
                  className={`flex items-center justify-between gap-3 rounded-3xl border px-4 py-3 shadow-xs transition ${
                    isSelected
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : 'border-stone-200/80 bg-white/95'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectOne(entry.id)}
                      aria-label={`Seleccionar registro ${entry.entry_date}`}
                      className="h-4 w-4 shrink-0 rounded border-stone-300 text-[#2D6A4F]"
                    />
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-bold ${
                          isEarned ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {isEarned ? '+' : '-'}
                        {formatMinutesToHoursMinutes(entry.minutes)}
                      </p>
                      <p className="text-xs text-stone-500">
                        {entry.entry_date}
                        {linkedEvent ? ` · ${linkedEvent.title}` : ''}
                      </p>
                      {entry.notes ? (
                        <p className="mt-0.5 truncate text-xs text-stone-500">{entry.notes}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditForm(entry)}
                      aria-label="Editar registro"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(entry)}
                      aria-label="Borrar registro"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ScreenshotImporter
        open={importOpen}
        onClose={() => setImportOpen(false)}
        calendars={[]}
        timezone={timeZone}
        initialMode="overtime"
      />
    </section>
  );
}
