'use client';

import { useState, type FormEvent } from 'react';
import {
  Building2,
  Check,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { DepartmentRow, EmployeeRow } from '@/lib/services/organizationService';
import {
  canManagerAccessDepartment,
  type MemberWithProfile,
} from '@/lib/services/hrService';
import { formatMinutesToHoursMinutes } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';

interface StructureTabProps {
  organizationId?: string;
  organizationName?: string;
  isCoworkerGroup?: boolean;
  onSwitchToCoworkerGroup?: () => Promise<boolean>;
  departments: DepartmentRow[];
  activeMembers: MemberWithProfile[];
  unlinkedEmployees: EmployeeRow[];
  onLinkEmployeeToMember?: (params: {
    employeeId: string;
    targetUserId: string;
  }) => Promise<void>;
  managerCandidates: MemberWithProfile[];
  memberNameByUserId: Map<string, string>;
  departmentNameById: Map<string, { name: string; color: string }>;
  currentMembership: MemberWithProfile | null;
  actorRole: OrganizationRole;
  isOwner: boolean;
  busyDept: boolean;
  busyAssignKey: string | null;
  assigningDeptId: string | null;
  setAssigningDeptId: React.Dispatch<React.SetStateAction<string | null>>;
  newDeptName: string;
  setNewDeptName: (value: string) => void;
  newDeptColor: string;
  setNewDeptColor: (value: string) => void;
  newDeptManagerId: string;
  setNewDeptManagerId: (value: string) => void;
  editingDeptId: string | null;
  setEditingDeptId: (value: string | null) => void;
  editingDeptName: string;
  setEditingDeptName: (value: string) => void;
  editingDeptColor: string;
  setEditingDeptColor: (value: string) => void;
  editingDeptManagerId: string;
  setEditingDeptManagerId: (value: string) => void;
  onCreateDefaultDepartments: () => void;
  onCreateDepartment: (e: FormEvent<HTMLFormElement>) => void;
  onSaveDepartment: (e: FormEvent<HTMLFormElement>) => void;
  onDeleteDepartment: (dept: DepartmentRow) => void;
  onToggleMemberDept: (member: MemberWithProfile, deptId: string) => void;
  onToggleEmployeeDept: (emp: EmployeeRow, deptId: string) => void;
  minRestHours: string;
  setMinRestHours: (value: string) => void;
  clockGraceMinutes: string;
  setClockGraceMinutes: (value: string) => void;
  overtimeThresholdMinutes: string;
  setOvertimeThresholdMinutes: (value: string) => void;
  requireManager2fa: boolean;
  setRequireManager2fa: (value: boolean) => void;
  savingPolicies: boolean;
  onSavePolicies: (e: FormEvent<HTMLFormElement>) => void;
}

export function StructureTab(props: StructureTabProps) {
  const {
    organizationName,
    isCoworkerGroup = false,
    onSwitchToCoworkerGroup,
    departments,
    activeMembers,
    unlinkedEmployees,
    managerCandidates,
    memberNameByUserId,
    departmentNameById,
    currentMembership,
    actorRole,
    isOwner,
    busyDept,
    busyAssignKey,
    assigningDeptId,
    setAssigningDeptId,
    newDeptName,
    setNewDeptName,
    newDeptColor,
    setNewDeptColor,
    newDeptManagerId,
    setNewDeptManagerId,
    editingDeptId,
    setEditingDeptId,
    editingDeptName,
    setEditingDeptName,
    editingDeptColor,
    setEditingDeptColor,
    editingDeptManagerId,
    setEditingDeptManagerId,
    onCreateDefaultDepartments: handleCreateDefaultDepartments,
    onCreateDepartment: handleCreateDepartment,
    onSaveDepartment: handleSaveDepartment,
    onDeleteDepartment: handleDeleteDepartment,
    onToggleMemberDept: handleToggleMemberDept,
    onToggleEmployeeDept: handleToggleEmployeeDept,
    minRestHours,
    setMinRestHours,
    clockGraceMinutes,
    setClockGraceMinutes,
    overtimeThresholdMinutes,
    setOvertimeThresholdMinutes,
    requireManager2fa,
    setRequireManager2fa,
    savingPolicies,
    onSavePolicies: handleSavePolicies,
  } = props;

  const [confirmModeSwitch, setConfirmModeSwitch] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  async function handleConfirmModeSwitch() {
    if (!onSwitchToCoworkerGroup) return;
    setSwitchingMode(true);
    try {
      const ok = await onSwitchToCoworkerGroup();
      if (ok) {
        setConfirmModeSwitch(false);
      }
    } finally {
      setSwitchingMode(false);
    }
  }

  return (
            <div className="space-y-4">
              {/* Departamentos */}
              <div className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-ink">
                    <Building2 className="h-4 w-4 text-brand-primary" />
                    <span>Departamentos ({departments.length})</span>
                  </div>
                  {departments.length === 0 && isOwner ? (
                    <button
                      type="button"
                      disabled={busyDept}
                      onClick={handleCreateDefaultDepartments}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#1E3A8A]/30 bg-blue-50 px-3 text-xs font-semibold text-brand-primary hover:bg-blue-100 disabled:opacity-50"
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
                      className="min-h-11 rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                    />
                    <select
                      aria-label="Responsable del departamento"
                      value={newDeptManagerId}
                      onChange={(e) => setNewDeptManagerId(e.target.value)}
                      className="min-h-11 rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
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
                        className="h-11 w-11 shrink-0 cursor-pointer rounded-lg border border-border-subtle bg-surface-card p-1"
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
                  <p className="rounded-xl border border-dashed border-border-subtle bg-surface-muted px-4 py-4 text-center text-sm text-ink-subtle">
                    No hay departamentos creados todavía.
                  </p>
                ) : (
                  <ul className="divide-y divide-border-subtle rounded-xl border border-border-subtle">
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
                                className="h-10 w-10 cursor-pointer rounded-lg border border-border-subtle bg-surface-card p-1"
                              />
                              <input
                                type="text"
                                value={editingDeptName}
                                onChange={(e) => setEditingDeptName(e.target.value)}
                                className="min-h-10 flex-1 rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                              />
                              <select
                                value={editingDeptManagerId}
                                onChange={(e) => setEditingDeptManagerId(e.target.value)}
                                className="min-h-10 rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card sm:w-44"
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
                                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle text-slate-500 hover:bg-surface-muted"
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
                                        <p className="truncate text-sm font-semibold text-ink">
                                          {dept.name}
                                        </p>
                                        <p className="truncate text-xs text-ink-subtle">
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
                                              : 'border-border-subtle bg-surface-muted text-ink hover:bg-slate-100'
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
                                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface-card text-slate-600 hover:bg-surface-muted"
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
                                    <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-muted p-3">
                                      <p className="text-[11px] font-semibold tracking-wider text-ink-subtle uppercase">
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
                                                  ? 'border-[#1E3A8A]/30 bg-blue-50 text-brand-primary hover:bg-blue-100'
                                                  : 'border-border-subtle bg-surface-card text-ink hover:border-[#1E3A8A]/40'
                                              }`}
                                            >
                                              {isBusy ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : isHere ? (
                                                <Check className="h-3 w-3" />
                                              ) : (
                                                <Plus className="h-3 w-3 text-ink-subtle" />
                                              )}
                                              <span>
                                                {isHere ? `En ${dept.name}: ` : ''}
                                                {m.full_name}
                                              </span>
                                              {otherDeptName ? (
                                                <span className="text-[10px] font-normal text-ink-subtle">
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
                                                  ? 'border-[#1E3A8A]/40 bg-blue-50 text-brand-primary hover:bg-blue-100'
                                                  : 'border-slate-300 bg-surface-card text-slate-700 hover:border-[#1E3A8A]/40'
                                              }`}
                                            >
                                              {isBusy ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : isHere ? (
                                                <Check className="h-3 w-3" />
                                              ) : (
                                                <Plus className="h-3 w-3 text-ink-subtle" />
                                              )}
                                              <span>
                                                {emp.full_name}
                                                <span className="ml-1 text-[10px] font-normal text-ink-subtle">
                                                  (ficha)
                                                </span>
                                              </span>
                                              {otherDeptName ? (
                                                <span className="text-[10px] font-normal text-ink-subtle">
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
                className="space-y-4 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-ink">
                    <ShieldCheck className="h-4 w-4 text-brand-primary" />
                    <span>Políticas del centro</span>
                  </div>
                  {!isOwner ? (
                    <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink-subtle ring-1 ring-[#E2E8F0]">
                      Solo lectura
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="policy-rest-hours"
                      className="text-xs font-semibold text-ink"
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
                      className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="policy-grace"
                      className="text-xs font-semibold text-ink"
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
                      className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card disabled:opacity-60"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="policy-overtime-threshold"
                      className="text-xs font-semibold text-ink"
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
                      className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base tabular-nums text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card disabled:opacity-60"
                    />
                    <p className="text-[11px] tabular-nums text-ink-subtle">
                      Equivale a{' '}
                      {formatMinutesToHoursMinutes(
                        Math.max(0, Number(overtimeThresholdMinutes) || 0),
                      )}
                    </p>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-subtle bg-surface-muted px-3.5 py-2.5 text-sm text-ink select-none">
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={requireManager2fa}
                    onChange={(e) => setRequireManager2fa(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-[#1E3A8A]"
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

              {/* Modo de privacidad del grupo (solo propietario en modo company) */}
              {isOwner && !isCoworkerGroup && onSwitchToCoworkerGroup ? (
                <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 shadow-xs sm:p-5">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-amber-950">
                      Modo de privacidad del grupo
                    </h3>
                    <p className="text-xs text-amber-900">
                      Convierte {organizationName ? `«${organizationName}»` : 'este espacio'} a{' '}
                      <strong>Grupo compartido</strong>: solo se compartirán los horarios y las
                      horas extras de cada compañero pasarán a ser 100% privadas.
                    </p>
                  </div>

                  {!confirmModeSwitch ? (
                    <button
                      type="button"
                      onClick={() => setConfirmModeSwitch(true)}
                      className="inline-flex min-h-10 items-center justify-center rounded-lg border border-amber-300 bg-surface-card px-4 text-xs font-semibold text-amber-950 transition hover:bg-amber-100"
                    >
                      Pasar a Grupo compartido
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={switchingMode}
                        onClick={() => void handleConfirmModeSwitch()}
                        className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
                      >
                        {switchingMode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        Confirmar cambio a Grupo compartido
                      </button>
                      <button
                        type="button"
                        disabled={switchingMode}
                        onClick={() => setConfirmModeSwitch(false)}
                        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink-subtle hover:bg-surface-muted disabled:opacity-50"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
  );
}
