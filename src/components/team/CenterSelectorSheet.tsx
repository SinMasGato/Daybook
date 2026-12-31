'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Check, KeyRound, Loader2, Plus, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  createOrganization,
  joinOrganizationByCode,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { redeemOrganizationInvitation } from '@/lib/services/hrService';
import type { OrganizationMode, OrganizationRole } from '@/types/database';

interface CenterSelectorSheetProps {
  open: boolean;
  onClose: () => void;
  organizations: OrganizationWithRole[];
  selectedOrgId: string | null;
  initialJoinCode?: string | null;
  onNotice?: (message: string) => void;
}

const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Propietario',
  manager: 'Encargado',
  employee: 'Empleado',
  advisor: 'Gestoría',
};

export function CenterSelectorSheet({
  open,
  onClose,
  organizations,
  selectedOrgId,
  initialJoinCode = null,
  onNotice,
}: CenterSelectorSheetProps) {
  const router = useRouter();
  const [orgName, setOrgName] = useState('');
  const [orgMode, setOrgMode] = useState<OrganizationMode>('coworker_group');
  const [joinCode, setJoinCode] = useState(() => initialJoinCode?.trim().toUpperCase() ?? '');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [joiningOrg, setJoiningOrg] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleCreateOrg(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setCreatingOrg(true);

    try {
      const supabase = createClient();
      const result = await createOrganization(supabase, orgName, orgMode);
      if (!result.ok) {
        setError(result.error);
        return;
      }

      setOrgName('');
      onNotice?.(
        orgMode === 'coworker_group'
          ? `Grupo de compañeras "${result.data.name}" creado.`
          : `Centro "${result.data.name}" creado.`,
      );
      onClose();
      router.push(`/team?org=${result.data.id}`);
      router.refresh();
    } catch {
      setError('Error de conexión al crear el centro.');
    } finally {
      setCreatingOrg(false);
    }
  }

  async function handleJoinOrg(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setJoiningOrg(true);

    try {
      const supabase = createClient();
      const code = joinCode.trim().toUpperCase();
      let result = await redeemOrganizationInvitation(supabase, code);

      // Fallback compatible si falta la migración 010 o el código pertenece al flujo clásico
      if (!result.ok) {
        const lowerErr = result.error.toLowerCase();
        const shouldFallback =
          result.code === 'MISSING_SCHEMA' ||
          lowerErr.includes('no encontrado') ||
          lowerErr.includes('function');
        if (shouldFallback) {
          result = await joinOrganizationByCode(supabase, code);
        }
      }

      if (!result.ok) {
        setError(result.error);
        return;
      }

      setJoinCode('');
      onNotice?.(`Te has unido a "${result.data.name}".`);
      onClose();
      router.push(`/team?org=${result.data.id}`);
      router.refresh();
    } catch {
      setError('Error de conexión al unirte al centro.');
    } finally {
      setJoiningOrg(false);
    }
  }

  function handleSelectOrg(orgId: string) {
    onClose();
    if (orgId !== selectedOrgId) {
      router.push(`/team?org=${orgId}`);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="center-selector-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border-subtle bg-surface-card shadow-xl sm:rounded-2xl">
        {/* Handle móvil */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-brand-primary" />
            <h2 id="center-selector-title" className="text-base font-bold text-ink">
              Grupos y centros
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector de centro"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-5 py-4">
          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700"
            >
              {error}
            </div>
          ) : null}

          {/* Lista de centros */}
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wider text-ink-subtle uppercase">
              Tus centros ({organizations.length})
            </p>
            {organizations.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-subtle bg-surface-muted px-4 py-4 text-center text-sm text-ink-subtle">
                Aún no tienes ningún centro asignado.
              </p>
            ) : (
              <ul className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface-card">
                {organizations.map((org) => {
                  const isSelected = org.id === selectedOrgId;
                  return (
                    <li key={org.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectOrg(org.id)}
                        className={`flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition ${
                          isSelected ? 'bg-surface-muted' : 'hover:bg-surface-muted'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">
                            {org.name}
                          </p>
                          <p className="text-xs text-ink-subtle">{ROLE_LABELS[org.role]}</p>
                        </div>
                        {isSelected ? (
                          <Check className="h-4 w-4 shrink-0 text-brand-primary" />
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Crear nuevo centro */}
          <form onSubmit={handleCreateOrg} className="space-y-2.5 border-t border-border-subtle pt-4">
            <label
              htmlFor="new-org-name"
              className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-ink-subtle uppercase"
            >
              <Plus className="h-3.5 w-3.5" />
              Crear nuevo grupo o centro
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setOrgMode('coworker_group')}
                className={`rounded-lg border p-2.5 text-left transition ${
                  orgMode === 'coworker_group'
                    ? 'border-[#1E3A8A] bg-blue-50/70 ring-1 ring-[#1E3A8A]/20'
                    : 'border-border-subtle bg-surface-muted hover:bg-surface-card'
                }`}
              >
                <p className="text-xs font-bold text-ink">Grupo de compañeras</p>
                <p className="mt-0.5 text-[11px] text-ink-subtle">
                  Horarios compartidos, horas extras 100% privadas, sin 2FA obligatorio.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setOrgMode('company')}
                className={`rounded-lg border p-2.5 text-left transition ${
                  orgMode === 'company'
                    ? 'border-[#1E3A8A] bg-blue-50/70 ring-1 ring-[#1E3A8A]/20'
                    : 'border-border-subtle bg-surface-muted hover:bg-surface-card'
                }`}
              >
                <p className="text-xs font-bold text-ink">Empresa / Restaurante</p>
                <p className="mt-0.5 text-[11px] text-ink-subtle">
                  Control de encargados, aprobaciones, gestoría y 2FA reforzado.
                </p>
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="new-org-name"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Nombre del local o empresa"
                className="min-h-11 flex-1 rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none transition focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
              <button
                type="submit"
                disabled={creatingOrg || orgName.trim().length < 2}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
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

          {/* Unirse con código */}
          <form onSubmit={handleJoinOrg} className="space-y-2.5 border-t border-border-subtle pt-4">
            <label
              htmlFor="join-org-code"
              className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-ink-subtle uppercase"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Unirse con código
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="join-org-code"
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="DBK-XXXXXX"
                className="min-h-11 flex-1 rounded-lg border border-border-subtle bg-surface-muted px-3.5 font-mono text-base uppercase text-ink outline-none transition focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
              <button
                type="submit"
                disabled={joiningOrg || !joinCode.trim()}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-4 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
              >
                {joiningOrg ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Unirme
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
