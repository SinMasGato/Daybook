'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Ban,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { exportOvertimePdf, formatLoggedTimestampEs } from '@/lib/export/pdfReport';
import { voidOvertimeEntry, type TimeClockEntryRow } from '@/lib/services/timeClockService';
import type { Database, OvertimeEntryType } from '@/types/database';
import {
  formatMinutesToHoursMinutes,
  formatMonthYearEs,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';
import { overtimeEntrySchema, overtimeOrgIdSchema } from '@/lib/validation/overtime';
import {
  buildOvertimeCsv,
  computeOvertimeMinutesFromExitTime,
  computeOvertimeSummary,
  partitionWorkEventsForDate,
  type OvertimeSummary,
  type WorkEventOption,
} from '@/lib/services/overtimeService';
import type { OrganizationWithRole } from '@/lib/services/organizationService';

type OvertimeRow = Database['public']['Tables']['overtime_entries']['Row'];

interface OvertimeLedgerProps {
  userId: string;
  timeZone: string;
  entries: OvertimeRow[];
  initialTotalCount?: number;
  initialSummary?: OvertimeSummary;
  workEvents: WorkEventOption[];
  openNewOnLoad: boolean;
  openRequestOnLoad?: boolean;
  organizations?: OrganizationWithRole[];
  clockEntries?: TimeClockEntryRow[];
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
  openRequestOnLoad = false,
  organizations = [],
  clockEntries = [],
}: OvertimeLedgerProps) {
  const router = useRouter();
  const todayStr = useMemo(() => getLocalDateParts(new Date(), timeZone).dateStr, [timeZone]);
  const defaultRequestOrgId = organizations[0]?.id ?? '';

  const [formOpen, setFormOpen] = useState(openNewOnLoad);
  const [importOpen, setImportOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<OvertimeRow | null>(null);
  const [entryType, setEntryType] = useState<OvertimeEntryType>(
    openRequestOnLoad ? 'used' : 'earned',
  );
  const [requestKind, setRequestKind] = useState<'standard' | 'time_off' | 'shift_change'>(
    openRequestOnLoad ? 'time_off' : 'standard',
  );
  const [entryDate, setEntryDate] = useState(todayStr);
  const [hoursInput, setHoursInput] = useState(openRequestOnLoad ? '8' : '0');
  const [minutesInput, setMinutesInput] = useState(openRequestOnLoad ? '0' : '30');
  const [eventId, setEventId] = useState('');
  const [selectedOrgId, setSelectedOrgId] = useState(openRequestOnLoad ? defaultRequestOrgId : '');
  const [notes, setNotes] = useState('');
  const [actualExitTime, setActualExitTime] = useState('');
  const [exitHelperError, setExitHelperError] = useState<string | null>(null);
  const [exitHelperInfo, setExitHelperInfo] = useState<string | null>(null);
  const [manualDurationEdited, setManualDurationEdited] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deletedBackup, setDeletedBackup] = useState<OvertimeRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [restoring, setRestoring] = useState(false);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'approved' | 'rejected' | 'voided'
  >('all');
  const [monthFilter, setMonthFilter] = useState('');
  const [voidingEntryId, setVoidingEntryId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [extraEntries, setExtraEntries] = useState<OvertimeRow[]>([]);
  const [prevEntriesRef, setPrevEntriesRef] = useState(entries);
  const [loadingMore, setLoadingMore] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  if (entries !== prevEntriesRef) {
    setPrevEntriesRef(entries);
    setExtraEntries([]);
  }

  const displayedEntries = useMemo(() => {
    const base =
      extraEntries.length === 0
        ? entries
        : (() => {
            const seen = new Set(entries.map((e) => e.id));
            const uniqueExtra = extraEntries.filter((e) => !seen.has(e.id));
            return [...entries, ...uniqueExtra];
          })();
    return base.filter((entry) => {
      if (monthFilter && !entry.entry_date.startsWith(monthFilter)) {
        return false;
      }
      const isVoided = Boolean(entry.voided_at);
      if (statusFilter === 'voided') return isVoided;
      if (isVoided) return false;
      if (statusFilter === 'all') return true;
      const effectiveStatus = entry.status ?? 'approved';
      return effectiveStatus === statusFilter;
    });
  }, [entries, extraEntries, monthFilter, statusFilter]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    for (const entry of [...entries, ...extraEntries]) {
      months.add(entry.entry_date.slice(0, 7));
    }
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [entries, extraEntries]);

  const loadedCount = useMemo(() => {
    const seen = new Set(entries.map((e) => e.id));
    const uniqueExtra = extraEntries.filter((e) => !seen.has(e.id));
    return entries.length + uniqueExtra.length;
  }, [entries, extraEntries]);

  const totalCount = Math.max(initialTotalCount ?? loadedCount, loadedCount);
  const remainingCount = Math.max(0, totalCount - loadedCount);

  const managedOrgAlertThreshold = useMemo(() => {
    const managed = organizations.filter((o) => o.role === 'owner' || o.role === 'manager');
    if (managed.length === 0) return null;
    const minThreshold = managed.reduce((acc, org) => {
      const value = org.overtime_alert_threshold_minutes ?? 900;
      return Math.min(acc, value);
    }, 900);
    return minThreshold;
  }, [organizations]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!exportMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [exportMenuOpen]);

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

  const orgIdSet = useMemo(
    () => new Set(organizations.map((org) => org.id)),
    [organizations],
  );

  const partitionedWorkEvents = useMemo(
    () =>
      partitionWorkEventsForDate({
        workEvents,
        entryDate,
        timeZone,
        selectedEventId: eventId,
      }),
    [workEvents, entryDate, timeZone, eventId],
  );

  function resetExitHelper() {
    setActualExitTime('');
    setExitHelperError(null);
    setExitHelperInfo(null);
    setManualDurationEdited(false);
  }

  function handleChangeEntryType(nextType: OvertimeEntryType) {
    if (nextType !== entryType) {
      resetExitHelper();
    }
    setEntryType(nextType);
  }

  function applyExitTimeCalculation(nextExitTime: string, forceRecalculate: boolean) {
    const selectedShift = partitionedWorkEvents.selectedEvent;
    if (!selectedShift || entryType !== 'earned') return;

    if (!forceRecalculate && !nextExitTime.trim()) {
      setExitHelperError(null);
      setExitHelperInfo(null);
      return;
    }

    if (!forceRecalculate && manualDurationEdited) {
      return;
    }

    const result = computeOvertimeMinutesFromExitTime({
      shiftEndIso: selectedShift.end_time,
      shiftStartIso: selectedShift.start_time,
      actualExitTime: nextExitTime,
      timeZone,
    });

    if (!result.ok) {
      setExitHelperError(result.error);
      setExitHelperInfo(null);
      return;
    }

    setHoursInput(String(Math.floor(result.minutes / 60)));
    setMinutesInput(String(result.minutes % 60));
    setExitHelperError(null);
    setExitHelperInfo(
      `Calculado: ${formatMinutesToHoursMinutes(result.minutes)} (fin ${result.plannedEndTime} → salida ${result.actualExitTime}${result.crossedMidnight ? ', cruce de medianoche' : ''}).`,
    );
  }

  function handleActualExitTimeChange(nextExitTime: string) {
    setActualExitTime(nextExitTime);
    if (!nextExitTime.trim()) {
      setExitHelperError(null);
      setExitHelperInfo(null);
      return;
    }
    if (!manualDurationEdited && /^([01]\d|2[0-3]):([0-5]\d)$/.test(nextExitTime.trim())) {
      applyExitTimeCalculation(nextExitTime, false);
    }
  }

  function handleCalculateExitOvertime() {
    setManualDurationEdited(false);
    applyExitTimeCalculation(actualExitTime, true);
  }

  function handleSelectWorkEvent(nextEventId: string) {
    if (nextEventId !== eventId) {
      resetExitHelper();
    }
    setEventId(nextEventId);
    if (!nextEventId) return;
    const chosen = workEventMap.get(nextEventId);
    if (!chosen) return;
    const nextOrgId = chosen.organization_id ?? null;
    if (nextOrgId === null) {
      setSelectedOrgId('');
    } else if (orgIdSet.has(nextOrgId)) {
      setSelectedOrgId(nextOrgId);
    }
  }

  function handleSelectOrgScope(nextOrgId: string) {
    setSelectedOrgId(nextOrgId);
    if (!eventId) return;
    const currentEvent = workEventMap.get(eventId);
    if (!currentEvent || (currentEvent.organization_id ?? '') !== nextOrgId) {
      setEventId('');
      resetExitHelper();
    }
  }

  function openNewForm(defaultType: OvertimeEntryType = 'earned') {
    setEditingEntry(null);
    setRequestKind('standard');
    setEntryType(defaultType);
    setEntryDate(todayStr);
    setHoursInput('0');
    setMinutesInput('30');
    setEventId('');
    setSelectedOrgId('');
    setNotes('');
    resetExitHelper();
    setFormError(null);
    setFormOpen(true);
  }

  function openRequestForm(kind: 'time_off' | 'shift_change' = 'time_off') {
    setEditingEntry(null);
    setRequestKind(kind);
    setEntryType('used');
    setEntryDate(todayStr);
    setHoursInput(kind === 'time_off' ? '8' : '0');
    setMinutesInput(kind === 'time_off' ? '0' : '30');
    setEventId('');
    setSelectedOrgId(defaultRequestOrgId);
    setNotes('');
    resetExitHelper();
    setFormError(null);
    setFormOpen(true);
  }

  function openEditForm(entry: OvertimeRow) {
    setEditingEntry(entry);
    setRequestKind('standard');
    setEntryType(entry.entry_type);
    setEntryDate(entry.entry_date);
    setHoursInput(String(Math.floor(entry.minutes / 60)));
    setMinutesInput(String(entry.minutes % 60));
    setEventId(entry.event_id ?? '');
    setSelectedOrgId(entry.organization_id ?? '');
    setNotes(entry.notes ?? '');
    resetExitHelper();
    setFormError(null);
    setFormOpen(true);
  }

  function applyQuickMinutes(totalMinutes: number) {
    setHoursInput(String(Math.floor(totalMinutes / 60)));
    setMinutesInput(String(totalMinutes % 60));
    setManualDurationEdited(true);
    setExitHelperInfo(null);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const h = Number(hoursInput || '0');
    const m = Number(minutesInput || '0');
    const totalMinutes = (Number.isFinite(h) ? Math.trunc(h) : 0) * 60 + (Number.isFinite(m) ? Math.trunc(m) : 0);

    const trimmedNotes = notes.trim();
    const finalNotes =
      !editingEntry && requestKind === 'shift_change'
        ? trimmedNotes.toLowerCase().includes('cambio de turno')
          ? trimmedNotes
          : `[Cambio de turno] ${trimmedNotes || 'Solicitud de cambio de turno'}`
        : trimmedNotes;

    const parsed = overtimeEntrySchema.safeParse({
      entry_date: entryDate,
      entry_type: entryType,
      minutes: totalMinutes,
      event_id: eventId ? eventId : null,
      notes: finalNotes ? finalNotes : null,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del registro.');
      return;
    }

    const parsedOrgId = overtimeOrgIdSchema.safeParse(selectedOrgId ? selectedOrgId : null);
    if (!parsedOrgId.success) {
      setFormError(parsedOrgId.error.issues[0]?.message ?? 'La organización seleccionada no es válida.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const orgIdToSave = parsedOrgId.data;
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

  async function handleVoidConfirm(entry: OvertimeRow) {
    setFormError(null);
    setVoidBusy(true);
    try {
      const supabase = createClient();
      const result = await voidOvertimeEntry(supabase, {
        entryId: entry.id,
        reason: voidReason,
      });

      if (!result.ok) {
        setFormError(result.error);
        return;
      }

      setVoidingEntryId(null);
      setVoidReason('');
      router.refresh();
    } catch {
      setFormError('Error de conexión al anular el registro.');
    } finally {
      setVoidBusy(false);
    }
  }

  async function handleLoadMore() {
    setLoadingMore(true);
    try {
      const supabase = createClient();
      const fromIdx = loadedCount;
      const toIdx = fromIdx + OVERTIME_PAGE_SIZE - 1;
      const res = await supabase
        .from('overtime_entries')
        .select(
          'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, minutes, notes, status, voided_at, voided_by, void_reason, created_at',
        )
        .eq('user_id', userId)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(fromIdx, toIdx);

      let data = res.data;
      if (res.error) {
        const legacyRes = await supabase
          .from('overtime_entries')
          .select(
            'id, user_id, organization_id, event_id, entry_date, entry_type, minutes, notes, status, created_at',
          )
          .eq('user_id', userId)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(fromIdx, toIdx);
        data = legacyRes.data as typeof data;
      }

      if (data && data.length > 0) {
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

  function toggleExpandOne(id: string) {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  const clockSummaryByDate = useMemo(() => {
    const map = new Map<string, string>();
    for (const clock of clockEntries) {
      if (clock.voided_at || clock.status === 'voided') continue;
      const dateStr = getLocalDateParts(new Date(clock.clock_in), timeZone).dateStr;
      if (map.has(dateStr)) continue;
      const realStart = formatTimeInZone(clock.clock_in, timeZone);
      const realEnd = clock.clock_out ? formatTimeInZone(clock.clock_out, timeZone) : 'en curso';
      if (clock.planned_start && clock.planned_end) {
        const planStart = formatTimeInZone(clock.planned_start, timeZone);
        const planEnd = formatTimeInZone(clock.planned_end, timeZone);
        map.set(dateStr, `Previsto ${planStart}-${planEnd} / Real ${realStart}-${realEnd}`);
      } else {
        map.set(dateStr, `Fichaje real ${realStart}-${realEnd}`);
      }
    }
    return map;
  }, [clockEntries, timeZone]);

  async function handleCopyMonthSummary() {
    const activeEntries = entries.filter((e) => !e.voided_at);
    if (activeEntries.length === 0) return;

    const currentMonth = todayStr.slice(0, 7);
    const hasCurrentMonth = activeEntries.some((e) => e.entry_date.startsWith(currentMonth));
    const targetMonth = hasCurrentMonth ? currentMonth : activeEntries[0].entry_date.slice(0, 7);
    const monthEntries = activeEntries
      .filter((e) => e.entry_date.startsWith(targetMonth))
      .sort((a, b) => a.entry_date.localeCompare(b.entry_date));

    const [y, m] = targetMonth.split('-').map(Number);
    const monthLabel = formatMonthYearEs(y, m);

    let monthNet = 0;
    const lines = monthEntries.map((entry) => {
      const sign = entry.entry_type === 'earned' ? '+' : '-';
      monthNet += entry.entry_type === 'earned' ? entry.minutes : -entry.minutes;
      const note = entry.notes ? ` · ${entry.notes}` : '';
      const clockInfo = clockSummaryByDate.get(entry.entry_date);
      const clockLabel = clockInfo ? ` · ${clockInfo}` : '';
      const loggedLabel = formatLoggedTimestampEs(entry.created_at, timeZone);
      const stamp = loggedLabel ? ` (${loggedLabel})` : '';
      return `${formatShortDateEs(entry.entry_date)} · ${sign}${formatMinutesToHoursMinutes(entry.minutes)}${note}${clockLabel}${stamp}`;
    });

    const netSign = totals.net > 0 ? '+' : '';
    const monthSign = monthNet > 0 ? '+' : '';
    const text = [
      `*Resumen Horas Extras · ${monthLabel}*`,
      '',
      ...lines,
      '',
      `Saldo del mes: ${monthSign}${formatMinutesToHoursMinutes(monthNet)}`,
      `Saldo neto total: ${netSign}${formatMinutesToHoursMinutes(totals.net)}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setExportMenuOpen(false);
      setTimeout(() => setCopiedSummary(false), 3000);
    } catch {
      setFormError('No se pudo copiar el resumen al portapapeles.');
    }
  }

  function handleExportCsv() {
    const activeEntries = entries.filter((e) => !e.voided_at);
    if (activeEntries.length === 0) return;
    setExportMenuOpen(false);
    const csv = buildOvertimeCsv(activeEntries);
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
    const activeEntries = entries.filter((e) => !e.voided_at);
    if (activeEntries.length === 0) return;
    setExportMenuOpen(false);
    setExportingPdf(true);
    try {
      await exportOvertimePdf({
        title: 'Daybook · Informe de Horas Extras',
        subtitle: `Solo registros laborales · Zona horaria: ${timeZone}`,
        fileName: `horas-extras-${todayStr}.pdf`,
        timeZone,
        entries: activeEntries.map((entry) => ({
          entry_date: entry.entry_date,
          entry_type: entry.entry_type,
          minutes: entry.minutes,
          status: entry.status,
          notes: entry.notes,
          created_at: entry.created_at,
          planned_vs_actual: clockSummaryByDate.get(entry.entry_date) ?? null,
          voided_at: entry.voided_at,
        })),
      });
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-[#1E3A8A] uppercase">
            Control horario
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">Horas Extras</h1>
          <p className="text-xs text-[#64748B]">Registro de horas ganadas y compensadas</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {entries.length > 0 ? (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition hover:bg-[#F8FAFC] active:scale-[0.98]"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E3A8A]" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-[#64748B]" />
                )}
                <span>{copiedSummary ? '¡Resumen copiado!' : 'Exportar'}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {exportMenuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1.5 w-52 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white py-1 shadow-lg"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportPdf}
                    className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                  >
                    <FileText className="h-4 w-4 text-[#1E3A8A]" />
                    Exportar PDF
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleExportCsv}
                    className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                  >
                    <Download className="h-4 w-4 text-[#64748B]" />
                    Excel (CSV)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleCopyMonthSummary}
                    className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                  >
                    <Copy className="h-4 w-4 text-[#64748B]" />
                    Copiar resumen
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition hover:bg-[#F8FAFC] active:scale-[0.98]"
          >
            <Upload className="h-3.5 w-3.5 text-[#64748B]" />
            Importar
          </button>
        </div>
      </div>

      {/* Alerta discreta de bolsa acumulada para mandos */}
      {managedOrgAlertThreshold !== null && totals.net > managedOrgAlertThreshold ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p className="tabular-nums">
            Tu bolsa neta acumulada ({formatMinutesToHoursMinutes(totals.net)}) supera el umbral de
            alerta configurado ({formatMinutesToHoursMinutes(managedOrgAlertThreshold)}). Revisa
            posibles compensaciones en tu centro.
          </p>
        </div>
      ) : null}

      {/* Tarjeta resumen compacta para priorizar el historial visible */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 sm:flex sm:items-center sm:gap-5 sm:divide-x sm:border-0 sm:bg-transparent sm:py-0">
            <div className="px-3 sm:px-0 sm:pr-5">
              <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                Saldo neto
              </p>
              <p
                className={`mt-0.5 text-lg font-bold tracking-tight tabular-nums sm:text-xl ${
                  totals.net < 0 ? 'text-rose-700' : 'text-[#0F172A]'
                }`}
              >
                {totals.net > 0 ? '+' : ''}
                {formatMinutesToHoursMinutes(totals.net)}
              </p>
            </div>
            <div className="px-3 sm:px-5">
              <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                Ganadas
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-emerald-700 sm:text-lg">
                +{formatMinutesToHoursMinutes(totals.earned)}
              </p>
            </div>
            <div className="px-3 sm:px-5">
              <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                Disfrutadas
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-amber-700 sm:text-lg">
                -{formatMinutesToHoursMinutes(totals.used)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openNewForm('earned')}
              className="inline-flex min-h-11 flex-1 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] sm:flex-initial sm:text-sm"
            >
              <Plus className="h-4 w-4 shrink-0" />
              Añadir extras
            </button>
            <button
              type="button"
              onClick={() => openNewForm('used')}
              className="inline-flex min-h-11 flex-1 select-none items-center justify-center whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98] sm:flex-initial sm:text-sm"
            >
              Usar horas libres
            </button>
            {organizations.length > 0 ? (
              <button
                type="button"
                onClick={() => openRequestForm('time_off')}
                className="inline-flex min-h-11 flex-1 select-none items-center justify-center whitespace-nowrap rounded-lg border border-[#1E3A8A]/25 bg-blue-50/70 px-3.5 py-2 text-xs font-semibold text-[#1E3A8A] transition hover:bg-blue-100/70 active:scale-[0.98] sm:flex-initial sm:text-sm"
              >
                Solicitar día libre / cambio
              </button>
            ) : null}
          </div>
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
            {!editingEntry && requestKind !== 'standard' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRequestKind('time_off');
                    handleChangeEntryType('used');
                  }}
                  className={`min-h-10 rounded-xl border text-xs font-semibold transition ${
                    requestKind === 'time_off'
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                  }`}
                >
                  Día libre
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRequestKind('shift_change');
                    handleChangeEntryType('used');
                  }}
                  className={`min-h-10 rounded-xl border text-xs font-semibold transition ${
                    requestKind === 'shift_change'
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]'
                  }`}
                >
                  Cambio de turno
                </button>
              </div>
            ) : null}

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
                  onChange={(e) => handleSelectOrgScope(e.target.value)}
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
                onClick={() => handleChangeEntryType('earned')}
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
                onClick={() => handleChangeEntryType('used')}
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
                  onChange={(e) => {
                    setHoursInput(e.target.value);
                    setManualDurationEdited(true);
                    setExitHelperInfo(null);
                  }}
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
                  onChange={(e) => {
                    setMinutesInput(e.target.value);
                    setManualDurationEdited(true);
                    setExitHelperInfo(null);
                  }}
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-2.5 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
                />
              </div>
            </div>

            {partitionedWorkEvents.sameDayEvents.length > 0 ||
            partitionedWorkEvents.otherRecentEvents.length > 0 ? (
              <div>
                <label htmlFor="ot-event" className="mb-1 block text-xs font-semibold text-stone-700">
                  Turno asociado (opcional)
                </label>
                {partitionedWorkEvents.sameDayEvents.length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {partitionedWorkEvents.sameDayEvents.map((ev) => {
                      const isSelected = eventId === ev.id;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => handleSelectWorkEvent(ev.id)}
                          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-[0.98] ${
                            isSelected
                              ? 'border-[#0F172A] bg-[#0F172A] text-white'
                              : 'border-[#E2E8F0] bg-[#FAF8F5] text-[#0F172A] hover:bg-stone-100'
                          }`}
                        >
                          <span className="max-w-[180px] truncate">{ev.title}</span>
                          <span className="tabular-nums opacity-85">· {ev.timeRangeLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <select
                  id="ot-event"
                  value={eventId}
                  onChange={(e) => handleSelectWorkEvent(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base text-[#1C1917] outline-none focus:border-[#2D6A4F] focus:bg-white"
                >
                  <option value="">Sin turno asociado</option>
                  {partitionedWorkEvents.sameDayEvents.length > 0 ? (
                    <optgroup label="Turnos del día">
                      {partitionedWorkEvents.sameDayEvents.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.optionLabel}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {partitionedWorkEvents.otherRecentEvents.length > 0 ? (
                    <optgroup label="Otros turnos recientes">
                      {partitionedWorkEvents.otherRecentEvents.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.optionLabel}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
                {partitionedWorkEvents.selectedEvent ? (
                  <p className="mt-1.5 text-xs font-medium tabular-nums text-[#475569]">
                    {partitionedWorkEvents.selectedEvent.shortDateLabel} ·{' '}
                    {partitionedWorkEvents.selectedEvent.title} (
                    {partitionedWorkEvents.selectedEvent.startTimeLabel} -{' '}
                    {partitionedWorkEvents.selectedEvent.endTimeLabel})
                  </p>
                ) : null}
              </div>
            ) : null}

            {entryType === 'earned' && partitionedWorkEvents.selectedEvent !== null ? (
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#FAF8F5] p-3.5">
                <p className="text-xs font-semibold text-[#0F172A]">¿A qué hora saliste?</p>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Calcula automáticamente el exceso desde el fin previsto del turno (
                  {partitionedWorkEvents.selectedEvent.endTimeLabel}).
                </p>
                <div className="mt-2.5 flex flex-wrap items-end gap-2">
                  <div className="min-w-[140px] flex-1">
                    <label
                      htmlFor="ot-actual-exit"
                      className="mb-1 block text-xs font-semibold text-stone-700"
                    >
                      Hora real de salida
                    </label>
                    <input
                      id="ot-actual-exit"
                      type="time"
                      value={actualExitTime}
                      onChange={(e) => handleActualExitTimeChange(e.target.value)}
                      className="min-h-11 w-full rounded-xl border border-stone-900/10 bg-white px-3 text-base tabular-nums text-[#1C1917] outline-none focus:border-[#2D6A4F]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleCalculateExitOvertime}
                    className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#0F172A] bg-[#0F172A] px-4 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98]"
                  >
                    Calcular
                  </button>
                </div>
                {exitHelperInfo ? (
                  <p className="mt-2 text-xs font-medium text-emerald-700">{exitHelperInfo}</p>
                ) : null}
                {exitHelperError ? (
                  <p className="mt-2 text-xs font-medium text-amber-800">{exitHelperError}</p>
                ) : null}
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
              className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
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
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
              Historial
            </h2>
            {displayedEntries.length > 0 && statusFilter !== 'voided' ? (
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

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por estado"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(
                  e.target.value as 'all' | 'pending' | 'approved' | 'rejected' | 'voided',
                );
                setSelectedIds([]);
              }}
              className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-base font-medium text-[#0F172A] outline-none focus:border-[#1E3A8A] sm:text-xs"
            >
              <option value="all">Todos</option>
              <option value="pending">Pendientes</option>
              <option value="approved">Aprobadas</option>
              <option value="rejected">Rechazadas</option>
              <option value="voided">Anuladas</option>
            </select>
            <select
              aria-label="Filtrar por mes"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-base font-medium text-[#0F172A] outline-none focus:border-[#1E3A8A] sm:text-xs"
            >
              <option value="">Todos los meses</option>
              {availableMonths.map((month) => {
                const [y, m] = month.split('-').map(Number);
                return (
                  <option key={month} value={month}>
                    {formatMonthYearEs(y, m)}
                  </option>
                );
              })}
            </select>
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
              const isVoided = Boolean(entry.voided_at);
              const requiresVoidReason =
                !isVoided &&
                (entry.organization_id != null || (entry.status != null && entry.status !== 'pending'));
              const effectiveStatus = entry.status ?? 'approved';
              const linkedEvent = entry.event_id ? workEventMap.get(entry.event_id) : null;
              const isSelected = selectedIds.includes(entry.id);
              const isExpanded = expandedIds.includes(entry.id);
              const isVoidingThis = voidingEntryId === entry.id;
              const formattedDate = formatShortDateEs(entry.entry_date);

              return (
                <li
                  key={entry.id}
                  className={`rounded-xl border px-3 py-3 shadow-xs transition ${
                    isVoided
                      ? 'border-slate-200 bg-slate-50 opacity-80'
                      : isSelected
                        ? 'border-[#1E3A8A]/40 bg-slate-50'
                        : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                      {!isVoided ? (
                        <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectOne(entry.id)}
                            aria-label={`Seleccionar registro ${formattedDate}`}
                            className="h-4 w-4 rounded border-slate-300 text-[#0F172A]"
                          />
                        </label>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => toggleExpandOne(entry.id)}
                        aria-expanded={isExpanded}
                        className="min-w-0 flex-1 py-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${
                              isVoided
                                ? 'bg-slate-200 text-slate-600 line-through'
                                : isEarned
                                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                                  : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/80'
                            }`}
                          >
                            {isEarned ? '+' : '-'}
                            {formatMinutesToHoursMinutes(entry.minutes)}
                          </span>
                          <span className="text-xs font-medium tabular-nums text-[#475569]">
                            {formattedDate}
                          </span>
                          {isVoided ? (
                            <span className="inline-flex items-center rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              Anulada
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                effectiveStatus === 'pending'
                                  ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                                  : effectiveStatus === 'rejected'
                                    ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                                    : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                              }`}
                            >
                              {effectiveStatus === 'pending'
                                ? 'Pendiente'
                                : effectiveStatus === 'rejected'
                                  ? 'Rechazada'
                                  : 'Aprobada'}
                            </span>
                          )}
                        </div>
                        {linkedEvent ? (
                          <p className="mt-0.5 text-xs tabular-nums text-[#64748B]">
                            {linkedEvent.title} · {formatTimeInZone(linkedEvent.start_time, timeZone)} -{' '}
                            {formatTimeInZone(linkedEvent.end_time, timeZone)}
                          </p>
                        ) : null}
                        {entry.void_reason ? (
                          <p className="mt-1 text-xs text-slate-600">
                            Motivo de anulación: {entry.void_reason}
                          </p>
                        ) : null}
                        {entry.notes ? (
                          <p
                            className={`mt-1 text-xs text-[#475569] ${
                              isExpanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-1'
                            }`}
                          >
                            {entry.notes}
                          </p>
                        ) : null}
                      </button>
                    </div>

                    {!isVoided ? (
                      <div className="flex items-center gap-0.5">
                        {!requiresVoidReason ? (
                          <button
                            type="button"
                            onClick={() => openEditForm(entry)}
                            aria-label="Editar registro"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 transition hover:bg-stone-100 hover:text-[#1C1917]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        ) : null}
                        {requiresVoidReason ? (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidingEntryId(isVoidingThis ? null : entry.id);
                              setVoidReason('');
                              setFormError(null);
                            }}
                            aria-label="Anular con motivo"
                            title="Anular con motivo"
                            className="inline-flex h-11 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Anular</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDelete(entry)}
                            aria-label="Borrar registro"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-500 transition hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {isVoidingThis ? (
                    <div className="mt-3 space-y-2 rounded-lg border border-rose-200 bg-rose-50/70 p-3">
                      <label
                        htmlFor={`void-reason-${entry.id}`}
                        className="block text-xs font-semibold text-rose-900"
                      >
                        Anular con motivo (mínimo 3 caracteres)
                      </label>
                      <input
                        id={`void-reason-${entry.id}`}
                        type="text"
                        maxLength={300}
                        value={voidReason}
                        onChange={(e) => setVoidReason(e.target.value)}
                        placeholder="Ej: Registro duplicado tras ajuste de cuadrante"
                        className="min-h-11 w-full rounded-lg border border-rose-200 bg-white px-3 text-base text-[#0F172A] outline-none focus:border-rose-500 sm:text-sm"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={voidBusy}
                          onClick={() => handleVoidConfirm(entry)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-rose-700 px-3 text-xs font-semibold text-white transition hover:bg-rose-800 disabled:opacity-60"
                        >
                          {voidBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          Confirmar anulación
                        </button>
                        <button
                          type="button"
                          disabled={voidBusy}
                          onClick={() => {
                            setVoidingEntryId(null);
                            setVoidReason('');
                          }}
                          className="inline-flex min-h-10 items-center rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
            </ul>
            {remainingCount > 0 ? (
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 text-xs font-semibold text-[#0F172A] shadow-xs transition hover:bg-[#F8FAFC] disabled:opacity-60"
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
        managedOrganizations={organizations.filter(
          (o) => o.role === 'owner' || o.role === 'manager',
        )}
      />
    </section>
  );
}
