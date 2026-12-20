'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Building2,
  Check,
  Clock,
  Copy,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { exportOvertimePdf } from '@/lib/export/pdfReport';
import {
  createDepartment,
  createEmployee,
  createOrgInvite,
  createOrganization,
  ensureDefaultDepartments,
  joinOrganizationByCode,
  revokeOrgInvite,
  updateEmployee,
  type DepartmentRow,
  type EmployeeRow,
  type MembershipRow,
  type OrganizationInviteRow,
  type OrganizationWithRole,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';
import { buildOvertimeCsv, reviewOvertimeEntry } from '@/lib/services/overtimeService';
import { formatMinutesToHoursMinutes, formatShortDateEs } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';

interface TeamManagerViewProps {
  userId: string;
  schemaPending: boolean;
  initialLoadError?: string | null;
  organizations: OrganizationWithRole[];
  selectedOrgId: string | null;
  members: MembershipRow[];
  overtimeEntries: OvertimeEntryRow[];
  invites?: OrganizationInviteRow[];
  departments?: DepartmentRow[];
  employees?: EmployeeRow[];
}

const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Propietario',
  manager: 'Encargado',
  employee: 'Empleado',
  advisor: 'Gestoría',
};

const ROLE_BADGE_CLASSES: Record<OrganizationRole, string> = {
  owner: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  manager: 'bg-blue-50 text-[#1E3A8A] ring-1 ring-blue-200',
  employee: 'bg-[#F8FAFC] text-slate-600 ring-1 ring-[#E2E8F0]',
  advisor: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
};

