'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Loader2,
  Mail,
  Phone,
  ShieldAlert,
  UserMinus,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  canManagerAccessDepartment,
  deactivateOrganizationMember,
  updateMemberHr,
  type MemberWithProfile,
  type RolePermissions,
} from '@/lib/services/hrService';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import { formatMinutesToHoursMinutes, formatShortDateEs } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';

interface MemberDetailSheetProps {
  member: MemberWithProfile | null;
  onClose: () => void;
  organizationId: string;
  actorId: string;
  actorRole: OrganizationRole;
  actorDepartmentId: string | null;
  permissions: RolePermissions;
  departments: DepartmentRow[];
  balance: { netMinutes: number; pendingMinutes: number };
  overtimeThresholdMinutes: number;
  mfaEnabled: boolean | null;
  onNotice?: (message: string) => void;
  resolvedDisplayName?: string;
  unlinkedEmployees?: EmployeeRow[];
  onLinkEmployeeToMember?: (params: {
    employeeId: string;
    targetUserId: string;
  }) => Promise<void>;
}

const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Propietario',
  manager: 'Encargado',
  employee: 'Empleado',
  advisor: 'Gestoría',
};

const ROLE_BADGE_CLASSES: Record<OrganizationRole, string> = {
  owner: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  manager: 'bg-blue-50 text-brand-primary ring-1 ring-blue-200',
  employee: 'bg-surface-muted text-slate-600 ring-1 ring-[#E2E8F0]',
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

export function MemberDetailSheet({
  member,
  onClose,
  organizationId,
  actorId,
  actorRole,
  actorDepartmentId,
  permissions,
  departments,
  balance,
  overtimeThresholdMinutes,
  mfaEnabled,
  onNotice,
  resolvedDisplayName,
}: MemberDetailSheetProps) {
  const router = useRouter();
  const [departmentId, setDepartmentId] = useState(member?.department_id ?? '');
  const [jobTitle, setJobTitle] = useState(member?.job_title ?? '');
  const [weeklyHours, setWeeklyHours] = useState(
    String(member?.weekly_contract_hours ?? 40),
  );
  const [role, setRole] = useState<OrganizationRole>(member?.role ?? 'employee');
  const [saving, setSaving] = useState(false);

  const [confirmStep, setConfirmStep] = useState<'idle' | 'confirm'>('idle');
  const [deactivateReason, setDeactivateReason] = useState('');
  const [deactivating, setDeactivating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!member) return null;

  const isInactive = (member.status ?? 'active') === 'inactive';
  const isManagerRole = member.role === 'owner' || member.role === 'manager';
  const highOvertime = balance.netMinutes > overtimeThresholdMinutes;

  const canEdit =
    !isInactive &&
    !permissions.isReadOnly &&
    (permissions.canManageAllDepartments ||
      (permissions.canManageOwnDepartmentOnly &&
        member.role === 'employee' &&
        canManagerAccessDepartment(actorDepartmentId, member.department_id ?? null, actorRole)));

  const canDeactivate =
    !isInactive && permissions.canOffboardMembers && member.user_id !== actorId;

  const deptName =
    departments.find((d) => d.id === member.department_id)?.name ?? 'Cocina';

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!member) return;
    setError(null);
    setSaving(true);

    try {
      const parsedHours = Number(weeklyHours);
      const supabase = createClient();
      const result = await updateMemberHr(supabase, {
        membershipId: member.id,
        organizationId,
        actorId,
        userId: member.user_id,
        department_id: departmentId || null,
        job_title: jobTitle.trim() || null,
        weekly_contract_hours: Number.isFinite(parsedHours) ? parsedHours : 40,
        role: permissions.canChangeRoles ? role : undefined,
      });

      if (!result.ok) {
        setError(result.error);
        return;
      }

      onNotice?.(`Ficha de "${member.full_name}" actualizada.`);
      onClose();
      router.refresh();
    } catch {
      setError('Error de conexión al guardar la ficha.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate() {
    if (!member) return;
    setError(null);
    setDeactivating(true);

    try {
      const supabase = createClient();
      const result = await deactivateOrganizationMember(supabase, member.id, deactivateReason);
      if (!result.ok) {
        setError(result.error);
        return;
      }

      onNotice?.(`"${member.full_name}" dado de baja. Histórico conservado.`);
      onClose();
      router.refresh();
    } catch {
      setError('Error de conexión al procesar la baja.');
    } finally {
      setDeactivating(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border-subtle bg-surface-card shadow-xl sm:rounded-2xl">
        {/* Handle móvil */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-slate-300" />
        </div>

        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-sm font-bold text-white">
              {getInitials(resolvedDisplayName ?? member.full_name)}
            </div>
            <div className="min-w-0">
              <h2
                id="member-detail-title"
                className="truncate text-base font-bold text-ink"
              >
                {resolvedDisplayName ?? member.full_name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    ROLE_BADGE_CLASSES[member.role]
                  }`}
                >
                  {ROLE_LABELS[member.role]}
                </span>
                {isInactive ? (
                  <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                    Inactivo
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ficha de empleado"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Contenido */}
        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700"
            >
              {error}
            </div>
          ) : null}

          {/* Alertas discretas */}
          {highOvertime || (isManagerRole && mfaEnabled === false) ? (
            <div className="space-y-1.5">
              {highOvertime ? (
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    Bolsa acumulada alta ({formatMinutesToHoursMinutes(balance.netMinutes)}).
                  </span>
                </div>
              ) : null}
              {isManagerRole && mfaEnabled === false ? (
                <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>Mando sin verificación en dos pasos (2FA) activa.</span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Datos de contacto y resumen */}
          <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border-subtle bg-surface-muted p-3.5 text-sm">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-ink-subtle uppercase">
                Saldo bolsa
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-ink">
                {balance.netMinutes < 0 ? '-' : ''}
                {formatMinutesToHoursMinutes(Math.abs(balance.netMinutes))}
              </p>
              {balance.pendingMinutes > 0 ? (
                <p className="text-[11px] tabular-nums text-amber-700">
                  {formatMinutesToHoursMinutes(balance.pendingMinutes)} pendientes
                </p>
              ) : null}
            </div>
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-ink-subtle uppercase">
                Contrato / Alta
              </p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-ink">
                {member.weekly_contract_hours ?? 40}h/sem
              </p>
              <p className="text-[11px] tabular-nums text-ink-subtle">
                Alta: {formatShortDateEs(member.created_at.slice(0, 10))}
              </p>
            </div>
            <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-border-subtle pt-2.5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-ink-subtle" />
                {member.email ?? 'Sin correo registrado'}
              </span>
              {member.phone ? (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-ink-subtle" />
                  {member.phone}
                </span>
              ) : null}
            </div>
          </div>

          {/* Formulario de edición o vista solo lectura */}
          {canEdit ? (
            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="member-dept"
                    className="text-xs font-semibold text-ink"
                  >
                    Departamento
                  </label>
                  <select
                    id="member-dept"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                  >
                    <option value="">Cocina</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="member-hours"
                    className="text-xs font-semibold text-ink"
                  >
                    Horas semanales
                  </label>
                  <input
                    id="member-hours"
                    type="number"
                    min={1}
                    max={80}
                    step={0.5}
                    value={weeklyHours}
                    onChange={(e) => setWeeklyHours(e.target.value)}
                    className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="member-job-title"
                  className="text-xs font-semibold text-ink"
                >
                  Puesto
                </label>
                <input
                  id="member-job-title"
                  type="text"
                  maxLength={80}
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Ej. Jefe de cocina, Camarero..."
                  className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                />
              </div>

              {permissions.canChangeRoles ? (
                <div className="space-y-1">
                  <label
                    htmlFor="member-role"
                    className="text-xs font-semibold text-ink"
                  >
                    Rol en el centro
                  </label>
                  <select
                    id="member-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as OrganizationRole)}
                    className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                  >
                    <option value="employee">Empleado</option>
                    <option value="manager">Encargado</option>
                    <option value="advisor">Gestoría (solo lectura)</option>
                    <option value="owner">Propietario</option>
                  </select>
                </div>
              ) : null}

              <button
                type="submit"
                disabled={saving}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Guardar cambios
              </button>
            </form>
          ) : (
            <div className="space-y-1 rounded-xl border border-border-subtle bg-surface-card p-3.5 text-sm text-slate-600">
              <p>
                <span className="font-semibold text-ink">Departamento:</span> {deptName}
              </p>
              <p>
                <span className="font-semibold text-ink">Puesto:</span>{' '}
                {member.job_title ?? 'Sin especificar'}
              </p>
              {isInactive && member.deactivated_at ? (
                <p className="text-xs tabular-nums text-slate-500">
                  Baja registrada el {formatShortDateEs(member.deactivated_at.slice(0, 10))}.
                </p>
              ) : null}
            </div>
          )}

          {/* Baja lógica en 2 pasos (solo propietario) */}
          {canDeactivate ? (
            <div className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
              {confirmStep === 'idle' ? (
                <button
                  type="button"
                  onClick={() => setConfirmStep('confirm')}
                  className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-rose-200 bg-surface-card px-3 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                >
                  <UserMinus className="h-4 w-4" />
                  Dar de baja del centro
                </button>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-rose-800">
                    La baja desactiva el acceso al centro pero conserva el histórico legal de 4
                    años. Indica el motivo:
                  </p>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={300}
                    value={deactivateReason}
                    onChange={(e) => setDeactivateReason(e.target.value)}
                    placeholder="Ej. Fin de contrato temporal"
                    className="min-h-11 w-full rounded-lg border border-rose-200 bg-surface-card px-3.5 text-base text-ink outline-none focus:border-rose-500"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmStep('idle');
                        setDeactivateReason('');
                      }}
                      className="min-h-10 rounded-lg border border-border-subtle bg-surface-card px-3 text-sm font-semibold text-slate-700 hover:bg-surface-muted"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={deactivating || deactivateReason.trim().length < 3}
                      onClick={handleDeactivate}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      {deactivating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      Confirmar baja
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
