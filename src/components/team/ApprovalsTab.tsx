'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  Clock,
  Download,
  FileText,
  Loader2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { exportOvertimePdf } from '@/lib/export/pdfReport';
import {
  classifyApprovalRequest,
  filterApprovalsForActor,
  type ApprovalRequestKind,
  type MemberWithProfile,
} from '@/lib/services/hrService';
import type { DepartmentRow, OvertimeEntryRow } from '@/lib/services/organizationService';
import { buildOvertimeCsv, reviewOvertimeWithAudit } from '@/lib/services/overtimeService';
import { adjustApprovalSchema, rejectApprovalSchema } from '@/lib/validation/hr';
import { formatMinutesToHoursMinutes, formatShortDateEs } from '@/lib/time';
import {
  resolveShiftSwapApprovalRequest,
  type ShiftSwapRequestRow,
} from '@/lib/services/shiftSwapService';
import type { OrganizationRole } from '@/types/database';

interface ApprovalsTabProps {
  organizationId: string;
  organizationName: string;
  actorId: string;
  actorRole: OrganizationRole;
  actorDepartmentId: string | null;
  overtimeEntries: OvertimeEntryRow[];
  members: MemberWithProfile[];
  departments: DepartmentRow[];
  shiftSwaps?: ShiftSwapRequestRow[];
  swapEventsById?: Record<string, { id: string; title: string; start_time: string; end_time: string }>;
  swapsSchemaPending?: boolean;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

type KindFilter = 'all' | ApprovalRequestKind;

const KIND_LABELS: Record<ApprovalRequestKind, string> = {
  overtime: 'Horas extras',
  time_off: 'Día libre',
  shift_change: 'Cambio de turno',
};

const KIND_BADGE_CLASSES: Record<ApprovalRequestKind, string> = {
  overtime: 'bg-blue-50 text-brand-primary ring-1 ring-blue-200',
  time_off: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  shift_change: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
};

export function ApprovalsTab({
  organizationId,
  organizationName,
  actorId,
  actorRole,
  actorDepartmentId,
  overtimeEntries,
  members,
  departments,
  shiftSwaps = [],
  swapEventsById = {},
  swapsSchemaPending = false,
  onNotice,
  onError,
}: ApprovalsTabProps) {
  const router = useRouter();
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Acción inline activa por solicitud
  const [activeAction, setActiveAction] = useState<{
    entryId: string;
    mode: 'reject' | 'adjust';
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [adjustHours, setAdjustHours] = useState('0');
  const [adjustMins, setAdjustMins] = useState('0');
  const [adjustReason, setAdjustReason] = useState('');

  const memberByUserId = useMemo(() => {
    const map = new Map<string, MemberWithProfile>();
    for (const m of members) map.set(m.user_id, m);
    return map;
  }, [members]);

  const memberDeptByUserId = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of members) map.set(m.user_id, m.department_id ?? null);
    return map;
  }, [members]);

  const deptNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments) map.set(d.id, d.name);
    return map;
  }, [departments]);

  const scopedEntries = useMemo(
    () =>
      filterApprovalsForActor({
        entries: overtimeEntries,
        memberDeptByUserId,
        actorRole,
        actorDepartmentId,
      }),
    [overtimeEntries, memberDeptByUserId, actorRole, actorDepartmentId],
  );

  const pendingAll = useMemo(
    () => scopedEntries.filter((e) => e.status === 'pending'),
    [scopedEntries],
  );

  const counts = useMemo(() => {
    const c = { all: pendingAll.length, overtime: 0, time_off: 0, shift_change: 0 };
    for (const entry of pendingAll) {
      c[classifyApprovalRequest(entry)] += 1;
    }
    return c;
  }, [pendingAll]);

  const filteredPending = useMemo(
    () =>
      kindFilter === 'all'
        ? pendingAll
        : pendingAll.filter((e) => classifyApprovalRequest(e) === kindFilter),
    [pendingAll, kindFilter],
  );

  const filteredReviewed = useMemo(() => {
    const reviewed = scopedEntries.filter((e) => e.status !== 'pending');
    return kindFilter === 'all'
      ? reviewed
      : reviewed.filter((e) => classifyApprovalRequest(e) === kindFilter);
  }, [scopedEntries, kindFilter]);

  function openReject(entryId: string) {
    setActiveAction({ entryId, mode: 'reject' });
    setRejectReason('');
  }

  function openAdjust(entry: OvertimeEntryRow) {
    setActiveAction({ entryId: entry.id, mode: 'adjust' });
    setAdjustHours(String(Math.floor(entry.minutes / 60)));
    setAdjustMins(String(entry.minutes % 60));
    setAdjustReason('');
  }

  async function handleApprove(entry: OvertimeEntryRow) {
    setBusyId(entry.id);
    try {
      const supabase = createClient();
      const res = await reviewOvertimeWithAudit(supabase, {
        entryId: entry.id,
        organizationId,
        status: 'approved',
        reviewerId: actorId,
        existingNotes: entry.notes,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setActiveAction(null);
      onNotice('Solicitud aprobada.');
      router.refresh();
    } catch {
      onError('Error de conexión al aprobar la solicitud.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReject(entry: OvertimeEntryRow) {
    const parsed = rejectApprovalSchema.safeParse({ reason: rejectReason });
    if (!parsed.success) {
      onError(parsed.error.issues[0]?.message ?? 'Indica un motivo válido.');
      return;
    }

    setBusyId(entry.id);
    try {
      const supabase = createClient();
      const res = await reviewOvertimeWithAudit(supabase, {
        entryId: entry.id,
        organizationId,
        status: 'rejected',
        reviewerId: actorId,
        reason: parsed.data.reason,
        existingNotes: entry.notes,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setActiveAction(null);
      setRejectReason('');
      onNotice('Solicitud rechazada con motivo registrado.');
      router.refresh();
    } catch {
      onError('Error de conexión al rechazar la solicitud.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmAdjust(entry: OvertimeEntryRow) {
    const parsed = adjustApprovalSchema.safeParse({
      hours: Number(adjustHours),
      mins: Number(adjustMins),
      reason: adjustReason,
    });
    if (!parsed.success) {
      onError(parsed.error.issues[0]?.message ?? 'La duración ajustada no es válida.');
      return;
    }

    const adjustedMinutes = parsed.data.hours * 60 + parsed.data.mins;
    setBusyId(entry.id);
    try {
      const supabase = createClient();
      const res = await reviewOvertimeWithAudit(supabase, {
        entryId: entry.id,
        organizationId,
        status: 'approved',
        reviewerId: actorId,
        adjustedMinutes,
        previousMinutes: entry.minutes,
        reason: parsed.data.reason,
        existingNotes: entry.notes,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setActiveAction(null);
      setAdjustReason('');
      onNotice(`Solicitud ajustada a ${formatMinutesToHoursMinutes(adjustedMinutes)} y aprobada.`);
      router.refresh();
    } catch {
      onError('Error de conexión al ajustar la solicitud.');
    } finally {
      setBusyId(null);
    }
  }

  function handleExportCsv() {
    if (scopedEntries.length === 0) return;
    const csv = buildOvertimeCsv(scopedEntries);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const todayStr = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `horas-equipo-${todayStr}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleExportPdf() {
    if (scopedEntries.length === 0) return;
    setExportingPdf(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      await exportOvertimePdf({
        title: `Daybook · Aprobaciones de ${organizationName}`,
        subtitle: `Informe filtrado (${scopedEntries.length} registros)`,
        fileName: `horas-equipo-${todayStr}.pdf`,
        entries: scopedEntries,
      });
    } finally {
      setExportingPdf(false);
    }
  }

  const filterChips: Array<{ id: KindFilter; label: string; count: number }> = [
    { id: 'all', label: 'Todas', count: counts.all },
    { id: 'overtime', label: 'Horas extras', count: counts.overtime },
    { id: 'time_off', label: 'Días libres', count: counts.time_off },
    { id: 'shift_change', label: 'Cambios de turno', count: counts.shift_change },
  ];

  return (
    <div className="space-y-4">
      {swapsSchemaPending ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          Para gestionar aprobaciones de cambios de turno, aplica la migración 027_shift_swaps.sql en Supabase.
        </div>
      ) : null}

      {shiftSwaps.some((s) => s.status === 'pending_approval') ? (
        <section className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">
            Cambios de turno pendientes de aprobación
          </h3>
          <ul className="mt-3 space-y-2.5">
            {shiftSwaps
              .filter((s) => s.status === 'pending_approval')
              .map((swap) => {
                const reqMember = members.find((m) => m.user_id === swap.requester_user_id);
                const tgtMember = members.find((m) => m.user_id === swap.target_user_id);
                const reqEvent = swapEventsById[swap.requester_event_id];
                const tgtEvent = swap.target_event_id ? swapEventsById[swap.target_event_id] : null;
                return (
                  <li
                    key={swap.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-subtle px-3.5 py-2.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-900">
                        {reqMember?.full_name ?? 'Empleado'} →{' '}
                        {tgtMember?.full_name ?? 'Compañero'}
                      </p>
                      <p className="text-slate-600">
                        Turno: {reqEvent ? `${reqEvent.start_time.slice(0, 10)} · ${reqEvent.title}` : swap.requester_event_id}
                        {tgtEvent ? ` ⇄ ${tgtEvent.start_time.slice(0, 10)} · ${tgtEvent.title}` : ' (cesión directa)'}
                      </p>
                      {swap.note ? <p className="text-slate-500">Nota: {swap.note}</p> : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === swap.id}
                        onClick={async () => {
                          setBusyId(swap.id);
                          const res = await resolveShiftSwapApprovalRequest(createClient(), {
                            swapId: swap.id,
                            approve: true,
                          });
                          setBusyId(null);
                          if (res.ok) {
                            onNotice('Cambio de turno aprobado y aplicado.');
                            router.refresh();
                          } else {
                            onError(res.error);
                          }
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Aprobar cambio
                      </button>
                      <button
                        type="button"
                        disabled={busyId === swap.id}
                        onClick={async () => {
                          setBusyId(swap.id);
                          const res = await resolveShiftSwapApprovalRequest(createClient(), {
                            swapId: swap.id,
                            approve: false,
                          });
                          setBusyId(null);
                          if (res.ok) {
                            onNotice('Cambio de turno rechazado.');
                            router.refresh();
                          } else {
                            onError(res.error);
                          }
                        }}
                        className="rounded-lg border border-rose-200 px-3 py-1.5 font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        Rechazar cambio
                      </button>
                    </div>
                  </li>
                );
              })}
          </ul>
        </section>
      ) : null}

      {/* Barra de filtros por tipo + exportación */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterChips.map((chip) => {
            const active = kindFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setKindFilter(chip.id)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                  active
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-border-subtle bg-surface-card text-slate-600 hover:bg-surface-muted'
                }`}
              >
                <span>{chip.label}</span>
                <span
                  className={`tabular-nums ${
                    active ? 'text-slate-300' : 'text-ink-subtle'
                  }`}
                >
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>

        {scopedEntries.length > 0 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs font-semibold text-slate-700 hover:bg-surface-muted"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleExportPdf}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs font-semibold text-slate-700 hover:bg-surface-muted disabled:opacity-50"
            >
              {exportingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileText className="h-3.5 w-3.5" />
              )}
              PDF
            </button>
          </div>
        ) : null}
      </div>

      {/* Solicitudes pendientes */}
      {filteredPending.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-subtle bg-surface-card px-4 py-8 text-center text-sm text-ink-subtle">
          No hay solicitudes pendientes para este filtro.
        </div>
      ) : (
        <ul className="space-y-3">
          {filteredPending.map((entry) => {
            const kind = classifyApprovalRequest(entry);
            const member = memberByUserId.get(entry.user_id);
            const memberName = member?.full_name ?? 'Empleado';
            const deptName = member?.department_id
              ? (deptNameById.get(member.department_id) ?? 'Cocina')
              : 'Cocina';
            const isEarned = entry.entry_type === 'earned';
            const isBusy = busyId === entry.id;
            const actionMode =
              activeAction?.entryId === entry.id ? activeAction.mode : null;

            return (
              <li
                key={entry.id}
                className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-bold text-ink">
                        {memberName}
                      </span>
                      <span className="text-xs text-ink-subtle">{deptName}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${KIND_BADGE_CLASSES[kind]}`}
                      >
                        {KIND_LABELS[kind]}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${
                          isEarned
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
                            : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/70'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {isEarned ? '+' : '-'}
                        {formatMinutesToHoursMinutes(entry.minutes)}
                      </span>
                      <span className="text-xs tabular-nums text-ink-subtle">
                        {formatShortDateEs(entry.entry_date)}
                      </span>
                    </div>
                    {entry.notes ? (
                      <p className="pt-0.5 whitespace-pre-line text-sm text-slate-700">
                        {entry.notes}
                      </p>
                    ) : null}
                  </div>
                </div>

                {/* Botones principales */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleApprove(entry)}
                    className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg bg-[#0F172A] px-2.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50 sm:text-sm"
                  >
                    {isBusy && !actionMode ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4 shrink-0" />
                    )}
                    Aprobar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      actionMode === 'reject' ? setActiveAction(null) : openReject(entry.id)
                    }
                    className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 sm:text-sm"
                  >
                    <X className="h-4 w-4 shrink-0" />
                    Rechazar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      actionMode === 'adjust' ? setActiveAction(null) : openAdjust(entry)
                    }
                    className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-xs font-semibold text-ink transition hover:bg-slate-100 disabled:opacity-50 sm:text-sm"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                    Ajustar
                  </button>
                </div>

                {/* Panel inline: Rechazar con motivo obligatorio */}
                {actionMode === 'reject' ? (
                  <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                    <label
                      htmlFor={`reject-${entry.id}`}
                      className="text-xs font-semibold text-rose-800"
                    >
                      Motivo de rechazo (obligatorio)
                    </label>
                    <input
                      id={`reject-${entry.id}`}
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Ej. Horas no autorizadas previamente..."
                      className="min-h-11 w-full rounded-lg border border-rose-200 bg-surface-card px-3 text-base text-ink outline-none focus:border-rose-500"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveAction(null)}
                        className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-slate-700 hover:bg-surface-muted"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || rejectReason.trim().length < 3}
                        onClick={() => handleConfirmReject(entry)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Confirmar rechazo
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Panel inline: Ajustar duración */}
                {actionMode === 'adjust' ? (
                  <div className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-muted p-3">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label
                          htmlFor={`adj-h-${entry.id}`}
                          className="text-xs font-semibold text-ink"
                        >
                          Horas
                        </label>
                        <input
                          id={`adj-h-${entry.id}`}
                          type="number"
                          min={0}
                          max={24}
                          value={adjustHours}
                          onChange={(e) => setAdjustHours(e.target.value)}
                          className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`adj-m-${entry.id}`}
                          className="text-xs font-semibold text-ink"
                        >
                          Minutos
                        </label>
                        <input
                          id={`adj-m-${entry.id}`}
                          type="number"
                          min={0}
                          max={59}
                          value={adjustMins}
                          onChange={(e) => setAdjustMins(e.target.value)}
                          className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A]"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={adjustReason}
                      onChange={(e) => setAdjustReason(e.target.value)}
                      placeholder="Nota o motivo del ajuste (opcional)"
                      className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-card px-3 text-base text-ink outline-none focus:border-[#1E3A8A]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveAction(null)}
                        className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-slate-700 hover:bg-surface-muted"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleConfirmAdjust(entry)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Guardar y aprobar
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {/* Historial reciente */}
      {filteredReviewed.length > 0 ? (
        <div className="space-y-2 pt-1">
          <h3 className="text-xs font-semibold tracking-wider text-ink-subtle uppercase">
            Historial reciente ({filteredReviewed.length})
          </h3>
          <ul className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface-card shadow-xs">
            {filteredReviewed.slice(0, 25).map((entry) => {
              const isEarned = entry.entry_type === 'earned';
              const memberName = memberByUserId.get(entry.user_id)?.full_name ?? 'Empleado';
              return (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-semibold tabular-nums text-ink">
                      {isEarned ? '+' : '-'}
                      {formatMinutesToHoursMinutes(entry.minutes)}
                    </span>
                    <span className="ml-2 text-xs font-medium text-slate-700">{memberName}</span>
                    <span className="ml-2 text-xs tabular-nums text-ink-subtle">
                      {formatShortDateEs(entry.entry_date)}
                    </span>
                    {entry.notes ? (
                      <p className="mt-0.5 whitespace-pre-line text-xs text-slate-500">
                        {entry.notes}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      entry.status === 'rejected'
                        ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                        : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    }`}
                  >
                    {entry.status === 'rejected' ? 'Rechazada' : 'Aprobada'}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