export function TeamManagerView({
  userId,
  schemaPending,
  initialLoadError = null,
  organizations,
  selectedOrgId,
  members,
  overtimeEntries,
  invites = [],
  departments = [],
  employees = [],
}: TeamManagerViewProps) {
  const router = useRouter();
  const [orgName, setOrgName] = useState('');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joiningOrg, setJoiningOrg] = useState(false);
  const [inviteRole, setInviteRole] = useState<'employee' | 'manager'>('employee');
  const [inviteEmail, setInviteEmail] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptColor, setNewDeptColor] = useState('#1E3A8A');
  const [busyDept, setBusyDept] = useState(false);

  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpDeptId, setNewEmpDeptId] = useState('');
  const [newEmpColor, setNewEmpColor] = useState('#1E3A8A');
  const [busyEmp, setBusyEmp] = useState(false);

  const [editingEmpId, setEditingEmpId] = useState<string | null>(null);
  const [editingEmpName, setEditingEmpName] = useState('');
  const [editingEmpDeptId, setEditingEmpDeptId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedOrg = organizations.find((o) => o.id === selectedOrgId) ?? null;
  const canManage = selectedOrg?.role === 'owner' || selectedOrg?.role === 'manager';
  const [activeTab, setActiveTab] = useState<'team' | 'company'>(selectedOrg ? 'team' : 'company');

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

  async function handleJoinOrg(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setJoiningOrg(true);

    try {
      const supabase = createClient();
      const result = await joinOrganizationByCode(supabase, joinCode);
      if (!result.ok) {
        setError(result.error);
        return;
      }

      setJoinCode('');
      setNotice(`Te has unido a "${result.data.name}".`);
      router.push(`/team?org=${result.data.id}`);
      router.refresh();
    } catch {
      setError('Error de conexión al unirte a la empresa.');
    } finally {
      setJoiningOrg(false);
    }
  }

  async function handleCreateInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedOrg) return;
    setError(null);
    setNotice(null);
    setCreatingInvite(true);

    try {
      const supabase = createClient();
      const result = await createOrgInvite(supabase, {
        organizationId: selectedOrg.id,
        role: inviteRole,
        invitedEmail: inviteEmail,
        createdBy: userId,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }

      setInviteEmail('');
      setNotice(`Invitación creada: ${result.data.invite_code}`);
      router.refresh();
    } catch {
      setError('Error al generar el código de invitación.');
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleCopyInvite(invite: OrganizationInviteRow) {
    const text = `Únete a ${selectedOrg?.name ?? 'nuestra empresa'} en Daybook con el código: ${invite.invite_code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInviteId(invite.id);
      setTimeout(() => setCopiedInviteId(null), 2000);
    } catch {
      setNotice(`Código: ${invite.invite_code}`);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    setError(null);
    setNotice(null);
    const supabase = createClient();
    const result = await revokeOrgInvite(supabase, inviteId);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice('Invitación revocada.');
    router.refresh();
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

  async function handleExportPdf() {
    if (overtimeEntries.length === 0 || !selectedOrg) return;
    setExportingPdf(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      await exportOvertimePdf({
        title: `Daybook · Horas de ${selectedOrg.name}`,
        subtitle: `Informe de equipo (${members.length} miembros)`,
        fileName: `horas-equipo-${todayStr}.pdf`,
        entries: overtimeEntries,
      });
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
        <div>
          <p className="text-[11px] font-bold tracking-wider text-[#1E3A8A] uppercase">
            Gestión de personal
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            {activeTab === 'team' ? 'Equipo' : 'Empresa'}
          </h1>
          <p className="mt-0.5 text-sm text-[#64748B]">
            {activeTab === 'team'
              ? 'Plantilla, miembros y aprobación de horas extras.'
              : 'Organización, departamentos, invitaciones y alta de centros.'}
          </p>
        </div>

        <div className="flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('team')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition ${
              activeTab === 'team' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
            }`}
          >
            Equipo
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('company')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition ${
              activeTab === 'company' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
            }`}
          >
            Empresa
          </button>
        </div>
      </div>

      {schemaPending ? (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-sm text-amber-900 shadow-sm">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
            <span>Migración pendiente en Supabase</span>
          </div>
          <p className="leading-relaxed">
            Para activar el panel de empresa, ejecuta el archivo{' '}
            <code className="break-all whitespace-normal rounded bg-amber-100 px-1.5 py-0.5 text-xs">
              supabase/migrations/002_organizations_and_roles.sql
            </code>{' '}
            en el SQL Editor de tu proyecto Supabase. El modo personal sigue funcionando con
            normalidad.
          </p>
        </div>
      ) : null}

      {initialLoadError ? (
        <div
          role="alert"
          className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <p className="font-semibold">Error de permisos o consulta en Supabase</p>
          <p className="break-words text-xs">{initialLoadError}</p>
          <p className="text-xs text-rose-700">
            Si aplicaste las políticas 2FA, asegúrate de haber ejecutado la versión actualizada de{' '}
            <code className="rounded bg-rose-100 px-1 py-0.5">
              supabase/migrations/007_mfa_restrictive_rls.sql
            </code>
            .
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
          {selectedOrg ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
              <div className="min-w-0 flex-1">
                {organizations.length > 1 ? (
                  <select
                    value={selectedOrg.id}
                    onChange={(e) => router.push(`/team?org=${e.target.value}`)}
                    className="min-h-11 w-full max-w-xs rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base font-semibold text-[#0F172A] outline-none focus:border-[#1E3A8A]"
                  >
                    {organizations.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="truncate text-base font-bold text-[#0F172A]">{selectedOrg.name}</p>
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
          ) : null}

          {activeTab === 'team' ? (
            selectedOrg ? (
              <>
                {/* Resumen rápido */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                      <Users className="h-3.5 w-3.5" />
                      Plantilla
                    </div>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-[#0F172A]">
                      {employees.filter((e) => e.is_active).length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                      <Users className="h-3.5 w-3.5" />
                      Cuentas
                    </div>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-[#0F172A]">
                      {members.length}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                      <Clock className="h-3.5 w-3.5" />
                      Pendientes
                    </div>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-amber-700">
                      {pendingEntries.length}
                    </p>
                  </div>
                </div>

                {/* Plantilla de empleados (solo owner / manager) */}
                {canManage ? (
                  <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                        <Users className="h-4 w-4 text-[#1E3A8A]" />
                        <span>Plantilla de empleados ({employees.length})</span>
                      </div>
                      {departments.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => setActiveTab('company')}
                          className="text-xs font-semibold text-[#1E3A8A] underline-offset-2 hover:underline"
                        >
                          Configurar departamentos →
                        </button>
                      ) : null}
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!newEmpName.trim()) return;
                        setError(null);
                        setBusyEmp(true);
                        try {
                          const supabase = createClient();
                          const res = await createEmployee(supabase, {
                            organizationId: selectedOrg.id,
                            fullName: newEmpName.trim(),
                            departmentId: newEmpDeptId || null,
                            color: newEmpColor,
                          });
                          if (!res.ok) {
                            setError(res.error);
                            return;
                          }
                          setNewEmpName('');
                          setNewEmpDeptId('');
                          setNotice(`Empleado "${res.data.full_name}" añadido.`);
                          router.refresh();
                        } finally {
                          setBusyEmp(false);
                        }
                      }}
                      className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_160px_auto_auto]"
                    >
                      <input
                        type="text"
                        value={newEmpName}
                        onChange={(e) => setNewEmpName(e.target.value)}
                        placeholder="Nombre del empleado (sin requerir cuenta)"
                        className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                      />
                      <select
                        value={newEmpDeptId}
                        onChange={(e) => setNewEmpDeptId(e.target.value)}
                        aria-label="Departamento del empleado"
                        className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                      >
                        <option value="">Sin departamento</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="color"
                        value={newEmpColor}
                        onChange={(e) => setNewEmpColor(e.target.value)}
                        aria-label="Color empleado"
                        className="h-11 w-11 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                      />
                      <button
                        type="submit"
                        disabled={busyEmp || !newEmpName.trim()}
                        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                      >
                        {busyEmp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                        Añadir
                      </button>
                    </form>

                    {employees.length > 0 ? (
                      <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0]">
                        {employees.map((emp) => {
                          const isEditing = editingEmpId === emp.id;
                          const deptName = departments.find((d) => d.id === emp.department_id)?.name;
                          return (
                            <li key={emp.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                              {isEditing ? (
                                <div className="flex w-full flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={editingEmpName}
                                    onChange={(e) => setEditingEmpName(e.target.value)}
                                    className="min-h-10 flex-1 rounded-lg border border-[#E2E8F0] px-2.5 text-base text-[#0F172A] sm:text-sm"
                                  />
                                  <select
                                    value={editingEmpDeptId}
                                    onChange={(e) => setEditingEmpDeptId(e.target.value)}
                                    className="min-h-10 rounded-lg border border-[#E2E8F0] px-2 text-base text-[#0F172A] sm:text-sm"
                                  >
                                    <option value="">Sin departamento</option>
                                    {departments.map((d) => (
                                      <option key={d.id} value={d.id}>
                                        {d.name}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setError(null);
                                      const supabase = createClient();
                                      const res = await updateEmployee(supabase, emp.id, {
                                        fullName: editingEmpName.trim(),
                                        departmentId: editingEmpDeptId || null,
                                        legacyCalendarId: emp.legacy_calendar_id,
                                      });
                                      if (!res.ok) {
                                        setError(res.error);
                                        return;
                                      }
                                      setEditingEmpId(null);
                                      router.refresh();
                                    }}
                                    className="min-h-9 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white"
                                  >
                                    Guardar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingEmpId(null)}
                                    className="min-h-9 rounded-lg border border-[#E2E8F0] px-2.5 text-xs text-slate-600"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <div className="flex min-w-0 items-center gap-2">
                                    <span
                                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                                      style={{ backgroundColor: emp.color }}
                                    />
                                    <span className={`truncate font-medium ${emp.is_active ? 'text-[#0F172A]' : 'text-slate-400 line-through'}`}>
                                      {emp.full_name}
                                    </span>
                                    {deptName ? (
                                      <span className="rounded bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-[#E2E8F0]">
                                        {deptName}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingEmpId(emp.id);
                                        setEditingEmpName(emp.full_name);
                                        setEditingEmpDeptId(emp.department_id ?? '');
                                      }}
                                      className="min-h-8 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                                    >
                                      Editar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setError(null);
                                        const supabase = createClient();
                                        const res = await updateEmployee(supabase, emp.id, {
                                          isActive: !emp.is_active,
                                        });
                                        if (!res.ok) {
                                          setError(res.error);
                                          return;
                                        }
                                        router.refresh();
                                      }}
                                      className={`min-h-8 rounded-lg px-2.5 text-xs font-medium ${
                                        emp.is_active
                                          ? 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                          : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                      }`}
                                    >
                                      {emp.is_active ? 'Desactivar' : 'Activar'}
                                    </button>
                                  </div>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                {/* Bandeja de aprobación (owner / manager) */}
                {canManage ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <h2 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
                        Solicitudes pendientes ({pendingEntries.length})
                      </h2>
                      {overtimeEntries.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleExportCsv}
                            className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] shadow-xs transition active:scale-[0.98] hover:bg-[#F8FAFC]"
                          >
                            <Download className="h-3.5 w-3.5 text-[#64748B]" />
                            Excel (CSV)
                          </button>
                          <button
                            type="button"
                            onClick={handleExportPdf}
                            disabled={exportingPdf}
                            className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] shadow-xs transition active:scale-[0.98] hover:bg-[#F8FAFC] disabled:opacity-60"
                          >
                            {exportingPdf ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E3A8A]" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 text-[#1E3A8A]" />
                            )}
                            Exportar PDF
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {pendingEntries.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#E2E8F0] bg-white px-4 py-6 text-center text-sm text-[#64748B]">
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
                              className="space-y-3 rounded-xl border border-amber-200/80 bg-white p-4 shadow-xs"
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
                                  <p className="text-xs tabular-nums text-[#64748B]">
                                    {formatShortDateEs(entry.entry_date)}
                                  </p>
                                  {entry.notes ? (
                                    <p className="text-sm text-slate-700">{entry.notes}</p>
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
                                  className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-sm font-semibold text-white transition-all duration-150 hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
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
                                  className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 transition-all duration-150 hover:bg-rose-100 active:scale-[0.98] disabled:opacity-50"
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
                        <h3 className="px-1 text-xs font-semibold tracking-wider text-[#64748B] uppercase">
                          Historial reciente
                        </h3>
                        <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
                          {reviewedEntries.slice(0, 20).map((entry) => {
                            const isEarned = entry.entry_type === 'earned';
                            return (
                              <li
                                key={entry.id}
                                className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold tabular-nums text-[#0F172A]">
                                    {isEarned ? '+' : '-'}
                                    {formatMinutesToHoursMinutes(entry.minutes)}
                                  </span>
                                  <span className="ml-2 text-xs tabular-nums text-[#64748B]">
                                    {formatShortDateEs(entry.entry_date)}
                                  </span>
                                  {entry.notes ? (
                                    <p className="truncate text-xs text-slate-500">{entry.notes}</p>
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

                {/* Listado de miembros con cuenta */}
                <div className="space-y-2">
                  <h2 className="px-1 text-xs font-semibold tracking-wider text-[#64748B] uppercase">
                    Cuentas vinculadas ({members.length})
                  </h2>
                  <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
                    {members.map((member) => (
                      <li
                        key={member.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#0F172A]">
                            {member.user_id === userId
                              ? 'Tú'
                              : `Miembro ${member.user_id.slice(0, 8)}`}
                          </p>
                          <p className="text-xs tabular-nums text-[#64748B]">
                            Alta: {formatShortDateEs(member.created_at.slice(0, 10))}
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
              <div className="rounded-xl border border-dashed border-[#E2E8F0] bg-white px-4 py-8 text-center text-sm text-[#64748B]">
                Todavía no perteneces a ninguna empresa. Ve a la pestaña{' '}
                <button
                  type="button"
                  onClick={() => setActiveTab('company')}
                  className="font-semibold text-[#1E3A8A] underline underline-offset-2"
                >
                  Empresa
                </button>{' '}
                para crear una o unirte con código.
              </div>
            )
          ) : (
            <div className="space-y-5">
              {/* Departamentos (solo owner / manager) */}
              {canManage && selectedOrg ? (
                <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                      <Building2 className="h-4 w-4 text-[#1E3A8A]" />
                      <span>Departamentos ({departments.length})</span>
                    </div>
                    {departments.length === 0 ? (
                      <button
                        type="button"
                        disabled={busyDept}
                        onClick={async () => {
                          setError(null);
                          setBusyDept(true);
                          try {
                            const supabase = createClient();
                            const res = await ensureDefaultDepartments(supabase, selectedOrg.id);
                            if (!res.ok) {
                              setError(res.error);
                              return;
                            }
                            setNotice('Departamentos base creados.');
                            router.refresh();
                          } finally {
                            setBusyDept(false);
                          }
                        }}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#1E3A8A]/30 bg-blue-50 px-3 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-100 disabled:opacity-50"
                      >
                        {busyDept ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                        Crear departamentos base
                      </button>
                    ) : null}
                  </div>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newDeptName.trim()) return;
                      setError(null);
                      setBusyDept(true);
                      try {
                        const supabase = createClient();
                        const res = await createDepartment(supabase, {
                          organizationId: selectedOrg.id,
                          name: newDeptName.trim(),
                          color: newDeptColor,
                          sortOrder: departments.length * 10,
                        });
                        if (!res.ok) {
                          setError(res.error);
                          return;
                        }
                        setNewDeptName('');
                        setNotice(`Departamento "${res.data.name}" creado.`);
                        router.refresh();
                      } finally {
                        setBusyDept(false);
                      }
                    }}
                    className="flex flex-col gap-2 sm:flex-row"
                  >
                    <input
                      type="text"
                      value={newDeptName}
                      onChange={(e) => setNewDeptName(e.target.value)}
                      placeholder="Nuevo departamento (ej. Cocina, Sala...)"
                      className="min-h-11 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={newDeptColor}
                        onChange={(e) => setNewDeptColor(e.target.value)}
                        aria-label="Color departamento"
                        className="h-11 w-11 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                      />
                      <button
                        type="submit"
                        disabled={busyDept || !newDeptName.trim()}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                      >
                        Añadir dpto.
                      </button>
                    </div>
                  </form>

                  {departments.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {departments.map((d) => (
                        <span
                          key={d.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#0F172A]"
                        >
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} />
                          {d.name}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Invitar empleados (solo owner / manager) */}
              {canManage && selectedOrg ? (
                <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                    <UserPlus className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Invitar empleados con cuenta</span>
                  </div>

                  <form onSubmit={handleCreateInvite} className="grid grid-cols-1 gap-2 sm:grid-cols-[140px_1fr_auto]">
                    <select
                      aria-label="Rol del invitado"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as 'employee' | 'manager')}
                      className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                    >
                      <option value="employee">Empleado</option>
                      <option value="manager">Encargado</option>
                    </select>
                    <input
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="Email opcional"
                      className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                    />
                    <button
                      type="submit"
                      disabled={creatingInvite}
                      className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition-all duration-150 hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
                    >
                      {creatingInvite ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                      Generar código
                    </button>
                  </form>

                  {invites.length > 0 ? (
                    <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0]">
                      {invites.map((invite) => (
                        <li
                          key={invite.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-[#0F172A]">
                              {invite.invite_code}
                            </p>
                            <p className="text-xs text-[#64748B]">
                              {ROLE_LABELS[invite.role]}
                              {invite.invited_email ? ` · ${invite.invited_email}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyInvite(invite)}
                              className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-[#F8FAFC]"
                            >
                              {copiedInviteId === invite.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              {copiedInviteId === invite.id ? 'Copiado' : 'Copiar invitación'}
                            </button>
                            <button
                              type="button"
                              aria-label="Revocar invitación"
                              onClick={() => handleRevokeInvite(invite.id)}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {/* Crear organización / restaurante */}
              <form
                onSubmit={handleCreateOrg}
                className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
              >
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#1E3A8A]" />
                  <h2 className="text-sm font-bold text-[#0F172A]">Crear organización o empresa</h2>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Nombre del hotel, restaurante o empresa"
                    className="min-h-11 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-base text-[#0F172A] outline-none transition focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15"
                  />
                  <button
                    type="submit"
                    disabled={creatingOrg || orgName.trim().length < 2}
                    className="inline-flex min-h-11 shrink-0 select-none items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition-all duration-150 hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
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

              {/* Unirse a una empresa con código */}
              <form
                onSubmit={handleJoinOrg}
                className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  <KeyRound className="h-4 w-4 text-[#1E3A8A]" />
                  <span>Unirse a una empresa con código</span>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="DBK-XXXXXX"
                    className="min-h-11 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 font-mono text-base uppercase text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                  />
                  <button
                    type="submit"
                    disabled={joiningOrg || !joinCode.trim()}
                    className="inline-flex min-h-11 select-none items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] transition-all duration-150 hover:bg-[#F8FAFC] active:scale-[0.98] disabled:opacity-50"
                  >
                    {joiningOrg ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Unirme
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
