'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Building2,
  Check,
  Clock,
  Download,
  Loader2,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  createOrganization,
  type MembershipRow,
  type OrganizationWithRole,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';
import { buildOvertimeCsv, reviewOvertimeEntry } from '@/lib/services/overtimeService';
import { formatMinutesToHoursMinutes } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';

interface TeamManagerViewProps {
  userId: string;
  schemaPending: boolean;
  organizations: OrganizationWithRole[];
  selectedOrgId: string | null;
  members: MembershipRow[];
  overtimeEntries: OvertimeEntryRow[];
}

const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Propietario',
  manager: 'Encargado',
  employee: 'Empleado',
};

const ROLE_BADGE_CLASSES: Record<OrganizationRole, string> = {
  owner: 'bg-emerald-50 text-[#2D6A4F] ring-1 ring-emerald-200/80',
  manager: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80',
  employee: 'bg-stone-100 text-stone-700 ring-1 ring-stone-200/80',
};

export function TeamManagerView({
  userId,
  schemaPending,
  organizations,
  selectedOrgId,
  members,
  overtimeEntries,
}: TeamManagerViewProps) {
  const router = useRouter();
  const [orgName, setOrgName] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedOrg = organizations.find((o) => o.id === selectedOrgId) ?? null;
  const canManage = selectedOrg?.role === 'owner' || selectedOrg?.role === 'manager';

  const pendingEntries = overtimeEntries.filter((e) => e.status === 'pending');
  const reviewedEntries = overtimeEntries.filter((e) => e.status !== 'pending');

  async function handleCreateOrg(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreatingOrg(true);

    try {
      const supabase = createClient();
      const result = await createOrganization(supabase, orgName);
      if (!result.ok) {
        setError(result.error);
        return;
      }

      setOrgName('');
      setNotice(`Organización "${result.data.name}" creada.`);
      router.push(`/team?org=${result.data.id}`);
      router.refresh();
    } catch {
      setError('Error de conexión al crear la organización.');
    } finally {
      setCreatingOrg(false);
    }
  }

  async function handleReview(entryId: string, status: 'approved' | 'rejected') {
    setError(null);
    setNotice(null);
    setReviewingId(entryId);

    try {
      const supabase = createClient();
      const result = await reviewOvertimeEntry(supabase, entryId, status, userId);
      if (!result.ok) {
        setError(result.error);
        return;
      }

      setNotice(status === 'approved' ? 'Solicitud aprobada.' : 'Solicitud rechazada.');
      router.refresh();
    } catch {
      setError('Error de conexión al revisar la solicitud.');
    } finally {
      setReviewingId(null);
    }
  }

  function handleExportCsv() {
    if (overtimeEntries.length === 0) return;
    const csv = buildOvertimeCsv(overtimeEntries);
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

  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#1C1917]">Equipo y Empresa</h1>
        <p className="mt-0.5 text-sm text-[#6B7280]">
          Gestión de organizaciones, miembros y aprobación de horas extras.
        </p>
      </div>

      {schemaPending ? (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-sm text-amber-900 shadow-sm">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
            <span>Migración pendiente en Supabase</span>
          </div>
          <p className="leading-relaxed">
            Para activar el panel de empresa, ejecuta el archivo{' '}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 text-xs">
              supabase/migrations/002_organizations_and_roles.sql
            </code>{' '}
            en el SQL Editor de tu proyecto Supabase. El modo personal sigue funcionando con
            normalidad.
          </p>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
        >
          {notice}
        </div>
      ) : null}

      {!schemaPending ? (
        <>
          {/* Crear organización / restaurante */}
          <form
            onSubmit={handleCreateOrg}
            className="space-y-3 rounded-2xl border border-stone-900/[0.06] bg-white p-5 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#2D6A4F]" />
              <h2 className="text-sm font-bold text-[#1C1917]">Crear organización o restaurante</h2>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Nombre del restaurante o empresa"
                className="min-h-11 flex-1 rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3.5 text-base text-[#1C1917] outline-none transition focus:border-[#2D6A4F] focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/15"
              />
              <button
                type="submit"
                disabled={creatingOrg || orgName.trim().length < 2}
                className="inline-flex min-h-11 shrink-0 select-none items-center justify-center gap-1.5 rounded-xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50"
              >
                {creatingOrg ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Crear
              </button>
            </div>
          </form>

          {selectedOrg ? (
            <>
              {/* Selector de organización y rol */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-900/[0.06] bg-white p-4 shadow-sm">
                <div className="min-w-0 flex-1">
                  {organizations.length > 1 ? (
                    <select
                      value={selectedOrg.id}
                      onChange={(e) => router.push(`/team?org=${e.target.value}`)}
                      className="min-h-11 w-full max-w-xs rounded-xl border border-stone-900/10 bg-[#FAF8F5] px-3 text-base font-semibold text-[#1C1917] outline-none focus:border-[#2D6A4F]"
                    >
                      {organizations.map((org) => (
                        <option key={org.id} value={org.id}>
                          {org.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="truncate text-base font-bold text-[#1C1917]">{selectedOrg.name}</p>
                  )}
                </div>

                <span
                  className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
                    ROLE_BADGE_CLASSES[selectedOrg.role]
                  }`}
                >
                  {ROLE_LABELS[selectedOrg.role]}
                </span>
              </div>

              {/* Resumen rápido */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-stone-900/[0.06] bg-white p-4 shadow-sm">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#6B7280]">
                    <Users className="h-3.5 w-3.5" />
                    Miembros
                  </div>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-[#1C1917]">
                    {members.length}
                  </p>
                </div>
                <div className="rounded-2xl border border-stone-900/[0.06] bg-white p-4 shadow-sm">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#6B7280]">
                    <Clock className="h-3.5 w-3.5" />
                    Pendientes
                  </div>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-amber-700">
                    {pendingEntries.length}
                  </p>
                </div>
              </div>

              {/* Bandeja de aprobación (owner / manager) */}
              {canManage ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <h2 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                      Solicitudes pendientes ({pendingEntries.length})
                    </h2>
                    {overtimeEntries.length > 0 ? (
                      <button
                        type="button"
                        onClick={handleExportCsv}
                        className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-xl border border-stone-900/[0.08] bg-white px-3 text-xs font-semibold text-[#1C1917] shadow-xs transition active:scale-[0.98] hover:bg-stone-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Exportar Excel (CSV)
                      </button>
                    ) : null}
                  </div>

                  {pendingEntries.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-6 text-center text-sm text-[#6B7280]">
                      No hay solicitudes de horas extras pendientes.
                    </div>
                  ) : (
                    <ul className="space-y-2.5">
                      {pendingEntries.map((entry) => {
                        const isEarned = entry.entry_type === 'earned';
                        const isBusy = reviewingId === entry.id;
                        return (
                          <li
                            key={entry.id}
                            className="space-y-3 rounded-2xl border border-amber-200/80 bg-white p-4 shadow-sm"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-0.5">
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
                                <p className="text-xs tabular-nums text-[#6B7280]">
                                  {entry.entry_date}
                                </p>
                                {entry.notes ? (
                                  <p className="text-sm text-stone-700">{entry.notes}</p>
                                ) : null}
                              </div>
                              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                                Pendiente
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReview(entry.id, 'approved')}
                                className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-xl bg-[#2D6A4F] px-3 text-sm font-semibold text-white transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Check className="h-4 w-4" />
                                )}
                                Aprobar
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReview(entry.id, 'rejected')}
                                className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 transition-all duration-150 hover:bg-rose-100 active:scale-[0.98] disabled:opacity-50"
                              >
                                <X className="h-4 w-4" />
                                Rechazar
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {reviewedEntries.length > 0 ? (
                    <div className="space-y-2 pt-2">
                      <h3 className="px-1 text-xs font-semibold tracking-wider text-stone-500 uppercase">
                        Historial reciente
                      </h3>
                      <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-900/[0.06] bg-white shadow-sm">
                        {reviewedEntries.slice(0, 20).map((entry) => {
                          const isEarned = entry.entry_type === 'earned';
                          return (
                            <li
                              key={entry.id}
                              className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold tabular-nums text-[#1C1917]">
                                  {isEarned ? '+' : '-'}
                                  {formatMinutesToHoursMinutes(entry.minutes)}
                                </span>
                                <span className="ml-2 text-xs tabular-nums text-[#6B7280]">
                                  {entry.entry_date}
                                </span>
                                {entry.notes ? (
                                  <p className="truncate text-xs text-stone-500">{entry.notes}</p>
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
              ) : null}

              {/* Listado de miembros */}
              <div className="space-y-2">
                <h2 className="px-1 text-xs font-semibold tracking-wider text-stone-500 uppercase">
                  Miembros ({members.length})
                </h2>
                <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-900/[0.06] bg-white shadow-sm">
                  {members.map((member) => (
                    <li
                      key={member.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#1C1917]">
                          {member.user_id === userId
                            ? 'Tú'
                            : `Miembro ${member.user_id.slice(0, 8)}`}
                        </p>
                        <p className="text-xs tabular-nums text-[#6B7280]">
                          Alta: {member.created_at.slice(0, 10)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          ROLE_BADGE_CLASSES[member.role]
                        }`}
                      >
                        {ROLE_LABELS[member.role]}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-8 text-center text-sm text-[#6B7280]">
              Todavía no perteneces a ninguna organización. Crea la primera arriba.
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
