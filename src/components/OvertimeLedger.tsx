'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Clock, Copy, Download, FileText, Loader2, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { exportOvertimePdf } from '@/lib/export/pdfReport';
import type { Database, OvertimeEntryType } from '@/types/database';
import { formatMinutesToHoursMinutes, formatTimeInZone, getLocalDateParts } from '@/lib/time';
import { overtimeEntrySchema } from '@/lib/validation/overtime';
import { buildOvertimeCsv, computeOvertimeSummary, type OvertimeSummary } from '@/lib/services/overtimeService';
import type { OrganizationWithRole } from '@/lib/services/organizationService';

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
  initialTotalCount?: number;
  initialSummary?: OvertimeSummary;
  workEvents: WorkEventOption[];
  openNewOnLoad: boolean;
  organizations?: OrganizationWithRole[];
}

const UNDO_TIMEOUT_MS = 6000;
const OVERTIME_PAGE_SIZE = 30;

export function OvertimeLedger({
  userId,
  timeZone,
  entries,
  initialTotalCount,
  initialSummary,
  workEvents,
  openNewOnLoad,
  organizations = [],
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
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deletedBackup, setDeletedBackup] = useState<OvertimeRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [extraEntries, setExtraEntries] = useState<OvertimeRow[]>([]);
  const [prevEntriesRef, setPrevEntriesRef] = useState(entries);
  const [loadingMore, setLoadingMore] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (entries !== prevEntriesRef) {
    setPrevEntriesRef(entries);
    setExtraEntries([]);
  }

  const displayedEntries = useMemo(() => {
    if (extraEntries.length === 0) return entries;
    const seen = new Set(entries.map((e) => e.id));
    const uniqueExtra = extraEntries.filter((e) => !seen.has(e.id));
    return [...entries, ...uniqueExtra];
  }, [entries, extraEntries]);

  const totalCount = Math.max(initialTotalCount ?? displayedEntries.length, displayedEntries.length);
  const remainingCount = Math.max(0, totalCount - displayedEntries.length);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const totals = useMemo(() => {
    const summary = initialSummary ?? computeOvertimeSummary(entries);
    return {
      earned: summary.earnedMinutes,
      used: summary.usedMinutes,
      net: summary.netMinutes,
    };
  }, [entries, initialSummary]);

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
    setSelectedOrgId('');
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
    setSelectedOrgId(entry.organization_id ?? '');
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
      const orgIdToSave = selectedOrgId || null;
      const payload = {
        entry_date: parsed.data.entry_date,
        entry_type: parsed.data.entry_type,
        minutes: parsed.data.minutes,
        event_id: parsed.data.event_id ?? null,
        notes: parsed.data.notes ?? null,
        ...(orgIdToSave
          ? { organization_id: orgIdToSave, status: 'pending' as const }
          : { organization_id: null }),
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

  async function handleLoadMore() {
    setLoadingMore(true);
    try {
      const supabase = createClient();
      const fromIdx = displayedEntries.length;
      const toIdx = fromIdx + OVERTIME_PAGE_SIZE - 1;
      const { data, error } = await supabase
        .from('overtime_entries')
        .select(
          'id, user_id, organization_id, event_id, entry_date, entry_type, minutes, notes, status, created_at',
        )
        .eq('user_id', userId)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(fromIdx, toIdx);

      if (!error && data && data.length > 0) {
        setExtraEntries((prev) => [...prev, ...(data as OvertimeRow[])]);
      }
    } finally {
      setLoadingMore(false);
    }
  }

  const allSelected = displayedEntries.length > 0 && selectedIds.length === displayedEntries.length;

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(displayedEntries.map((entry) => entry.id));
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

  function handleExportCsv() {
    if (entries.length === 0) return;
    const csv = buildOvertimeCsv(entries);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `horas-extras-${todayStr}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleExportPdf() {
    if (entries.length === 0) return;
    setExportingPdf(true);
    try {
      await exportOvertimePdf({
        title: 'Daybook · Informe de Horas Extras',
        subtitle: `Zona horaria: ${timeZone}`,
        fileName: `horas-extras-${todayStr}.pdf`,
        entries,
      });
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DFE1E6] bg-white p-5 shadow-xs">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-[#0052CC] uppercase">
            Control horario
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#172B4D]">Horas Extras</h1>
          <p className="text-xs text-[#5E6C84]">Registro auditado de horas ganadas y compensadas</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {entries.length > 0 ? (
            <>
              <button
                type="button"
                onClick={handleCopyMonthSummary}
                className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#0052CC]/25 bg-[#E9F2FF] px-3 py-2 text-xs font-semibold text-[#0052CC] shadow-xs transition hover:bg-blue-100 active:scale-[0.98]"
              >
                {copiedSummary ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedSummary ? '¡Copiado para WhatsApp!' : 'Copiar resumen'}
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#DFE1E6] bg-white px-3 py-2 text-xs font-semibold text-[#172B4D] shadow-xs transition hover:bg-[#F4F5F7] active:scale-[0.98]"
              >
                <Download className="h-3.5 w-3.5 text-[#5E6C84]" />
                Excel (CSV)
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#DFE1E6] bg-white px-3 py-2 text-xs font-semibold text-[#172B4D] shadow-xs transition hover:bg-[#F4F5F7] active:scale-[0.98] disabled:opacity-60"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0052CC]" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-[#0052CC]" />
                )}
                Exportar PDF
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg bg-[#0052CC] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#0747A6] active:scale-[0.98]"
          >
            <Upload className="h-3.5 w-3.5" />
            Importar
          </button>
        </div>
      </div>

      {/* Consola de KPIs estilo Salesforce / Jira */}
      <div className="rounded-xl border border-[#DFE1E6] bg-white p-5 shadow-xs">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-[#DFE1E6] bg-[#F4F5F7] p-4">
            <p className="text-[11px] font-bold tracking-wider text-[#5E6C84] uppercase">
              Saldo neto
            </p>
            <p
              className={`mt-1 text-3xl font-bold tracking-tight tabular-nums ${
                totals.net < 0 ? 'text-[#BF2600]' : 'text-[#172B4D]'
              }`}
            >
              {totals.net > 0 ? '+' : ''}
              {formatMinutesToHoursMinutes(totals.net)}
            </p>
          </div>
          <div className="rounded-lg border border-[#ABF5D1] bg-[#E3FCEF] p-4">
            <p className="text-[11px] font-bold tracking-wider text-[#006644] uppercase">
              + Ganadas
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[#006644]">
              +{formatMinutesToHoursMinutes(totals.earned)}
            </p>
          </div>
          <div className="rounded-lg border border-amber-200 bg-[#FFFAE6] p-4">
            <p className="text-[11px] font-bold tracking-wider text-[#974F0C] uppercase">
              - Disfrutadas
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums text-[#974F0C]">
              -{formatMinutesToHoursMinutes(totals.used)}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => openNewForm('earned')}
            className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-lg bg-[#0052CC] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#0747A6] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            Añadir extras
          </button>
          <button
            type="button"
            onClick={() => openNewForm('used')}
            className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-lg border border-[#DFE1E6] bg-white px-4 py-2.5 text-sm font-semibold text-[#172B4D] transition hover:bg-[#F4F5F7] active:scale-[0.98]"
          >
            Usar horas libres
          </button>
        </div>
      </div>

      {/* Banner de deshacer borrado */}
      {deletedBackup.length > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-xs"
        >
          <span className="tabular-nums">
            {deletedBackup.length === 1
              ? `Registro eliminado (${formatMinutesToHoursMinutes(deletedBackup[0].minutes)}).`
              : `${deletedBackup.length} registros eliminados.`}
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            disabled={restoring}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-amber-900 px-3 text-xs font-semibold text-white transition active:scale-[0.98] hover:bg-amber-800 disabled:opacity-50"
          >
            {restoring ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            Deshacer
          </button>
        </div>
      ) : null}

      {/* Formulario rápido */}
      {formOpen ? (
        <div className="rounded-3xl border border-stone-900/[0.06] bg-white p-5 shadow-md">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1C1917]">
              {editingEntry ? 'Editar registro' : 'Registrar horas extras'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingEntry(null);
              }}
              aria-label="Cerrar formulario"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 hover:text-[#1C1917]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {organizations.length > 0 ? (
              <div>
                <label
                  htmlFor="overtime-org-scope"
                  className="mb-1 block text-xs font-semibold text-stone-600"
                >
                  Tipo de registro
                </label>
                <select
                  id="overtime-org-scope"
                  value={selectedOrgId}
                  onChange={(e) => setSelectedOrgId(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
                >
                  <option value="">Personal</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name} (pendiente de aprobación)
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEntryType('earned')}
                className={`min-h-11 rounded-2xl border text-sm font-semibold transition-all duration-150 active:scale-[0.98] ${
                  entryType === 'earned'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-stone-200 bg-[#FAF8F5] text-stone-700'
                }`}
              >
                Ganadas (+)
              </button>
              <button
                type="button"
                onClick={() => setEntryType('used')}
                className={`min-h-11 rounded-2xl border text-sm font-semibold transition-all duration-150 active:scale-[0.98] ${
                  entryType === 'used'
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-stone-200 bg-[#FAF8F5] text-stone-700'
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
                  className="min-h-10 rounded-full border border-stone-200 bg-[#FAF8F5] px-3.5 text-xs font-semibold tabular-nums text-stone-700 transition active:scale-[0.98] hover:bg-stone-100"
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
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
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
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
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
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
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
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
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
                className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3.5 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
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
              className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-2xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {editingEntry ? 'Guardar cambios' : 'Guardar registro'}
            </button>
          </form>
        </div>
      ) : null}

      {/* Historial */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-3">
            <h2 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
              Historial
            </h2>
            {entries.length > 0 ? (
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-[#6B7280]">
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
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white shadow-xs transition active:scale-[0.98] hover:bg-rose-700 disabled:opacity-50"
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
        {displayedEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-10 text-center">
            <Clock className="mb-2 h-8 w-8 text-stone-300" />
            <p className="text-sm font-medium text-[#1C1917]">Sin movimientos todavía</p>
            <p className="mt-1 text-xs text-[#6B7280]">
              Usa &ldquo;Añadir extras&rdquo; para apuntar tus primeras horas.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-2">
              {displayedEntries.map((entry) => {
              const isEarned = entry.entry_type === 'earned';
              const linkedEvent = entry.event_id ? workEventMap.get(entry.event_id) : null;
              const isSelected = selectedIds.includes(entry.id);

              return (
                <li
                  key={entry.id}
                  className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-3 shadow-sm transition ${
                    isSelected
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : 'border-stone-900/[0.06] bg-white'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(entry.id)}
                        aria-label={`Seleccionar registro ${entry.entry_date}`}
                        className="h-4 w-4 rounded border-stone-300 text-[#2D6A4F]"
                      />
                    </label>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                            isEarned
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                              : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70'
                          }`}
                        >
                          {isEarned ? '+' : '-'}
                          {formatMinutesToHoursMinutes(entry.minutes)}
                        </span>
                        {entry.status && entry.status !== 'approved' ? (
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              entry.status === 'pending'
                                ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                                : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                            }`}
                          >
                            {entry.status === 'pending' ? 'Pendiente' : 'Rechazada'}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs tabular-nums text-[#6B7280]">
                        {entry.entry_date}
                        {linkedEvent ? ` · ${linkedEvent.title}` : ''}
                      </p>
                      {entry.notes ? (
                        <p className="truncate text-xs text-stone-500">{entry.notes}</p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => openEditForm(entry)}
                      aria-label="Editar registro"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-[#1C1917]"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(entry)}
                      aria-label="Borrar registro"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 transition hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
            </ul>
            {remainingCount > 0 ? (
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#DFE1E6] bg-white px-4 text-xs font-semibold text-[#0052CC] shadow-xs transition hover:bg-[#F4F5F7] disabled:opacity-60"
              >
                {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Cargar {Math.min(OVERTIME_PAGE_SIZE, remainingCount)} más (quedan {remainingCount})
              </button>
            ) : null}
          </div>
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
