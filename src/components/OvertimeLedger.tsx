'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { resolveActiveOrganization } from '@/lib/services/organizationService';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { OvertimeEntryModal, type OvertimeModalDraft } from '@/components/overtime/OvertimeEntryModal';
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
import {
  buildOvertimeCsv,
  computeOvertimeCompensationSummary,
  computeOvertimeSummary,
  estimateGrossPayCents,
  formatPayrollPeriodLabel,
  resolvePayrollPeriodKey,
  selectDefaultTodayWorkEvent,
  type OvertimeCompensationSummary,
  type OvertimeQuickAction,
  type OvertimeSummary,
  type WorkEventOption,
} from '@/lib/services/overtimeService';
import {
  isMissingSchemaError,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import {
  overtimePayrollVerifySchema,
  payrollSettingsSchema,
} from '@/lib/validation/overtime';
import type { HolidayBalanceLoadResult } from '@/lib/services/holidayBalanceService';

type OvertimeRow = Database['public']['Tables']['overtime_entries']['Row'];

interface OvertimeLedgerProps {
  userId: string;
  timeZone: string;
  entries: OvertimeRow[];
  initialTotalCount?: number;
  initialSummary?: OvertimeSummary;
  initialCompensationSummary?: OvertimeCompensationSummary;
  initialMonthlySummaries?: Record<string, OvertimeSummary>;
  initialPayrollCutoffDay?: number;
  initialHourlyRateCents?: number | null;
  workEvents: WorkEventOption[];
  openNewOnLoad: boolean;
  openRequestOnLoad?: boolean;
  quickActionOnLoad?: OvertimeQuickAction;
  initialCutoffReview?: boolean;
  organizations?: OrganizationWithRole[];
  activeOrgId?: string | null;
  clockEntries?: TimeClockEntryRow[];
  holidayBalance?: HolidayBalanceLoadResult | null;
}

const UNDO_TIMEOUT_MS = 6000;
const OVERTIME_PAGE_SIZE = 30;

export function OvertimeLedger({
  userId,
  timeZone,
  entries,
  initialTotalCount,
  initialSummary,
  initialCompensationSummary,
  initialMonthlySummaries,
  initialPayrollCutoffDay = 1,
  initialHourlyRateCents = null,
  workEvents,
  openNewOnLoad,
  openRequestOnLoad = false,
  quickActionOnLoad = null,
  initialCutoffReview = false,
  organizations = [],
  activeOrgId = null,
  clockEntries = [],
  holidayBalance = null,
}: OvertimeLedgerProps) {
  const router = useRouter();
  const todayStr = useMemo(() => getLocalDateParts(new Date(), timeZone).dateStr, [timeZone]);
  const defaultRequestOrgId = resolveActiveOrganization(organizations, activeOrgId)?.id ?? '';

  const [formOpen, setFormOpen] = useState(openNewOnLoad);
  const [modalDraft, setModalDraft] = useState<OvertimeModalDraft | null>(() => {
    if (!openNewOnLoad) return null;
    if (openRequestOnLoad) {
      return {
        draftKey: 'initial',
        editingEntry: null,
        entryType: 'used',
        requestKind: 'time_off',
        entryDate: todayStr,
        hoursInput: '8',
        minutesInput: '0',
        eventId: '',
        selectedOrgId: defaultRequestOrgId,
        notes: '',
      };
    }

    const defaultShift = selectDefaultTodayWorkEvent({
      workEvents,
      todayStr,
      timeZone,
    });
    const defaultOrgId =
      defaultShift && organizations.some((o) => o.id === defaultShift.organization_id)
        ? (defaultShift.organization_id ?? '')
        : '';

    return {
      draftKey: 'initial',
      editingEntry: null,
      entryType: 'earned',
      requestKind: 'standard',
      entryDate: todayStr,
      hoursInput: '0',
      minutesInput: '30',
      eventId: defaultShift?.id ?? '',
      selectedOrgId: defaultOrgId,
      notes: '',
      initialQuickNow: quickActionOnLoad === 'now',
    };
  });
  const [importOpen, setImportOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const draftSeqRef = useRef(0);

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
  const activeCutoffPeriodKey = useMemo(
    () => resolvePayrollPeriodKey(todayStr, initialPayrollCutoffDay),
    [todayStr, initialPayrollCutoffDay],
  );
  const [monthFilter, setMonthFilter] = useState(() =>
    initialCutoffReview ? (resolvePayrollPeriodKey(todayStr, initialPayrollCutoffDay) ?? '') : '',
  );
  const [verifyingCutoffPeriod, setVerifyingCutoffPeriod] = useState(false);
  const [voidingEntryId, setVoidingEntryId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [extraEntries, setExtraEntries] = useState<OvertimeRow[]>([]);
  const [prevEntriesRef, setPrevEntriesRef] = useState(entries);
  const [loadingMore, setLoadingMore] = useState(false);
  const [payrollCutoffDay, setPayrollCutoffDay] = useState(initialPayrollCutoffDay);
  const [hourlyRateCents, setHourlyRateCents] = useState<number | null>(initialHourlyRateCents);
  const [payrollSettingsOpen, setPayrollSettingsOpen] = useState(false);
  const [cutoffInput, setCutoffInput] = useState(String(initialPayrollCutoffDay));
  const [rateInput, setRateInput] = useState(
    initialHourlyRateCents != null ? (initialHourlyRateCents / 100).toFixed(2) : '',
  );
  const [savingPayrollSettings, setSavingPayrollSettings] = useState(false);
  const [payrollSettingsNotice, setPayrollSettingsNotice] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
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
      if (monthFilter) {
        const periodKey = resolvePayrollPeriodKey(entry.entry_date, payrollCutoffDay);
        if (periodKey !== monthFilter) return false;
      }
      const isVoided = Boolean(entry.voided_at);
      if (statusFilter === 'voided') return isVoided;
      if (isVoided) return false;
      if (statusFilter === 'all') return true;
      const effectiveStatus = entry.status ?? 'approved';
      return effectiveStatus === statusFilter;
    });
  }, [entries, extraEntries, monthFilter, statusFilter, payrollCutoffDay]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>(Object.keys(initialMonthlySummaries ?? {}));
    for (const entry of [...entries, ...extraEntries]) {
      const periodKey = resolvePayrollPeriodKey(entry.entry_date, payrollCutoffDay);
      if (periodKey) months.add(periodKey);
    }
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [entries, extraEntries, initialMonthlySummaries, payrollCutoffDay]);

  const filteredMonthTotals = useMemo(() => {
    if (!monthFilter || !initialMonthlySummaries) return null;
    const summary = initialMonthlySummaries[monthFilter] ?? {
      earnedMinutes: 0,
      usedMinutes: 0,
      netMinutes: 0,
    };
    return {
      earned: summary.earnedMinutes,
      used: summary.usedMinutes,
      net: summary.netMinutes,
    };
  }, [monthFilter, initialMonthlySummaries]);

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

  const compensationSummary = useMemo(
    () =>
      initialCompensationSummary ??
      computeOvertimeCompensationSummary([...entries, ...extraEntries]),
    [entries, extraEntries, initialCompensationSummary],
  );

  const estimatedGrossCents = useMemo(
    () => estimateGrossPayCents(compensationSummary.earnedPaidMinutes, hourlyRateCents),
    [compensationSummary.earnedPaidMinutes, hourlyRateCents],
  );

  const workEventMap = useMemo(() => {
    const map = new Map<string, WorkEventOption>();
    for (const ev of workEvents) {
      map.set(ev.id, ev);
    }
    return map;
  }, [workEvents]);

  function openNewForm(defaultType: OvertimeEntryType = 'earned') {
    draftSeqRef.current += 1;
    setActionError(null);
    const defaultShift =
      defaultType === 'earned'
        ? selectDefaultTodayWorkEvent({
            workEvents,
            todayStr,
            timeZone,
          })
        : null;
    const defaultOrgId =
      defaultShift && organizations.some((o) => o.id === defaultShift.organization_id)
        ? (defaultShift.organization_id ?? '')
        : '';
    setModalDraft({
      draftKey: `new-${defaultType}-${draftSeqRef.current}`,
      editingEntry: null,
      entryType: defaultType,
      requestKind: 'standard',
      entryDate: todayStr,
      hoursInput: '0',
      minutesInput: '30',
      eventId: defaultShift?.id ?? '',
      selectedOrgId: defaultOrgId,
      notes: '',
    });
    setFormOpen(true);
  }

  function openRequestForm(kind: 'time_off' | 'shift_change' = 'time_off') {
    draftSeqRef.current += 1;
    setActionError(null);
    setModalDraft({
      draftKey: `req-${kind}-${draftSeqRef.current}`,
      editingEntry: null,
      entryType: 'used',
      requestKind: kind,
      entryDate: todayStr,
      hoursInput: kind === 'time_off' ? '8' : '0',
      minutesInput: kind === 'time_off' ? '0' : '30',
      eventId: '',
      selectedOrgId: defaultRequestOrgId,
      notes: '',
    });
    setFormOpen(true);
  }

  function openEditForm(entry: OvertimeRow) {
    draftSeqRef.current += 1;
    setActionError(null);
    setModalDraft({
      draftKey: `edit-${entry.id}-${draftSeqRef.current}`,
      editingEntry: entry,
      entryType: entry.entry_type,
      requestKind: 'standard',
      entryDate: entry.entry_date,
      hoursInput: String(Math.floor(entry.minutes / 60)),
      minutesInput: String(entry.minutes % 60),
      eventId: entry.event_id ?? '',
      selectedOrgId: entry.organization_id ?? '',
      notes: entry.notes ?? '',
    });
    setFormOpen(true);
  }

  async function handleDelete(entry: OvertimeRow) {
    setActionError(null);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('overtime_entries')
        .delete()
        .eq('id', entry.id)
        .eq('user_id', userId);

      if (error) {
        setActionError('No se pudo borrar el registro.');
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
      setActionError('Error de conexión al borrar el registro.');
    }
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    setActionError(null);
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
        setActionError('No se pudieron borrar los registros seleccionados.');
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
      setActionError('Error de conexión al borrar los registros seleccionados.');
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
    setActionError(null);
    setVoidBusy(true);
    try {
      const supabase = createClient();
      const result = await voidOvertimeEntry(supabase, {
        entryId: entry.id,
        reason: voidReason,
      });

      if (!result.ok) {
        setActionError(result.error);
        return;
      }

      setVoidingEntryId(null);
      setVoidReason('');
      router.refresh();
    } catch {
      setActionError('Error de conexión al anular el registro.');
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
          'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, compensation_mode, minutes, notes, status, voided_at, voided_by, void_reason, payroll_verified, payroll_verified_at, created_at',
        )
        .eq('user_id', userId)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(fromIdx, toIdx);

      let data = res.data;
      if (res.error && isMissingSchemaError(res.error)) {
        const pre024Res = await supabase
          .from('overtime_entries')
          .select(
            'id, user_id, organization_id, employee_id, event_id, entry_date, entry_type, minutes, notes, status, voided_at, voided_by, void_reason, created_at',
          )
          .eq('user_id', userId)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(fromIdx, toIdx);
        if (pre024Res.error) {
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
        } else {
          data = pre024Res.data as typeof data;
        }
      } else if (res.error) {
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

  async function handleTogglePayrollVerified(entry: OvertimeRow) {
    if (Boolean(entry.voided_at) || entry.status === 'rejected') return;
    const nextVal = entry.payroll_verified !== true;
    const parsed = overtimePayrollVerifySchema.safeParse({
      entryId: entry.id,
      payroll_verified: nextVal,
    });
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'No se pudo validar el apunte.');
      return;
    }

    setActionError(null);
    setVerifyingId(entry.id);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('overtime_entries')
        .update({
          payroll_verified: parsed.data.payroll_verified,
          payroll_verified_at: parsed.data.payroll_verified ? new Date().toISOString() : null,
        })
        .eq('id', parsed.data.entryId)
        .eq('user_id', userId);

      if (error) {
        if (isMissingSchemaError(error)) {
          setActionError(
            'La verificación en nómina requiere aplicar la migración 024 en la base de datos.',
          );
        } else {
          setActionError(
            'No se pudo actualizar la verificación en nómina (puede requerir permisos de mando si la entrada ya está aprobada en empresa).',
          );
        }
        return;
      }

      router.refresh();
    } catch {
      setActionError('Error de conexión al actualizar la verificación en nómina.');
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleSavePayrollSettings() {
    setActionError(null);
    setPayrollSettingsNotice(null);

    const parsedCutoff = Number(cutoffInput.trim());
    const trimmedRate = rateInput.trim().replace(',', '.');
    let rateCents: number | null = null;
    if (trimmedRate !== '') {
      const parsedRate = Number(trimmedRate);
      if (!Number.isFinite(parsedRate) || parsedRate < 0) {
        setActionError('Introduce una tarifa por hora válida (ej. 12.50).');
        return;
      }
      rateCents = Math.round(parsedRate * 100);
    }

    const parsed = payrollSettingsSchema.safeParse({
      payroll_cutoff_day: Number.isFinite(parsedCutoff) ? Math.trunc(parsedCutoff) : 0,
      overtime_hourly_rate_cents: rateCents,
    });
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'Revisa los ajustes de nómina.');
      return;
    }

    setSavingPayrollSettings(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('user_settings')
        .update({
          payroll_cutoff_day: parsed.data.payroll_cutoff_day,
          overtime_hourly_rate_cents: parsed.data.overtime_hourly_rate_cents,
        })
        .eq('user_id', userId);

      if (error) {
        if (isMissingSchemaError(error)) {
          setPayrollSettingsNotice(
            'Ajustes guardados solo en esta sesión: aplica la migración 024 para persistirlos.',
          );
          setPayrollCutoffDay(parsed.data.payroll_cutoff_day);
          setHourlyRateCents(parsed.data.overtime_hourly_rate_cents);
        } else {
          setActionError('No se pudieron guardar los ajustes de corte de nómina.');
        }
        return;
      }

      setPayrollCutoffDay(parsed.data.payroll_cutoff_day);
      setHourlyRateCents(parsed.data.overtime_hourly_rate_cents);
      setPayrollSettingsNotice('Ajustes de nómina guardados.');
      router.refresh();
    } catch {
      setActionError('Error de conexión al guardar los ajustes de nómina.');
    } finally {
      setSavingPayrollSettings(false);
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
      setActionError('No se pudo copiar el resumen al portapapeles.');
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

  const hasValidHolidayBalance = Boolean(
    holidayBalance && !holidayBalance.schemaPending && !holidayBalance.error,
  );
  const cutoffPendingEntries = useMemo(() => {
    const targetPeriod = monthFilter || activeCutoffPeriodKey;
    return entries.filter(
      (entry) =>
        !entry.voided_at &&
        entry.status !== 'rejected' &&
        entry.payroll_verified !== true &&
        resolvePayrollPeriodKey(entry.entry_date, payrollCutoffDay) === targetPeriod,
    );
  }, [entries, monthFilter, activeCutoffPeriodKey, payrollCutoffDay]);

  async function handleVerifyCutoffPeriod() {
    if (cutoffPendingEntries.length === 0 || verifyingCutoffPeriod) return;
    setVerifyingCutoffPeriod(true);
    const supabase = createClient();
    const ids = cutoffPendingEntries.map((entry) => entry.id);
    const verifiedAt = new Date().toISOString();
    const { error: verifyError } = await supabase
      .from('overtime_entries')
      .update({
        payroll_verified: true,
        payroll_verified_at: verifiedAt,
      })
      .in('id', ids)
      .eq('user_id', userId);
    setVerifyingCutoffPeriod(false);
    if (!verifyError) {
      router.refresh();
    }
  }

  const canExportPdf = entries.some((e) => !e.voided_at) || hasValidHolidayBalance;

  async function handleExportPdf() {
    const activeEntries = entries.filter((e) => !e.voided_at);
    if (activeEntries.length === 0 && !hasValidHolidayBalance) return;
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
        holidayBalance,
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
          {entries.length > 0 || hasValidHolidayBalance ? (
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
                  {canExportPdf ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleExportPdf}
                      className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <FileText className="h-4 w-4 text-[#1E3A8A]" />
                      Exportar PDF
                    </button>
                  ) : null}
                  {entries.length > 0 ? (
                    <>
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
                    </>
                  ) : null}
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

      {initialCutoffReview ? (
        <div
          data-testid="payroll-cutoff-review-banner"
          className="rounded-xl border border-amber-200 bg-amber-50/90 p-4 shadow-xs"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-amber-950">
                Revisión de cierre mensual ({monthFilter || activeCutoffPeriodKey})
              </h2>
              <p className="mt-0.5 text-xs text-amber-900">
                {cutoffPendingEntries.length === 0
                  ? 'Todos los registros activos de este periodo están verificados en nómina.'
                  : cutoffPendingEntries.length === 1
                    ? 'Tienes 1 registro pendiente de verificar en este periodo.'
                    : `Tienes ${cutoffPendingEntries.length} registros pendientes de verificar en este periodo.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {cutoffPendingEntries.length > 0 ? (
                <button
                  type="button"
                  disabled={verifyingCutoffPeriod}
                  onClick={handleVerifyCutoffPeriod}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-800 disabled:opacity-50"
                >
                  {verifyingCutoffPeriod ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Marcar periodo como verificado
                </button>
              ) : null}
              {canExportPdf ? (
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-950 transition hover:bg-amber-100"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Exportar PDF del periodo
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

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
          <div className="grid grid-cols-2 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] sm:flex sm:items-center sm:gap-5 sm:divide-x sm:divide-y-0 sm:border-0 sm:bg-transparent sm:py-0">
            <div className="col-span-2 px-3 py-2.5 sm:col-span-1 sm:px-0 sm:py-0 sm:pr-5">
              <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                Saldo neto
              </p>
              <p
                className={`mt-0.5 whitespace-nowrap text-lg font-bold tracking-tight tabular-nums sm:text-xl ${
                  totals.net < 0 ? 'text-rose-700' : 'text-[#0F172A]'
                }`}
              >
                {totals.net > 0 ? '+' : ''}
                {formatMinutesToHoursMinutes(totals.net)}
              </p>
            </div>
            <div className="border-r border-[#E2E8F0] px-3 py-2.5 sm:border-r-0 sm:px-5 sm:py-0">
              <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                Ganadas
              </p>
              <p className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums text-emerald-700 sm:text-lg">
                +{formatMinutesToHoursMinutes(totals.earned)}
              </p>
            </div>
            <div className="px-3 py-2.5 sm:px-5 sm:py-0">
              <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                Disfrutadas
              </p>
              <p className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums text-amber-700 sm:text-lg">
                -{formatMinutesToHoursMinutes(totals.used)}
              </p>
            </div>
          </div>
          {filteredMonthTotals ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200/80 bg-blue-50/60 px-3 py-2 text-xs text-[#1E3A8A]">
              <span className="font-semibold">
                Mes seleccionado (
                {(() => {
                  const [y, m] = monthFilter.split('-').map(Number);
                  return formatMonthYearEs(y, m);
                })()}
                ):
              </span>
              <span className="flex flex-wrap items-center gap-3 tabular-nums">
                <span className="font-bold">
                  Neto: {filteredMonthTotals.net > 0 ? '+' : ''}
                  {formatMinutesToHoursMinutes(filteredMonthTotals.net)}
                </span>
                <span className="text-emerald-700">
                  +{formatMinutesToHoursMinutes(filteredMonthTotals.earned)}
                </span>
                <span className="text-amber-700">
                  -{formatMinutesToHoursMinutes(filteredMonthTotals.used)}
                </span>
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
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
            <button
              type="button"
              onClick={() => {
                setPayrollSettingsOpen((prev) => !prev);
                setPayrollSettingsNotice(null);
              }}
              aria-expanded={payrollSettingsOpen}
              className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#475569] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Corte nómina</span>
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

        {/* Desglose de compensación: bolsa recuperable vs abonadas en nómina */}
        <div className="mt-3 grid grid-cols-1 gap-2 border-t border-[#E2E8F0] pt-3 sm:grid-cols-3">
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
            <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
              Bolsa recuperable
            </p>
            <p
              className={`mt-0.5 text-sm font-bold tabular-nums ${
                compensationSummary.recoverableNetMinutes < 0
                  ? 'text-rose-700'
                  : 'text-[#0F172A]'
              }`}
            >
              {compensationSummary.recoverableNetMinutes > 0 ? '+' : ''}
              {formatMinutesToHoursMinutes(compensationSummary.recoverableNetMinutes)}
            </p>
          </div>
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
            <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
              Horas abonadas
            </p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-[#1E3A8A]">
              {formatMinutesToHoursMinutes(compensationSummary.earnedPaidMinutes)}
              <span className="ml-2 text-[11px] font-medium text-[#64748B]">
                ({formatMinutesToHoursMinutes(compensationSummary.verifiedPaidMinutes)} verif. ·{' '}
                {formatMinutesToHoursMinutes(compensationSummary.unverifiedPaidMinutes)} pend.)
              </span>
            </p>
          </div>
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
            <p className="text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
              Importe bruto orientativo
            </p>
            <p className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
              {estimatedGrossCents !== null
                ? new Intl.NumberFormat('es-ES', {
                    style: 'currency',
                    currency: 'EUR',
                  }).format(estimatedGrossCents / 100)
                : 'Sin tarifa'}
            </p>
          </div>
        </div>

        {payrollSettingsOpen ? (
          <div className="mt-3 rounded-lg border border-[#E2E8F0] bg-[#FAF8F5] p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
              <div>
                <label
                  htmlFor="ot-payroll-cutoff-day"
                  className="mb-1 block text-xs font-semibold text-[#334155]"
                >
                  Día de corte de nómina (1-28)
                </label>
                <input
                  id="ot-payroll-cutoff-day"
                  type="number"
                  min={1}
                  max={28}
                  value={cutoffInput}
                  onChange={(e) => setCutoffInput(e.target.value)}
                  className="min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A]"
                />
              </div>
              <div>
                <label
                  htmlFor="ot-hourly-rate"
                  className="mb-1 block text-xs font-semibold text-[#334155]"
                >
                  Tarifa bruta orientativa (€/h)
                </label>
                <input
                  id="ot-hourly-rate"
                  type="number"
                  min={0}
                  max={10000}
                  step="0.01"
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  placeholder="Opcional"
                  className="min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A]"
                />
              </div>
              <button
                type="button"
                disabled={savingPayrollSettings}
                onClick={handleSavePayrollSettings}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
              >
                {savingPayrollSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Guardar ajustes
              </button>
            </div>
            {payrollSettingsNotice ? (
              <p className="mt-2 text-xs font-medium text-[#1E3A8A]">{payrollSettingsNotice}</p>
            ) : null}
          </div>
        ) : null}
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
      <OvertimeEntryModal
        open={formOpen}
        draft={modalDraft}
        onClose={() => {
          setFormOpen(false);
          setModalDraft(null);
        }}
        userId={userId}
        timeZone={timeZone}
        workEvents={workEvents}
        organizations={organizations}
      />

      {actionError ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {actionError}
        </div>
      ) : null}

      {/* Historial */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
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

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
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
              {availableMonths.map((month) => (
                <option key={month} value={month}>
                  {formatPayrollPeriodLabel(month, payrollCutoffDay)}
                </option>
              ))}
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
                          {isEarned && entry.compensation_mode === 'paid' ? (
                            <span className="inline-flex items-center rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1E3A8A] ring-1 ring-blue-200">
                              Abonada
                            </span>
                          ) : null}
                          {!isVoided &&
                          effectiveStatus !== 'rejected' &&
                          isEarned &&
                          entry.compensation_mode === 'paid' ? (
                            <button
                              type="button"
                              disabled={verifyingId === entry.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleTogglePayrollVerified(entry);
                              }}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                                entry.payroll_verified === true
                                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100'
                                  : 'bg-slate-100 text-slate-700 ring-1 ring-slate-200 hover:bg-slate-200'
                              }`}
                            >
                              {verifyingId === entry.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3 w-3" />
                              )}
                              {entry.payroll_verified === true
                                ? 'Verificado en nómina'
                                : 'Marcar verificada'}
                            </button>
                          ) : null}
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
                              setActionError(null);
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
                      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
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
