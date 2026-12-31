'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, Loader2, MessageCircle, UserPlus, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { buildWhatsAppInviteUrl, createOrganizationInvitation } from '@/lib/services/hrService';
import type { DepartmentRow } from '@/lib/services/organizationService';
import type { OrganizationRole } from '@/types/database';

interface InviteQuickSheetProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  organizationName: string;
  actorId: string;
  actorRole: OrganizationRole;
  actorDepartmentId: string | null;
  departments: DepartmentRow[];
  isCoworkerGroup?: boolean;
  onNotice?: (message: string) => void;
}

export function InviteQuickSheet({
  open,
  onClose,
  organizationId,
  organizationName,
  actorId,
  actorRole,
  actorDepartmentId,
  departments,
  isCoworkerGroup = false,
  onNotice,
}: InviteQuickSheetProps) {
  const router = useRouter();
  const isOwner = actorRole === 'owner';

  const [invitedName, setInvitedName] = useState('');
  const [invitedEmail, setInvitedEmail] = useState('');
  const [role, setRole] = useState<OrganizationRole>('employee');
  const [departmentId, setDepartmentId] = useState(
    !isOwner && actorDepartmentId ? actorDepartmentId : '',
  );
  const [jobTitle, setJobTitle] = useState('');
  const [weeklyHours, setWeeklyHours] = useState('40');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  function resetAndClose() {
    setError(null);
    setCreatedCode(null);
    setCopied(false);
    setInvitedName('');
    setInvitedEmail('');
    setJobTitle('');
    setWeeklyHours('40');
    setRole('employee');
    setDepartmentId(!isOwner && actorDepartmentId ? actorDepartmentId : '');
    onClose();
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const parsedHours = Number(weeklyHours);
      const supabase = createClient();
      const result = await createOrganizationInvitation(
        supabase,
        {
          organization_id: organizationId,
          invited_name: invitedName,
          invited_email: invitedEmail.trim() || null,
          role: isCoworkerGroup ? 'employee' : isOwner ? role : 'employee',
          department_id: isCoworkerGroup ? null : isOwner ? departmentId || null : actorDepartmentId,
          job_title: isCoworkerGroup ? null : jobTitle.trim() || null,
          weekly_contract_hours: isCoworkerGroup
            ? 40
            : Number.isFinite(parsedHours)
              ? parsedHours
              : 40,
          expires_in_hours: 48,
        },
        actorId,
      );

      if (!result.ok) {
        setError(result.error);
        return;
      }

      setCreatedCode(result.data.code);
      onNotice?.(`Invitación creada para ${result.data.invited_name}.`);
      router.refresh();
    } catch {
      setError('Error de conexión al generar la invitación.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!createdCode) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = origin ? `\n${origin}/team?code=${encodeURIComponent(createdCode)}` : '';
    const text = `Únete a ${organizationName} en Daybook con el código: ${createdCode}${link}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-quick-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) resetAndClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border-subtle bg-surface-card shadow-xl sm:rounded-2xl">
        {/* Handle móvil */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-brand-primary" />
            <h2 id="invite-quick-title" className="text-base font-bold text-ink">
              Invitar al centro
            </h2>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Cerrar invitación"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          {createdCode ? (
            <div className="space-y-4 text-center">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="text-xs font-semibold tracking-wider text-emerald-700 uppercase">
                  Código listo (caduca en 48h)
                </p>
                <p className="mt-2 font-mono text-2xl font-bold tracking-widest text-ink">
                  {createdCode}
                </p>
                <p className="mt-1 text-xs text-emerald-800">
                  Compártelo con {invitedName || 'la persona invitada'} para su alta directa.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A]"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-emerald-300" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {copied ? 'Copiado' : 'Copiar enlace y código'}
                </button>
                <a
                  href={buildWhatsAppInviteUrl({
                    organizationName,
                    invitedName: invitedName.trim() || 'compañero',
                    code: createdCode,
                    appUrl:
                      typeof window !== 'undefined' ? `${window.location.origin}/team` : undefined,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 text-sm font-semibold text-emerald-800 transition hover:bg-emerald-100"
                >
                  <MessageCircle className="h-4 w-4" />
                  Enviar por WhatsApp
                </a>
              </div>
              <button
                type="button"
                onClick={resetAndClose}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-card px-4 text-sm font-semibold text-ink hover:bg-surface-muted"
              >
                Cerrar
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700"
                >
                  {error}
                </div>
              ) : null}

              <div className="space-y-1">
                <label
                  htmlFor="invite-name"
                  className="text-xs font-semibold text-ink"
                >
                  Nombre completo
                </label>
                <input
                  id="invite-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={invitedName}
                  onChange={(e) => setInvitedName(e.target.value)}
                  placeholder="Ej. Marta Gómez"
                  className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                />
              </div>

              {!isCoworkerGroup ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor="invite-role"
                        className="text-xs font-semibold text-ink"
                      >
                        Rol
                      </label>
                      <select
                        id="invite-role"
                        value={isOwner ? role : 'employee'}
                        disabled={!isOwner}
                        onChange={(e) => setRole(e.target.value as OrganizationRole)}
                        className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card disabled:opacity-60"
                      >
                        <option value="employee">Empleado</option>
                        {isOwner ? <option value="manager">Encargado</option> : null}
                        {isOwner ? <option value="advisor">Gestoría (solo lectura)</option> : null}
                        {isOwner ? <option value="owner">Propietario</option> : null}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="invite-dept"
                        className="text-xs font-semibold text-ink"
                      >
                        Departamento
                      </label>
                      <select
                        id="invite-dept"
                        value={isOwner ? departmentId : (actorDepartmentId ?? '')}
                        disabled={!isOwner}
                        onChange={(e) => setDepartmentId(e.target.value)}
                        className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card disabled:opacity-60"
                      >
                        <option value="">Cocina</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor="invite-job"
                        className="text-xs font-semibold text-ink"
                      >
                        Puesto
                      </label>
                      <input
                        id="invite-job"
                        type="text"
                        maxLength={80}
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="Ej. Camarero"
                        className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="invite-hours"
                        className="text-xs font-semibold text-ink"
                      >
                        Horas semanales
                      </label>
                      <input
                        id="invite-hours"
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
                </>
              ) : null}

              <div className="space-y-1">
                <label
                  htmlFor="invite-email"
                  className="text-xs font-semibold text-ink"
                >
                  Correo electrónico (opcional)
                </label>
                <input
                  id="invite-email"
                  type="email"
                  value={invitedEmail}
                  onChange={(e) => setInvitedEmail(e.target.value)}
                  placeholder="Si lo indicas, solo ese correo podrá canjearlo"
                  className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3.5 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || invitedName.trim().length < 2}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                Generar código de invitación
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
