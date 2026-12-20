'use client';

import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FileText,
  History,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { exportOvertimePdf } from '@/lib/export/pdfReport';
import {
  createDepartment,
  deleteDepartment,
  ensureDefaultDepartments,
  revokeOrgInvite,
  updateDepartment,
  type DepartmentRow,
  type EmployeeRow,
  type OrganizationInviteRow,
  type OrganizationWithRole,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';
import {
  computeMemberOvertimeBalances,
  filterRosterMembers,
  getRolePermissions,
  revokeOrganizationInvitation,
  updateOrganizationPolicies,
  type AuditLogRow,
  type MemberWithProfile,
  type OrganizationInvitationRow,
} from '@/lib/services/hrService';
import { buildOvertimeCsv, reviewOvertimeEntry } from '@/lib/services/overtimeService';
import { formatMinutesToHoursMinutes, formatShortDateEs } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';
import { CenterSelectorSheet } from '@/components/team/CenterSelectorSheet';
import { MemberDetailSheet } from '@/components/team/MemberDetailSheet';
import { InviteQuickSheet } from '@/components/team/InviteQuickSheet';

interface TeamManagerViewProps {
  userId: string;
  schemaPending: boolean;
  initialLoadError?: string | null;
  organizations: OrganizationWithRole[];
  selectedOrgId: string | null;
  members: MemberWithProfile[];
  overtimeEntries: OvertimeEntryRow[];
  invites?: OrganizationInviteRow[];
  invitations?: OrganizationInvitationRow[];
  departments?: DepartmentRow[];
  employees?: EmployeeRow[];
  auditLogs?: AuditLogRow[];
  mfaStatusByUserId?: Record<string, boolean | null>;
}

type TeamTab = 'roster' | 'approvals' | 'structure' | 'access';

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

const AUDIT_ACTION_LABELS: Record<string, string> = {
  invitation_created: 'Invitación creada',
  invitation_revoked: 'Invitación revocada',
  invitation_redeemed: 'Alta por invitación',
  member_updated: 'Ficha actualizada',
  member_deactivated: 'Baja de miembro',
  organization_policies_updated: 'Políticas actualizadas',
};

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'SN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function TeamManagerView({
  userId,
  schemaPending,
  initialLoadError = null,
  organizations,
  selectedOrgId,
  members,
  overtimeEntries,
  invites = [],
  invitations = [],
  departments = [],
  auditLogs = [],
  mfaStatusByUserId = {},
}: TeamManagerViewProps) {
  const router = useRouter();
  const selectedOrg = organizations.find((o) => o.id === selectedOrgId) ?? null;
  const currentMembership = members.find((m) => m.user_id === userId) ?? null;
  const actorRole: OrganizationRole = selectedOrg?.role ?? 'employee';
  const permissions = getRolePermissions(actorRole, currentMembership?.status ?? 'active');
  const isAdvisor = actorRole === 'advisor';
  const isEmployee = actorRole === 'employee';
  const isOwner = actorRole === 'owner';

  const [activeTab, setActiveTab] = useState<TeamTab>('roster');
  const [centerSheetOpen, setCenterSheetOpen] = useState(false);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  // Filtros de Plantilla
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [showInactive, setShowInactive] = useState(false);

  // Aprobaciones y exportaciones
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  // Departamentos
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptColor, setNewDeptColor] = useState('#1E3A8A');
  const [newDeptManagerId, setNewDeptManagerId] = useState('');
  const [busyDept, setBusyDept] = useState(false);
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [editingDeptName, setEditingDeptName] = useState('');
  const [editingDeptColor, setEditingDeptColor] = useState('#1E3A8A');
  const [editingDeptManagerId, setEditingDeptManagerId] = useState('');

  // Políticas del centro
  const overtimeThresholdDefault = selectedOrg?.overtime_alert_threshold_minutes ?? 900;
  const [minRestHours, setMinRestHours] = useState(String(selectedOrg?.min_rest_hours ?? 12));
  const [clockGraceMinutes, setClockGraceMinutes] = useState(
    String(selectedOrg?.clock_grace_minutes ?? 10),
  );
  const [overtimeThresholdMinutes, setOvertimeThresholdMinutes] = useState(
    String(overtimeThresholdDefault),
  );
  const [requireManager2fa, setRequireManager2fa] = useState(
    selectedOrg?.require_manager_2fa ?? true,
  );
  const [savingPolicies, setSavingPolicies] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const balancesByUser = useMemo(
    () => computeMemberOvertimeBalances(overtimeEntries),
    [overtimeEntries],
  );

  const departmentNameById = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const d of departments) {
      map.set(d.id, { name: d.name, color: d.color });
    }
    return map;
  }, [departments]);

  const memberNameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      map.set(m.user_id, m.full_name);
    }
    return map;
  }, [members]);

  const activeMembers = useMemo(
    () => members.filter((m) => (m.status ?? 'active') === 'active'),
    [members],
  );

  const managerCandidates = useMemo(
    () => activeMembers.filter((m) => m.role === 'owner' || m.role === 'manager'),
    [activeMembers],
  );

  const teamNetMinutes = useMemo(() => {
    let total = 0;
    for (const m of activeMembers) {
      total += balancesByUser.get(m.user_id)?.netMinutes ?? 0;
    }
    return total;
  }, [activeMembers, balancesByUser]);

  const filteredMembers = useMemo(
    () => filterRosterMembers(members, { search, departmentId: departmentFilter, showInactive }),
    [members, search, departmentFilter, showInactive],
  );

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId],
  );

  const pendingEntries = useMemo(
    () => overtimeEntries.filter((e) => e.status === 'pending'),
    [overtimeEntries],
  );
  const reviewedEntries = useMemo(
    () => overtimeEntries.filter((e) => e.status !== 'pending'),
    [overtimeEntries],
  );

  const availableTabs: Array<{ id: TeamTab; label: string; badge?: number }> = isAdvisor
    ? [
        { id: 'roster', label: 'Plantilla' },
        { id: 'access', label: 'Accesos' },
      ]
    : [
        { id: 'roster', label: 'Plantilla' },
        { id: 'approvals', label: 'Aprobaciones', badge: pendingEntries.length || undefined },
        { id: 'structure', label: 'Estructura' },
        { id: 'access', label: 'Accesos' },
      ];

  const effectiveTab: TeamTab = availableTabs.some((t) => t.id === activeTab)
    ? activeTab
    : 'roster';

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
        subtitle: `Informe de equipo (${activeMembers.length} activos)`,
        fileName: `horas-equipo-${todayStr}.pdf`,
        entries: overtimeEntries,
      });
    } finally {
      setExportingPdf(false);
    }
  }

  async function handleCopyCode(id: string, code: string) {
    const text = `Únete a ${selectedOrg?.name ?? 'nuestro centro'} en Daybook con el código: ${code}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInviteId(id);
      setTimeout(() => setCopiedInviteId(null), 2000);
    } catch {
      setNotice(`Código: ${code}`);
    }
  }

  async function handleRevokeNewInvitation(invitationId: string) {
    if (!selectedOrg) return;
    setError(null);
    setNotice(null);
    const supabase = createClient();
    const res = await revokeOrganizationInvitation(supabase, invitationId, selectedOrg.id, userId);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice('Invitación revocada.');
    router.refresh();
  }

  async function handleRevokeLegacyInvite(inviteId: string) {
    setError(null);
    setNotice(null);
    const supabase = createClient();
    const res = await revokeOrgInvite(supabase, inviteId);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice('Invitación revocada.');
    router.refresh();
  }

  async function handleCreateDefaultDepartments() {
    if (!selectedOrg) return;
    setError(null);
    setNotice(null);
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
  }

  async function handleCreateDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedOrg || !newDeptName.trim()) return;
    setError(null);
    setNotice(null);
    setBusyDept(true);
    try {
      const supabase = createClient();
      const res = await createDepartment(supabase, {
        organizationId: selectedOrg.id,
        name: newDeptName.trim(),
        color: newDeptColor,
        sortOrder: departments.length * 10,
        managerId: newDeptManagerId || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNewDeptName('');
      setNewDeptManagerId('');
      setNotice(`Departamento "${res.data.name}" creado.`);
      router.refresh();
    } finally {
      setBusyDept(false);
    }
  }

  async function handleSaveDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingDeptId || !editingDeptName.trim()) return;
    setError(null);
    setNotice(null);
    setBusyDept(true);
    try {
      const supabase = createClient();
      const res = await updateDepartment(supabase, editingDeptId, {
        name: editingDeptName.trim(),
        color: editingDeptColor,
        managerId: editingDeptManagerId || null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditingDeptId(null);
      setNotice(`Departamento "${res.data.name}" actualizado.`);
      router.refresh();
    } finally {
      setBusyDept(false);
    }
  }

  async function handleDeleteDepartment(dept: DepartmentRow) {
    setError(null);
    setNotice(null);
    setBusyDept(true);
    try {
      const supabase = createClient();
      const res = await deleteDepartment(supabase, dept.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(`Departamento "${dept.name}" eliminado.`);
      router.refresh();
    } finally {
      setBusyDept(false);
    }
  }

  async function handleSavePolicies(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedOrg) return;
    setError(null);
    setNotice(null);
    setSavingPolicies(true);
    try {
      const supabase = createClient();
      const res = await updateOrganizationPolicies(
        supabase,
        selectedOrg.id,
        {
          min_rest_hours: Number(minRestHours),
          clock_grace_minutes: Number(clockGraceMinutes),
          overtime_alert_threshold_minutes: Number(overtimeThresholdMinutes),
          require_manager_2fa: requireManager2fa,
        },
        userId,
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice('Políticas del centro actualizadas.');
      router.refresh();
    } finally {
      setSavingPolicies(false);
    }
  }

  return (
    <section className="space-y-4">
      {/* Cabecera de contexto compacta */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3.5 shadow-xs sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCenterSheetOpen(true)}
            className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-left text-base font-bold text-[#0F172A] transition hover:border-[#1E3A8A]/40 hover:bg-white"
          >
            <Building2 className="h-4 w-4 shrink-0 text-[#1E3A8A]" />
            <span className="truncate">{selectedOrg ? selectedOrg.name : 'Seleccionar centro'}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[#64748B]" />
          </button>

          {selectedOrg ? (
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                ROLE_BADGE_CLASSES[selectedOrg.role]
              }`}
            >
              {ROLE_LABELS[selectedOrg.role]}
            </span>
          ) : null}
        </div>

        {selectedOrg && permissions.canInviteRoles ? (
          <button
            type="button"
            onClick={() => setInviteSheetOpen(true)}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98]"
          >
            <UserPlus className="h-4 w-4" />
            Invitar
          </button>
        ) : null}
      </div>

      {/* Mensajes de estado */}
      {schemaPending ? (
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
            <span>Migración pendiente en Supabase</span>
          </div>
          <p className="leading-relaxed">
            Ejecuta{' '}
            <code className="break-all rounded bg-amber-100 px-1.5 py-0.5 text-xs">
              supabase/migrations/010_hr_rbac_invitations_audit.sql
            </code>{' '}
            en el SQL Editor de tu proyecto Supabase. El modo personal sigue operativo.
          </p>
        </div>
      ) : null}

      {initialLoadError ? (
        <div
          role="alert"
          className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <p className="font-semibold">Error de permisos o consulta en Supabase</p>
          <p className="break-words text-xs">{initialLoadError}</p>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Ocultar error"
            className="text-rose-500 hover:text-rose-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Ocultar aviso"
            className="text-emerald-600 hover:text-emerald-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Sin centro seleccionado */}
      {!schemaPending && !selectedOrg ? (
        <div className="space-y-3 rounded-xl border border-dashed border-[#E2E8F0] bg-white px-5 py-10 text-center">
          <Building2 className="mx-auto h-8 w-8 text-[#64748B]" />
          <div className="space-y-1">
            <h1 className="text-base font-bold text-[#0F172A]">Aún no estás en ningún centro</h1>
            <p className="text-sm text-[#64748B]">
              Crea tu empresa o únete con un código de invitación para gestionar el equipo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCenterSheetOpen(true)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A]"
          >
            <Plus className="h-4 w-4" />
            Crear o unirme a un centro
          </button>
        </div>
      ) : null}

      {/* Control de rol para employee */}
      {!schemaPending && selectedOrg && isEmployee ? (
        <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white px-5 py-10 text-center shadow-xs">
          <ShieldCheck className="mx-auto h-8 w-8 text-[#1E3A8A]" />
          <div className="space-y-1">
            <h1 className="text-base font-bold text-[#0F172A]">
              Acceso restringido a gestión de equipo
            </h1>
            <p className="mx-auto max-w-md text-sm text-[#64748B]">
              Tu cuenta tiene perfil de <strong>Empleado</strong> en {selectedOrg.name}. Puedes
              consultar tus turnos y horas extras desde el Panel principal.
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#0F172A] px-5 text-sm font-semibold text-white transition hover:bg-[#1E3A8A]"
          >
            Volver al Panel
          </Link>
        </div>
      ) : null}

      {/* Vista principal para owner / manager / advisor */}
      {!schemaPending && selectedOrg && !isEmployee ? (
        <>
          {/* 3 KPIs compactos */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs sm:p-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Activos</span>
              </div>
              <p className="mt-1 text-xl font-bold tabular-nums text-[#0F172A] sm:text-2xl">
                {activeMembers.length}
              </p>
            </div>

            <div
              className={`rounded-xl border p-3.5 shadow-xs sm:p-4 ${
                pendingEntries.length > 0
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'border-[#E2E8F0] bg-white'
              }`}
            >
              <div
                className={`flex items-center gap-1.5 text-xs font-medium ${
                  pendingEntries.length > 0 ? 'text-amber-800' : 'text-[#64748B]'
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Pendientes</span>
              </div>
              <p
                className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${
                  pendingEntries.length > 0 ? 'text-amber-700' : 'text-[#0F172A]'
                }`}
              >
                {pendingEntries.length}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs sm:p-4">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                <History className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Bolsa equipo</span>
              </div>
              <p className="mt-1 text-xl font-bold tabular-nums text-[#0F172A] sm:text-2xl">
                {teamNetMinutes < 0 ? '-' : ''}
                {formatMinutesToHoursMinutes(Math.abs(teamNetMinutes))}
              </p>
            </div>
          </div>

          {/* Barra de sub-pestañas */}
          <div className="flex gap-1 overflow-x-auto rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-1">
            {availableTabs.map((tab) => {
              const isActive = effectiveTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex min-h-10 shrink-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition ${
                    isActive
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge ? (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-800">
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* PESTAÑA: PLANTILLA */}
          {effectiveTab === 'roster' ? (
            <div className="space-y-3">
              {/* Buscador, filtro y exportaciones para Gestoría */}
              <div className="space-y-2.5 rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar por nombre, correo o puesto..."
                      className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] pr-3 pl-9 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                    />
                  </div>
                  <select
                    aria-label="Filtrar por departamento"
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:w-52"
                  >
                    <option value="all">Todos los dptos.</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                    <option value="none">Sin departamento</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none">
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(e) => setShowInactive(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A]"
                    />
                    Mostrar bajas históricas
                  </label>

                  {isAdvisor && overtimeEntries.length > 0 ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleExportCsv}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        CSV
                      </button>
                      <button
                        type="button"
                        disabled={exportingPdf}
                        onClick={handleExportPdf}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] disabled:opacity-50"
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
              </div>

              {/* Listado de tarjetas de miembros */}
              {filteredMembers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E2E8F0] bg-white px-4 py-8 text-center text-sm text-[#64748B]">
                  No hay miembros que coincidan con el filtro actual.
                </div>
              ) : (
                <ul className="space-y-2">
                  {filteredMembers.map((member) => {
                    const balance = balancesByUser.get(member.user_id) ?? {
                      netMinutes: 0,
                      pendingMinutes: 0,
                    };
                    const dept = member.department_id
                      ? departmentNameById.get(member.department_id)
                      : null;
                    const isInactive = (member.status ?? 'active') === 'inactive';
                    const isManagerRole = member.role === 'owner' || member.role === 'manager';
                    const missing2fa = isManagerRole && mfaStatusByUserId[member.user_id] === false;
                    const highOvertime = balance.netMinutes > overtimeThresholdDefault;

                    return (
                      <li key={member.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedMemberId(member.id)}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-left shadow-xs transition hover:border-[#1E3A8A]/40 hover:bg-[#F8FAFC]/60 active:scale-[0.99] sm:p-4 ${
                            isInactive ? 'opacity-70' : ''
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                                isInactive ? 'bg-slate-400' : 'bg-[#0F172A]'
                              }`}
                            >
                              {getInitials(member.full_name)}
                            </div>

                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate text-sm font-bold text-[#0F172A]">
                                  {member.full_name}
                                </p>
                                <span
                                  className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    ROLE_BADGE_CLASSES[member.role]
                                  }`}
                                >
                                  {ROLE_LABELS[member.role]}
                                </span>
                                {isInactive ? (
                                  <span className="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
                                    Inactivo
                                  </span>
                                ) : null}
                              </div>

                              <p className="truncate text-xs text-[#64748B]">
                                {member.job_title ? `${member.job_title} · ` : ''}
                                {dept ? dept.name : 'Sin departamento'} ·{' '}
                                <span className="tabular-nums">
                                  {member.weekly_contract_hours ?? 40}h/sem
                                </span>
                              </p>

                              {highOvertime || missing2fa ? (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  {highOvertime ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                                      <AlertTriangle className="h-3 w-3" />
                                      Bolsa alta
                                    </span>
                                  ) : null}
                                  {missing2fa ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200">
                                      <ShieldAlert className="h-3 w-3" />
                                      Sin 2FA
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          </div>

                          <div className="shrink-0 text-right">
                            <p
                              className={`text-sm font-bold tabular-nums ${
                                balance.netMinutes > 0
                                  ? 'text-emerald-700'
                                  : balance.netMinutes < 0
                                    ? 'text-rose-700'
                                    : 'text-[#0F172A]'
                              }`}
                            >
                              {balance.netMinutes > 0 ? '+' : balance.netMinutes < 0 ? '-' : ''}
                              {formatMinutesToHoursMinutes(Math.abs(balance.netMinutes))}
                            </p>
                            {balance.pendingMinutes > 0 ? (
                              <p className="text-[10px] font-medium tabular-nums text-amber-700">
                                {formatMinutesToHoursMinutes(balance.pendingMinutes)} pend.
                              </p>
                            ) : (
                              <p className="text-[10px] text-[#64748B]">Saldo</p>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}

          {/* PESTAÑA: APROBACIONES */}
          {effectiveTab === 'approvals' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
                  Solicitudes pendientes ({pendingEntries.length})
                </h2>
                {overtimeEntries.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      CSV
                    </button>
                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={handleExportPdf}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-[#F8FAFC] disabled:opacity-50"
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

              {pendingEntries.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E2E8F0] bg-white px-4 py-8 text-center text-sm text-[#64748B]">
                  No hay solicitudes pendientes de revisión.
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {pendingEntries.map((entry) => {
                    const isEarned = entry.entry_type === 'earned';
                    const isBusy = reviewingId === entry.id;
                    const memberName = memberNameByUserId.get(entry.user_id) ?? 'Empleado';
                    return (
                      <li
                        key={entry.id}
                        className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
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
                              <span className="truncate text-sm font-semibold text-[#0F172A]">
                                {memberName}
                              </span>
                            </div>
                            <p className="text-xs tabular-nums text-[#64748B]">
                              {formatShortDateEs(entry.entry_date)}
                            </p>
                            {entry.notes ? (
                              <p className="text-sm text-slate-700">{entry.notes}</p>
                            ) : null}
                          </div>
                          <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                            Pendiente
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReview(entry.id, 'approved')}
                            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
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
                            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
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
                <div className="space-y-2 pt-1">
                  <h3 className="text-xs font-semibold tracking-wider text-[#64748B] uppercase">
                    Historial reciente
                  </h3>
                  <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
                    {reviewedEntries.slice(0, 20).map((entry) => {
                      const isEarned = entry.entry_type === 'earned';
                      const memberName = memberNameByUserId.get(entry.user_id) ?? 'Empleado';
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
                            <span className="ml-2 text-xs font-medium text-slate-700">
                              {memberName}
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

          {/* PESTAÑA: ESTRUCTURA */}
          {effectiveTab === 'structure' ? (
            <div className="space-y-4">
              {/* Departamentos */}
              <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                    <Building2 className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Departamentos ({departments.length})</span>
                  </div>
                  {departments.length === 0 && isOwner ? (
                    <button
                      type="button"
                      disabled={busyDept}
                      onClick={handleCreateDefaultDepartments}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#1E3A8A]/30 bg-blue-50 px-3 text-xs font-semibold text-[#1E3A8A] hover:bg-blue-100 disabled:opacity-50"
                    >
                      {busyDept ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      Crear departamentos base
                    </button>
                  ) : null}
                </div>

                {isOwner ? (
                  <form
                    onSubmit={handleCreateDepartment}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_180px_auto]"
                  >
                    <input
                      type="text"
                      value={newDeptName}
                      onChange={(e) => setNewDeptName(e.target.value)}
                      placeholder="Nuevo departamento (ej. Cocina, Sala...)"
                      className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                    />
                    <select
                      aria-label="Responsable del departamento"
                      value={newDeptManagerId}
                      onChange={(e) => setNewDeptManagerId(e.target.value)}
                      className="min-h-11 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                    >
                      <option value="">Sin responsable</option>
                      {managerCandidates.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.full_name}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={newDeptColor}
                        onChange={(e) => setNewDeptColor(e.target.value)}
                        aria-label="Color departamento"
                        className="h-11 w-11 shrink-0 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                      />
                      <button
                        type="submit"
                        disabled={busyDept || !newDeptName.trim()}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50 sm:flex-none"
                      >
                        Añadir
                      </button>
                    </div>
                  </form>
                ) : null}

                {departments.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-4 py-4 text-center text-sm text-[#64748B]">
                    No hay departamentos creados todavía.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0]">
                    {departments.map((dept) => {
                      const isEditing = editingDeptId === dept.id;
                      const managerName = dept.manager_id
                        ? (memberNameByUserId.get(dept.manager_id) ?? 'Sin asignar')
                        : 'Sin responsable';

                      return (
                        <li key={dept.id} className="p-3">
                          {isEditing ? (
                            <form
                              onSubmit={handleSaveDepartment}
                              className="flex flex-col gap-2 sm:flex-row sm:items-center"
                            >
                              <input
                                type="color"
                                value={editingDeptColor}
                                onChange={(e) => setEditingDeptColor(e.target.value)}
                                aria-label="Color"
                                className="h-10 w-10 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                              />
                              <input
                                type="text"
                                value={editingDeptName}
                                onChange={(e) => setEditingDeptName(e.target.value)}
                                className="min-h-10 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                              />
                              <select
                                value={editingDeptManagerId}
                                onChange={(e) => setEditingDeptManagerId(e.target.value)}
                                className="min-h-10 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:w-44"
                              >
                                <option value="">Sin responsable</option>
                                {managerCandidates.map((m) => (
                                  <option key={m.user_id} value={m.user_id}>
                                    {m.full_name}
                                  </option>
                                ))}
                              </select>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="submit"
                                  disabled={busyDept}
                                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
                                >
                                  Guardar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingDeptId(null)}
                                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] text-slate-500 hover:bg-[#F8FAFC]"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span
                                  className="h-3 w-3 shrink-0 rounded-full"
                                  style={{ backgroundColor: dept.color }}
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold text-[#0F172A]">
                                    {dept.name}
                                  </p>
                                  <p className="truncate text-xs text-[#64748B]">
                                    Responsable: {managerName}
                                  </p>
                                </div>
                              </div>

                              {isOwner ? (
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    aria-label={`Editar ${dept.name}`}
                                    onClick={() => {
                                      setEditingDeptId(dept.id);
                                      setEditingDeptName(dept.name);
                                      setEditingDeptColor(dept.color);
                                      setEditingDeptManagerId(dept.manager_id ?? '');
                                    }}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-slate-600 hover:bg-[#F8FAFC]"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyDept}
                                    aria-label={`Eliminar ${dept.name}`}
                                    onClick={() => handleDeleteDepartment(dept)}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Políticas del centro */}
              <form
                onSubmit={handleSavePolicies}
                className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                    <ShieldCheck className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Políticas del centro</span>
                  </div>
                  {!isOwner ? (
                    <span className="rounded-full bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#64748B] ring-1 ring-[#E2E8F0]">
                      Solo lectura
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="policy-rest-hours"
                      className="text-xs font-semibold text-[#0F172A]"
                    >
                      Descanso mínimo (h)
                    </label>
                    <input
                      id="policy-rest-hours"
                      type="number"
                      min={8}
                      max={24}
                      disabled={!isOwner}
                      value={minRestHours}
                      onChange={(e) => setMinRestHours(e.target.value)}
                      className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="policy-grace"
                      className="text-xs font-semibold text-[#0F172A]"
                    >
                      Cortesía fichaje (min)
                    </label>
                    <input
                      id="policy-grace"
                      type="number"
                      min={0}
                      max={60}
                      disabled={!isOwner}
                      value={clockGraceMinutes}
                      onChange={(e) => setClockGraceMinutes(e.target.value)}
                      className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="policy-overtime-threshold"
                      className="text-xs font-semibold text-[#0F172A]"
                    >
                      Alerta bolsa (min)
                    </label>
                    <input
                      id="policy-overtime-threshold"
                      type="number"
                      min={60}
                      max={12000}
                      disabled={!isOwner}
                      value={overtimeThresholdMinutes}
                      onChange={(e) => setOvertimeThresholdMinutes(e.target.value)}
                      className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white disabled:opacity-60"
                    />
                    <p className="text-[11px] tabular-nums text-[#64748B]">
                      Equivale a{' '}
                      {formatMinutesToHoursMinutes(
                        Math.max(0, Number(overtimeThresholdMinutes) || 0),
                      )}
                    </p>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] select-none">
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={requireManager2fa}
                    onChange={(e) => setRequireManager2fa(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A]"
                  />
                  <span>Exigir 2FA activo a propietarios y encargados</span>
                </label>

                {isOwner ? (
                  <button
                    type="submit"
                    disabled={savingPolicies}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-5 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
                  >
                    {savingPolicies ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Guardar políticas
                  </button>
                ) : null}
              </form>
            </div>
          ) : null}

          {/* PESTAÑA: ACCESOS */}
          {effectiveTab === 'access' ? (
            <div className="space-y-4">
              {/* Invitaciones pendientes */}
              <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                    <UserPlus className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Invitaciones pendientes ({invitations.length + invites.length})</span>
                  </div>
                  {permissions.canInviteRoles ? (
                    <button
                      type="button"
                      onClick={() => setInviteSheetOpen(true)}
                      className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Nueva
                    </button>
                  ) : null}
                </div>

                {invitations.length === 0 && invites.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-4 py-5 text-center text-sm text-[#64748B]">
                    No hay invitaciones pendientes en este momento.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0]">
                    {invitations.map((inv) => (
                      <li
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#0F172A]">
                            {inv.invited_name}{' '}
                            <span className="font-mono text-xs text-[#1E3A8A]">{inv.code}</span>
                          </p>
                          <p className="text-xs text-[#64748B]">
                            {ROLE_LABELS[inv.role]}
                            {inv.invited_email ? ` · ${inv.invited_email}` : ''} · Caduca:{' '}
                            <span className="tabular-nums">
                              {formatShortDateEs(inv.expires_at.slice(0, 10))}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyCode(inv.id, inv.code)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-[#F8FAFC]"
                          >
                            {copiedInviteId === inv.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedInviteId === inv.id ? 'Copiado' : 'Copiar'}
                          </button>
                          {!isAdvisor ? (
                            <button
                              type="button"
                              aria-label="Revocar invitación"
                              onClick={() => handleRevokeNewInvitation(inv.id)}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                    {invites.map((invite) => (
                      <li
                        key={invite.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-sm"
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
                            onClick={() => handleCopyCode(invite.id, invite.invite_code)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-[#F8FAFC]"
                          >
                            {copiedInviteId === invite.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedInviteId === invite.id ? 'Copiado' : 'Copiar'}
                          </button>
                          {!isAdvisor ? (
                            <button
                              type="button"
                              aria-label="Revocar invitación"
                              onClick={() => handleRevokeLegacyInvite(invite.id)}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Auditoría inmutable (owner y advisor) */}
              {permissions.canViewAuditLogs ? (
                <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-5">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                    <History className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Registro de auditoría ({auditLogs.length})</span>
                  </div>

                  {auditLogs.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-4 py-5 text-center text-sm text-[#64748B]">
                      Sin eventos de auditoría recientes.
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0]">
                      {auditLogs.map((log) => (
                        <li
                          key={log.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#0F172A]">
                              {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                            </p>
                            <p className="text-[#64748B]">
                              Por {memberNameByUserId.get(log.actor_id) ?? 'Usuario'}
                            </p>
                          </div>
                          <span className="shrink-0 tabular-nums text-[#64748B]">
                            {formatShortDateEs(log.created_at.slice(0, 10))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Bottom Sheets modulares */}
      <CenterSelectorSheet
        open={centerSheetOpen}
        onClose={() => setCenterSheetOpen(false)}
        organizations={organizations}
        selectedOrgId={selectedOrg?.id ?? null}
        onNotice={(msg) => setNotice(msg)}
      />

      {selectedOrg ? (
        <InviteQuickSheet
          open={inviteSheetOpen}
          onClose={() => setInviteSheetOpen(false)}
          organizationId={selectedOrg.id}
          organizationName={selectedOrg.name}
          actorId={userId}
          actorRole={actorRole}
          actorDepartmentId={currentMembership?.department_id ?? null}
          departments={departments}
          onNotice={(msg) => setNotice(msg)}
        />
      ) : null}

      {selectedOrg && selectedMember ? (
        <MemberDetailSheet
          key={selectedMember.id}
          member={selectedMember}
          onClose={() => setSelectedMemberId(null)}
          organizationId={selectedOrg.id}
          actorId={userId}
          actorRole={actorRole}
          actorDepartmentId={currentMembership?.department_id ?? null}
          permissions={permissions}
          departments={departments}
          balance={
            balancesByUser.get(selectedMember.user_id) ?? { netMinutes: 0, pendingMinutes: 0 }
          }
          overtimeThresholdMinutes={overtimeThresholdDefault}
          mfaEnabled={mfaStatusByUserId[selectedMember.user_id] ?? null}
          onNotice={(msg) => setNotice(msg)}
        />
      ) : null}
    </section>
  );
}
