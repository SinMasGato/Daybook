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
import { exportOvertimePdf, exportPayrollMonthlyPdf } from '@/lib/export/pdfReport';
import {
  buildMonthlyPayrollReport,
  buildPayrollMonthlyCsv,
  type PayrollEventInput,
  type PayrollExportMeta,
} from '@/lib/services/payrollExportService';
import type { TimeClockEntryRow } from '@/lib/services/timeClockService';
import {
  createDepartment,
  createEmployee,
  deleteDepartment,
  ensureDefaultDepartments,
  updateDepartment,
  updateEmployee,
  type DepartmentRow,
  type EmployeeRow,
  type OrganizationInviteRow,
  type OrganizationWithRole,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';
import { employeeInputSchema } from '@/lib/validation/calendar';
import {
  canManagerAccessDepartment,
  computeMemberOvertimeBalances,
  filterApprovalsForActor,
  filterRosterMembers,
  getRolePermissions,
  updateMemberHr,
  updateOrganizationPolicies,
  type AuditLogRow,
  type MemberWithProfile,
  type OrganizationInvitationRow,
} from '@/lib/services/hrService';
import { buildOvertimeCsv } from '@/lib/services/overtimeService';
import { formatMinutesToHoursMinutes, formatMonthYearEs, formatShortDateEs, getLocalDateParts } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';
import { CenterSelectorSheet } from '@/components/team/CenterSelectorSheet';
import { MemberDetailSheet } from '@/components/team/MemberDetailSheet';
import { InviteQuickSheet } from '@/components/team/InviteQuickSheet';
import { ApprovalsTab } from '@/components/team/ApprovalsTab';
import { AccessAuditTab } from '@/components/team/AccessAuditTab';
import { SquareIntegrationCard } from '@/components/SquareIntegrationCard';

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
  orgEvents?: PayrollEventInput[];
  orgClockEntries?: TimeClockEntryRow[];
  timeZone?: string;
  squareCallbackStatus?: string | null;
  initialJoinCode?: string | null;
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
  employees = [],
  auditLogs = [],
  mfaStatusByUserId = {},
  orgEvents = [],
  orgClockEntries = [],
  timeZone = 'Europe/Madrid',
  squareCallbackStatus = null,
  initialJoinCode = null,
}: TeamManagerViewProps) {
  const router = useRouter();
  const selectedOrg = organizations.find((o) => o.id === selectedOrgId) ?? null;
  const currentMembership = members.find((m) => m.user_id === userId) ?? null;
  const currentMonth = useMemo(() => getLocalDateParts(new Date(), timeZone).dateStr.slice(0, 7), [timeZone]);
  const [payrollMonth, setPayrollMonth] = useState(currentMonth);
  const [exportingPayrollPdf, setExportingPayrollPdf] = useState(false);
  const actorRole: OrganizationRole = selectedOrg?.role ?? 'employee';
  const permissions = getRolePermissions(actorRole, currentMembership?.status ?? 'active');
  const isAdvisor = actorRole === 'advisor';
  const isEmployee = actorRole === 'employee';
  const isOwner = actorRole === 'owner';
  const isCoworkerGroup = selectedOrg?.mode === 'coworker_group';
  const canManageRosterEmployees =
    isCoworkerGroup ||
    permissions.canManageAllDepartments ||
    permissions.canManageOwnDepartmentOnly;

  const [activeTab, setActiveTab] = useState<TeamTab>('roster');
  const [centerSheetOpen, setCenterSheetOpen] = useState(() => Boolean(initialJoinCode?.trim()));
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  // Filtros de Plantilla
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [showInactive, setShowInactive] = useState(false);

  // Exportaciones
  const [exportingPdf, setExportingPdf] = useState(false);

  // Departamentos
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptColor, setNewDeptColor] = useState('#1E3A8A');
  const [newDeptManagerId, setNewDeptManagerId] = useState('');
  const [busyDept, setBusyDept] = useState(false);
  const [assigningDeptId, setAssigningDeptId] = useState<string | null>(null);
  const [busyAssignKey, setBusyAssignKey] = useState<string | null>(null);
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

  // Fichas del cuadrante (sin cuenta: user_id === null)
  const [newRosterEmpName, setNewRosterEmpName] = useState('');
  const [newRosterEmpColor, setNewRosterEmpColor] = useState('#1E3A8A');
  const [newRosterEmpDeptId, setNewRosterEmpDeptId] = useState('');
  const [showInactiveRosterEmployees, setShowInactiveRosterEmployees] = useState(false);
  const [editingRosterEmpId, setEditingRosterEmpId] = useState<string | null>(null);
  const [editingRosterEmpName, setEditingRosterEmpName] = useState('');
  const [editingRosterEmpColor, setEditingRosterEmpColor] = useState('#1E3A8A');
  const [editingRosterEmpDeptId, setEditingRosterEmpDeptId] = useState('');
  const [busyRosterEmp, setBusyRosterEmp] = useState(false);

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

  const memberDeptByUserId = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of members) {
      map.set(m.user_id, m.department_id ?? null);
    }
    return map;
  }, [members]);

  const unassignedActiveCount = useMemo(
    () => activeMembers.filter((m) => !m.department_id).length,
    [activeMembers],
  );

  const unlinkedEmployees = useMemo(
    () => employees.filter((e) => e.is_active && e.user_id === null),
    [employees],
  );
  const inactiveUnlinkedEmployees = useMemo(
    () => employees.filter((e) => !e.is_active && e.user_id === null),
    [employees],
  );

  const scopedPendingEntries = useMemo(
    () =>
      filterApprovalsForActor({
        entries: overtimeEntries.filter((e) => e.status === 'pending'),
        memberDeptByUserId,
        actorRole,
        actorDepartmentId: currentMembership?.department_id ?? null,
      }),
    [overtimeEntries, memberDeptByUserId, actorRole, currentMembership?.department_id],
  );

  const availableTabs: Array<{ id: TeamTab; label: string; badge?: number }> = isAdvisor
    ? [
        { id: 'roster', label: 'Plantilla' },
        { id: 'access', label: 'Accesos' },
      ]
    : [
        { id: 'roster', label: 'Plantilla' },
        { id: 'approvals', label: 'Aprobaciones', badge: scopedPendingEntries.length || undefined },
        { id: 'structure', label: 'Estructura' },
        { id: 'access', label: 'Accesos' },
      ];

  const effectiveTab: TeamTab = availableTabs.some((t) => t.id === activeTab)
    ? activeTab
    : 'roster';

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

  async function handleToggleMemberDept(member: MemberWithProfile, deptId: string) {
    if (!selectedOrg) return;
    setError(null);
    setNotice(null);
    const key = `m-${member.id}-${deptId}`;
    setBusyAssignKey(key);
    try {
      const supabase = createClient();
      const nextDeptId = member.department_id === deptId ? null : deptId;
      const res = await updateMemberHr(supabase, {
        membershipId: member.id,
        organizationId: selectedOrg.id,
        actorId: userId,
        userId: member.user_id,
        department_id: nextDeptId,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        nextDeptId
          ? `${member.full_name} asignado al departamento.`
          : `${member.full_name} desvinculado del departamento.`,
      );
      router.refresh();
    } finally {
      setBusyAssignKey(null);
    }
  }

  async function handleToggleEmployeeDept(emp: EmployeeRow, deptId: string) {
    setError(null);
    setNotice(null);
    const key = `e-${emp.id}-${deptId}`;
    setBusyAssignKey(key);
    try {
      const supabase = createClient();
      const nextDeptId = emp.department_id === deptId ? null : deptId;
      const res = await updateEmployee(supabase, emp.id, {
        departmentId: nextDeptId,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        nextDeptId
          ? `${emp.full_name} asignado al departamento.`
          : `${emp.full_name} desvinculado del departamento.`,
      );
      router.refresh();
    } finally {
      setBusyAssignKey(null);
    }
  }

  function buildPayrollExportData(): { meta: PayrollExportMeta; rows: ReturnType<typeof buildMonthlyPayrollReport> } | null {
    if (!selectedOrg) return null;
    const safeMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth) ? payrollMonth : currentMonth;
    const [y, m] = safeMonth.split('-').map(Number);
    const now = new Date();
    const issuedLocal = getLocalDateParts(now, timeZone);
    const rows = buildMonthlyPayrollReport({
      month: safeMonth,
      timeZone,
      members,
      employees,
      departments,
      events: orgEvents,
      clockEntries: orgClockEntries,
      overtimeEntries,
    });
    const meta: PayrollExportMeta = {
      organizationName: selectedOrg.name,
      month: safeMonth,
      monthLabel: formatMonthYearEs(y, m),
      issuerName: currentMembership?.full_name ?? 'Dirección',
      issuerRoleLabel: ROLE_LABELS[selectedOrg.role],
      issuedAtIso: now.toISOString(),
      issuedAtLabel: `${formatShortDateEs(issuedLocal.dateStr)} ${issuedLocal.timeStr}`,
    };
    return { meta, rows };
  }

  function handleExportPayrollCsv() {
    const payload = buildPayrollExportData();
    if (!payload) return;
    const csv = buildPayrollMonthlyCsv(payload.rows, payload.meta);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gestoria-${payload.meta.month}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleExportPayrollPdf() {
    const payload = buildPayrollExportData();
    if (!payload) return;
    setExportingPayrollPdf(true);
    try {
      await exportPayrollMonthlyPdf({
        meta: payload.meta,
        rows: payload.rows,
        fileName: `gestoria-${payload.meta.month}.pdf`,
      });
    } finally {
      setExportingPayrollPdf(false);
    }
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

  async function handleCreateRosterEmployee(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedOrg || !canManageRosterEmployees) return;
    setError(null);
    setNotice(null);

    const parsed = employeeInputSchema.safeParse({
      full_name: newRosterEmpName,
      color: newRosterEmpColor,
      department_id: newRosterEmpDeptId || null,
      user_id: null,
      is_active: true,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Revisa los datos de la ficha.');
      return;
    }

    setBusyRosterEmp(true);
    try {
      const supabase = createClient();
      const res = await createEmployee(supabase, {
        organizationId: selectedOrg.id,
        fullName: parsed.data.full_name,
        color: parsed.data.color,
        departmentId: parsed.data.department_id ?? null,
        userId: null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNewRosterEmpName('');
      setNewRosterEmpDeptId('');
      setNotice(`Ficha «${res.data.full_name}» creada en el cuadrante.`);
      router.refresh();
    } finally {
      setBusyRosterEmp(false);
    }
  }

  async function handleSaveRosterEmployee(e: FormEvent<HTMLFormElement>, emp: EmployeeRow) {
    e.preventDefault();
    if (!canManageRosterEmployees || emp.user_id !== null) return;
    setError(null);
    setNotice(null);

    const parsed = employeeInputSchema.safeParse({
      full_name: editingRosterEmpName,
      color: editingRosterEmpColor,
      department_id: editingRosterEmpDeptId || null,
      user_id: null,
      is_active: emp.is_active,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Revisa los datos de la ficha.');
      return;
    }

    setBusyRosterEmp(true);
    try {
      const supabase = createClient();
      const res = await updateEmployee(supabase, emp.id, {
        fullName: parsed.data.full_name,
        color: parsed.data.color,
        departmentId: parsed.data.department_id ?? null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditingRosterEmpId(null);
      setNotice(`Ficha «${res.data.full_name}» actualizada.`);
      router.refresh();
    } finally {
      setBusyRosterEmp(false);
    }
  }

  async function handleToggleRosterEmployeeActive(emp: EmployeeRow, nextActive: boolean) {
    if (!canManageRosterEmployees || emp.user_id !== null) return;
    setError(null);
    setNotice(null);
    setBusyRosterEmp(true);
    try {
      const supabase = createClient();
      const res = await updateEmployee(supabase, emp.id, { isActive: nextActive });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(
        nextActive
          ? `Ficha «${emp.full_name}» reactivada en el cuadrante.`
          : `Ficha «${emp.full_name}» dada de baja en el cuadrante.`,
      );
      router.refresh();
    } finally {
      setBusyRosterEmp(false);
    }
  }

  const rosterEmployeesSection =
    selectedOrg && canManageRosterEmployees ? (
      <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A]">
              Fichas del cuadrante (sin cuenta)
            </h2>
            <p className="text-xs text-[#64748B]">
              Personas que aparecen en el cuadrante sin necesidad de tener cuenta en Daybook.
            </p>
          </div>
          <span className="rounded-full bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155] ring-1 ring-[#E2E8F0]">
            {unlinkedEmployees.length} activas
          </span>
        </div>

        <form
          onSubmit={handleCreateRosterEmployee}
          className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto]"
        >
          <input
            type="text"
            value={newRosterEmpName}
            onChange={(e) => setNewRosterEmpName(e.target.value)}
            placeholder="Nombre en el cuadrante (ej. Toñin, Naye...)"
            maxLength={120}
            className="min-h-10 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-sm"
          />
          {departments.length > 0 ? (
            <select
              aria-label="Departamento de la nueva ficha"
              value={newRosterEmpDeptId}
              onChange={(e) => setNewRosterEmpDeptId(e.target.value)}
              className="min-h-10 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-sm"
            >
              <option value="">Cocina</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          ) : null}
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Color de la ficha"
              value={newRosterEmpColor}
              onChange={(e) => setNewRosterEmpColor(e.target.value)}
              className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
            />
            <button
              type="submit"
              disabled={busyRosterEmp || !newRosterEmpName.trim()}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50 sm:flex-none"
            >
              <Plus className="h-3.5 w-3.5" />
              Crear ficha
            </button>
          </div>
        </form>

        {unlinkedEmployees.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-4 py-4 text-center text-xs text-[#64748B]">
            No hay fichas activas sin cuenta en este grupo.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-[#E2E8F0]">
            {unlinkedEmployees.map((emp) => {
              const dept = emp.department_id ? departmentNameById.get(emp.department_id) : null;
              const isEditing = editingRosterEmpId === emp.id;

              return (
                <li key={emp.id} className="p-3">
                  {isEditing ? (
                    <form
                      onSubmit={(e) => handleSaveRosterEmployee(e, emp)}
                      className="flex flex-col gap-2 sm:flex-row sm:items-center"
                    >
                      <input
                        type="color"
                        aria-label={`Color de ${emp.full_name}`}
                        value={editingRosterEmpColor}
                        onChange={(e) => setEditingRosterEmpColor(e.target.value)}
                        className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border border-[#E2E8F0] bg-white p-1"
                      />
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={editingRosterEmpName}
                        onChange={(e) => setEditingRosterEmpName(e.target.value)}
                        className="min-h-10 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-sm"
                      />
                      {departments.length > 0 ? (
                        <select
                          aria-label={`Departamento de ${emp.full_name}`}
                          value={editingRosterEmpDeptId}
                          onChange={(e) => setEditingRosterEmpDeptId(e.target.value)}
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:w-40 sm:text-sm"
                        >
                          <option value="">Cocina</option>
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="submit"
                          disabled={busyRosterEmp || !editingRosterEmpName.trim()}
                          className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
                        >
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingRosterEmpId(null)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] text-slate-500 hover:bg-[#F8FAFC]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{ backgroundColor: emp.color }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[#0F172A]">
                            {emp.full_name}
                          </p>
                          <p className="truncate text-xs text-[#64748B]">
                            {dept ? dept.name : 'Cocina'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyRosterEmp}
                          onClick={() => {
                            setEditingRosterEmpId(emp.id);
                            setEditingRosterEmpName(emp.full_name);
                            setEditingRosterEmpColor(emp.color);
                            setEditingRosterEmpDeptId(emp.department_id ?? '');
                          }}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={busyRosterEmp}
                          onClick={() => handleToggleRosterEmployeeActive(emp, false)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          Dar de baja
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {inactiveUnlinkedEmployees.length > 0 ? (
          <div className="space-y-2 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none">
              <input
                type="checkbox"
                checked={showInactiveRosterEmployees}
                onChange={(e) => setShowInactiveRosterEmployees(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A]"
              />
              Mostrar fichas dadas de baja ({inactiveUnlinkedEmployees.length})
            </label>

            {showInactiveRosterEmployees ? (
              <ul className="divide-y divide-slate-100 rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC]">
                {inactiveUnlinkedEmployees.map((emp) => {
                  const dept = emp.department_id ? departmentNameById.get(emp.department_id) : null;
                  return (
                    <li
                      key={emp.id}
                      className="flex flex-wrap items-center justify-between gap-2.5 p-3 opacity-80"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full"
                          style={{ backgroundColor: emp.color }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-700">
                            {emp.full_name}
                          </p>
                          <p className="truncate text-xs text-[#64748B]">
                            {dept ? dept.name : 'Cocina'} · Baja
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyRosterEmp}
                        onClick={() => handleToggleRosterEmployeeActive(emp, true)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        Reactivar
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    ) : null;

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
                isCoworkerGroup
                  ? 'bg-blue-50 text-[#1E3A8A] ring-1 ring-blue-200'
                  : ROLE_BADGE_CLASSES[selectedOrg.role]
              }`}
            >
              {isCoworkerGroup ? 'Grupo de compañeras' : ROLE_LABELS[selectedOrg.role]}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCenterSheetOpen(true)}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] active:scale-[0.98]"
          >
            <Plus className="h-4 w-4 text-[#1E3A8A]" />
            Nuevo grupo
          </button>

          {selectedOrg && (permissions.canInviteRoles || isCoworkerGroup) ? (
            <button
              type="button"
              onClick={() => setInviteSheetOpen(true)}
              className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] active:scale-[0.98]"
            >
              <UserPlus className="h-4 w-4" />
              {isCoworkerGroup ? 'Invitar compañera' : 'Invitar'}
            </button>
          ) : null}
        </div>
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

      {/* Vista simplificada para Grupo de compañeras (coworker_group) */}
      {!schemaPending && selectedOrg && isCoworkerGroup ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold text-[#0F172A]">Compañeros y Turnos</h1>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Todos comparten el cuadrante de turnos. Las horas extras y los temas personales de
                  cada una son 100% privados.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/settings"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#0F172A] hover:bg-white"
                >
                  Mi nombre en el cuadrante
                </Link>
                <Link
                  href="/calendar"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
                >
                  Ver cuadrante compartido
                </Link>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
            <div className="border-b border-[#E2E8F0] px-5 py-3">
              <h2 className="text-sm font-bold text-[#0F172A]">
                Integrantes del grupo ({activeMembers.length})
              </h2>
            </div>
            {activeMembers.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-[#64748B]">
                Aún no hay más compañeras. Pulsa &ldquo;Invitar compañera&rdquo; para compartir el
                enlace.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {activeMembers.map((member) => (
                  <li
                    key={member.id}
                    className="flex items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-bold text-[#0F172A]">
                        {getInitials(member.full_name)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#0F172A]">
                          {member.full_name}
                        </p>
                        {member.email ? (
                          <p className="truncate text-xs text-[#64748B]">{member.email}</p>
                        ) : null}
                      </div>
                    </div>
                    <span className="rounded-full bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#334155] ring-1 ring-[#E2E8F0]">
                      Miembro
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {rosterEmployeesSection}
        </div>
      ) : null}

      {/* Control de rol para employee */}
      {!schemaPending && selectedOrg && !isCoworkerGroup && isEmployee ? (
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
      {!schemaPending && selectedOrg && !isCoworkerGroup && !isEmployee ? (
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
                scopedPendingEntries.length > 0
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'border-[#E2E8F0] bg-white'
              }`}
            >
              <div
                className={`flex items-center gap-1.5 text-xs font-medium ${
                  scopedPendingEntries.length > 0 ? 'text-amber-800' : 'text-[#64748B]'
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Pendientes</span>
              </div>
              <p
                className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${
                  scopedPendingEntries.length > 0 ? 'text-amber-700' : 'text-[#0F172A]'
                }`}
              >
                {scopedPendingEntries.length}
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
                  {departments.length > 1 ? (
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
                      <option value="none">Cocina</option>
                    </select>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 select-none">
                      <input
                        type="checkbox"
                        checked={showInactive}
                        onChange={(e) => setShowInactive(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[#1E3A8A] focus:ring-[#1E3A8A]"
                      />
                      Mostrar bajas históricas
                    </label>

                    {departments.length > 1 && unassignedActiveCount > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setDepartmentFilter((prev) => (prev === 'none' ? 'all' : 'none'))
                        }
                        className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition ${
                          departmentFilter === 'none'
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        }`}
                      >
                        Cocina ({unassignedActiveCount})
                      </button>
                    ) : null}
                  </div>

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

              {/* Integración Square POS (solo Propietario y Encargado) */}
              {selectedOrg && (selectedOrg.role === 'owner' || selectedOrg.role === 'manager') ? (
                <SquareIntegrationCard
                  organizationId={selectedOrg.id}
                  actorRole={selectedOrg.role}
                  timeZone={timeZone}
                  initialCallbackStatus={squareCallbackStatus}
                />
              ) : null}

              {/* Informe mensual para Gestoría */}
              {permissions.canViewTeam && selectedOrg ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0F172A]">Informe mensual para Gestoría</p>
                    <p className="text-[11px] text-[#64748B]">
                      Agrupado por empleado (excluye registros anulados y rechazados).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="month"
                      aria-label="Mes del informe para Gestoría"
                      value={payrollMonth}
                      onChange={(e) => setPayrollMonth(e.target.value)}
                      className="min-h-10 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-base tabular-nums text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white sm:text-xs"
                    />
                    <button
                      type="button"
                      disabled={exportingPayrollPdf}
                      onClick={handleExportPayrollPdf}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-60"
                    >
                      {exportingPayrollPdf ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileText className="h-3.5 w-3.5" />
                      )}
                      PDF Gestoría
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPayrollCsv}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC]"
                    >
                      <Download className="h-3.5 w-3.5 text-[#64748B]" />
                      CSV Gestoría
                    </button>
                  </div>
                </div>
              ) : null}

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
                                {dept ? dept.name : 'Cocina'} ·{' '}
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

              {rosterEmployeesSection}
            </div>
          ) : null}

          {/* PESTAÑA: APROBACIONES */}
          {effectiveTab === 'approvals' ? (
            <ApprovalsTab
              organizationId={selectedOrg.id}
              organizationName={selectedOrg.name}
              actorId={userId}
              actorRole={actorRole}
              actorDepartmentId={currentMembership?.department_id ?? null}
              overtimeEntries={overtimeEntries}
              members={members}
              departments={departments}
              onNotice={(msg) => {
                setError(null);
                setNotice(msg);
              }}
              onError={(msg) => {
                setNotice(null);
                setError(msg);
              }}
            />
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
                            (() => {
                              const assignedMembers = activeMembers.filter(
                                (m) => m.department_id === dept.id,
                              );
                              const assignedUnlinked = unlinkedEmployees.filter(
                                (e) => e.department_id === dept.id,
                              );
                              const totalAssigned = assignedMembers.length + assignedUnlinked.length;
                              const assignedNames = [
                                ...assignedMembers.map((m) => m.full_name),
                                ...assignedUnlinked.map((e) => e.full_name),
                              ];
                              const canAssignDept = canManagerAccessDepartment(
                                currentMembership?.department_id ?? null,
                                dept.id,
                                actorRole,
                              );
                              const isAssignOpen = assigningDeptId === dept.id;

                              return (
                                <div className="space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2.5">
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
                                        <p className="truncate text-xs text-slate-600">
                                          Equipo asignado ({totalAssigned})
                                          {assignedNames.length > 0
                                            ? `: ${assignedNames.join(', ')}`
                                            : ': sin personal aún'}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                      {canAssignDept ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setAssigningDeptId((prev) =>
                                              prev === dept.id ? null : dept.id,
                                            )
                                          }
                                          className={`inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
                                            isAssignOpen
                                              ? 'border-[#0F172A] bg-[#0F172A] text-white'
                                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-slate-100'
                                          }`}
                                        >
                                          <Users className="h-3.5 w-3.5" />
                                          Asignar personal
                                        </button>
                                      ) : null}

                                      {isOwner ? (
                                        <>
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
                                        </>
                                      ) : null}
                                    </div>
                                  </div>

                                  {isAssignOpen ? (
                                    <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                                      <p className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                                        Pulsa para asignar o desvincular de {dept.name}
                                      </p>
                                      <div className="flex flex-wrap gap-1.5">
                                        {activeMembers.map((m) => {
                                          const isHere = m.department_id === dept.id;
                                          const otherDeptName =
                                            !isHere && m.department_id
                                              ? departmentNameById.get(m.department_id)?.name
                                              : null;
                                          const isBusy = busyAssignKey === `m-${m.id}-${dept.id}`;
                                          return (
                                            <button
                                              key={m.id}
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() => handleToggleMemberDept(m, dept.id)}
                                              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                                                isHere
                                                  ? 'border-[#1E3A8A]/30 bg-blue-50 text-[#1E3A8A] hover:bg-blue-100'
                                                  : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#1E3A8A]/40'
                                              }`}
                                            >
                                              {isBusy ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : isHere ? (
                                                <Check className="h-3 w-3" />
                                              ) : (
                                                <Plus className="h-3 w-3 text-[#64748B]" />
                                              )}
                                              <span>
                                                {isHere ? `En ${dept.name}: ` : ''}
                                                {m.full_name}
                                              </span>
                                              {otherDeptName ? (
                                                <span className="text-[10px] font-normal text-[#64748B]">
                                                  ({otherDeptName})
                                                </span>
                                              ) : null}
                                            </button>
                                          );
                                        })}

                                        {unlinkedEmployees.map((emp) => {
                                          const isHere = emp.department_id === dept.id;
                                          const otherDeptName =
                                            !isHere && emp.department_id
                                              ? departmentNameById.get(emp.department_id)?.name
                                              : null;
                                          const isBusy = busyAssignKey === `e-${emp.id}-${dept.id}`;
                                          return (
                                            <button
                                              key={emp.id}
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() => handleToggleEmployeeDept(emp, dept.id)}
                                              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border border-dashed px-3 text-xs font-semibold transition disabled:opacity-50 ${
                                                isHere
                                                  ? 'border-[#1E3A8A]/40 bg-blue-50 text-[#1E3A8A] hover:bg-blue-100'
                                                  : 'border-slate-300 bg-white text-slate-700 hover:border-[#1E3A8A]/40'
                                              }`}
                                            >
                                              {isBusy ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : isHere ? (
                                                <Check className="h-3 w-3" />
                                              ) : (
                                                <Plus className="h-3 w-3 text-[#64748B]" />
                                              )}
                                              <span>
                                                {emp.full_name}
                                                <span className="ml-1 text-[10px] font-normal text-[#64748B]">
                                                  (ficha)
                                                </span>
                                              </span>
                                              {otherDeptName ? (
                                                <span className="text-[10px] font-normal text-[#64748B]">
                                                  ({otherDeptName})
                                                </span>
                                              ) : null}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })()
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
            <AccessAuditTab
              organizationId={selectedOrg.id}
              organizationName={selectedOrg.name}
              actorId={userId}
              isAdvisor={isAdvisor}
              canInviteRoles={permissions.canInviteRoles}
              requireManager2faPolicy={selectedOrg.require_manager_2fa ?? true}
              invitations={invitations}
              legacyInvites={invites}
              members={members}
              mfaStatusByUserId={mfaStatusByUserId}
              auditLogs={auditLogs}
              canViewAuditLogs={permissions.canViewAuditLogs}
              onOpenInviteSheet={() => setInviteSheetOpen(true)}
              onNotice={(msg) => {
                setError(null);
                setNotice(msg);
              }}
              onError={(msg) => {
                setNotice(null);
                setError(msg);
              }}
            />
          ) : null}
        </>
      ) : null}

      {/* Bottom Sheets modulares */}
      <CenterSelectorSheet
        open={centerSheetOpen}
        onClose={() => setCenterSheetOpen(false)}
        organizations={organizations}
        selectedOrgId={selectedOrg?.id ?? null}
        initialJoinCode={initialJoinCode}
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
