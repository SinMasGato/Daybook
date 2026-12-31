'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  Copy,
  History,
  MessageCircle,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  buildWhatsAppInviteUrl,
  formatRemainingExpiryEs,
  getInvitationStatus,
  revokeOrganizationInvitation,
  type AuditLogRow,
  type InvitationStatus,
  type MemberWithProfile,
  type OrganizationInvitationRow,
} from '@/lib/services/hrService';
import {
  revokeOrgInvite,
  type OrganizationInviteRow,
} from '@/lib/services/organizationService';
import { formatShortDateEs } from '@/lib/time';
import type { OrganizationRole } from '@/types/database';

interface AccessAuditTabProps {
  organizationId: string;
  organizationName: string;
  actorId: string;
  isAdvisor: boolean;
  canInviteRoles: boolean;
  requireManager2faPolicy: boolean;
  invitations: OrganizationInvitationRow[];
  legacyInvites: OrganizationInviteRow[];
  members: MemberWithProfile[];
  mfaStatusByUserId: Record<string, boolean | null>;
  auditLogs: AuditLogRow[];
  canViewAuditLogs: boolean;
  onOpenInviteSheet: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

type AuditCategory =
  | 'all'
  | 'invitations'
  | 'members'
  | 'offboarding'
  | 'approvals'
  | 'policies';

const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Propietario',
  manager: 'Encargado',
  employee: 'Empleado',
  advisor: 'Gestoría',
};

const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  pending: 'Pendiente',
  used: 'Usada',
  expired: 'Caducada',
  revoked: 'Revocada',
};

const INVITATION_STATUS_CLASSES: Record<InvitationStatus, string> = {
  pending: 'bg-blue-50 text-brand-primary ring-1 ring-blue-200',
  used: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  expired: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  revoked: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
  invitation_created: 'Invitación creada',
  invitation_revoked: 'Invitación revocada',
  invitation_redeemed: 'Alta por invitación',
  member_updated: 'Ficha actualizada',
  member_deactivated: 'Baja de miembro',
  overtime_approved: 'Solicitud aprobada',
  overtime_rejected: 'Solicitud rechazada',
  overtime_adjusted: 'Solicitud ajustada',
  organization_policies_updated: 'Políticas actualizadas',
};

function matchesAuditCategory(action: string, category: AuditCategory): boolean {
  if (category === 'all') return true;
  if (category === 'invitations') return action.startsWith('invitation_');
  if (category === 'members') return action === 'member_updated' || action === 'invitation_redeemed';
  if (category === 'offboarding') return action === 'member_deactivated';
  if (category === 'approvals') return action.startsWith('overtime_');
  if (category === 'policies') return action.includes('policies');
  return true;
}

const AUDIT_PAGE_SIZE = 10;

export function AccessAuditTab({
  organizationId,
  organizationName,
  actorId,
  isAdvisor,
  canInviteRoles,
  requireManager2faPolicy,
  invitations,
  legacyInvites,
  members,
  mfaStatusByUserId,
  auditLogs,
  canViewAuditLogs,
  onOpenInviteSheet,
  onNotice,
  onError,
}: AccessAuditTabProps) {
  const router = useRouter();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filtros y paginación de auditoría
  const [auditCategory, setAuditCategory] = useState<AuditCategory>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const memberNameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.user_id, m.full_name);
    return map;
  }, [members]);

  const activeManagers = useMemo(
    () =>
      members.filter(
        (m) => (m.role === 'owner' || m.role === 'manager') && (m.status ?? 'active') === 'active',
      ),
    [members],
  );

  const missingManager2fa = useMemo(
    () => activeManagers.some((m) => mfaStatusByUserId[m.user_id] === false),
    [activeManagers, mfaStatusByUserId],
  );

  const filteredLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (!matchesAuditCategory(log.action, auditCategory)) return false;
      const logDate = log.created_at.slice(0, 10);
      if (dateFrom && logDate < dateFrom) return false;
      if (dateTo && logDate > dateTo) return false;
      return true;
    });
  }, [auditLogs, auditCategory, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / AUDIT_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedLogs = useMemo(() => {
    const start = (safePage - 1) * AUDIT_PAGE_SIZE;
    return filteredLogs.slice(start, start + AUDIT_PAGE_SIZE);
  }, [filteredLogs, safePage]);

  async function handleCopy(id: string, code: string) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = origin ? `\n${origin}/team` : '';
    const text = `Únete a ${organizationName} en Daybook con el código: ${code}${link}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotice(`Código: ${code}`);
    }
  }

  async function handleRevokeNew(invitationId: string) {
    const supabase = createClient();
    const res = await revokeOrganizationInvitation(supabase, invitationId, organizationId, actorId);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onNotice('Invitación revocada.');
    router.refresh();
  }

  async function handleRevokeLegacy(inviteId: string) {
    const supabase = createClient();
    const res = await revokeOrgInvite(supabase, inviteId);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onNotice('Invitación revocada.');
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {/* Bloque 1: Invitaciones activas y recientes */}
      <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <UserPlus className="h-4 w-4 text-brand-primary" />
            <span>Invitaciones ({invitations.length + legacyInvites.length})</span>
          </div>
          {canInviteRoles ? (
            <button
              type="button"
              onClick={onOpenInviteSheet}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
            >
              <Plus className="h-3.5 w-3.5" />
              Nueva
            </button>
          ) : null}
        </div>

        {invitations.length === 0 && legacyInvites.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border-subtle bg-surface-muted px-4 py-5 text-center text-sm text-ink-subtle">
            No hay invitaciones registradas todavía.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle rounded-xl border border-border-subtle">
            {invitations.map((inv) => {
              const status = getInvitationStatus(inv);
              const isPending = status === 'pending';
              const waUrl = buildWhatsAppInviteUrl({
                organizationName,
                invitedName: inv.invited_name,
                code: inv.code,
                appUrl: typeof window !== 'undefined' ? `${window.location.origin}/team` : undefined,
              });

              return (
                <li
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-3 text-sm"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate font-semibold text-ink">{inv.invited_name}</p>
                      <span className="font-mono text-xs font-semibold text-brand-primary">
                        {inv.code}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${INVITATION_STATUS_CLASSES[status]}`}
                      >
                        {INVITATION_STATUS_LABELS[status]}
                      </span>
                    </div>
                    <p className="text-xs text-ink-subtle">
                      {ROLE_LABELS[inv.role]}
                      {inv.invited_email ? ` · ${inv.invited_email}` : ''} ·{' '}
                      <span className="tabular-nums">
                        {isPending
                          ? formatRemainingExpiryEs(inv.expires_at)
                          : formatShortDateEs(
                              (inv.used_at ?? inv.revoked_at ?? inv.expires_at).slice(0, 10),
                            )}
                      </span>
                    </p>
                  </div>

                  {isPending ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCopy(inv.id, inv.code)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs font-medium text-slate-700 hover:bg-surface-muted"
                      >
                        {copiedId === inv.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === inv.id ? 'Copiado' : 'Copiar'}
                      </button>
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        WhatsApp
                      </a>
                      {!isAdvisor ? (
                        <button
                          type="button"
                          aria-label="Revocar invitación"
                          onClick={() => handleRevokeNew(inv.id)}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}

            {legacyInvites.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-mono font-semibold text-ink">{invite.invite_code}</p>
                  <p className="text-xs text-ink-subtle">
                    {ROLE_LABELS[invite.role]}
                    {invite.invited_email ? ` · ${invite.invited_email}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(invite.id, invite.invite_code)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border-subtle bg-surface-card px-2.5 text-xs font-medium text-slate-700 hover:bg-surface-muted"
                  >
                    {copiedId === invite.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === invite.id ? 'Copiado' : 'Copiar'}
                  </button>
                  {!isAdvisor ? (
                    <button
                      type="button"
                      aria-label="Revocar invitación"
                      onClick={() => handleRevokeLegacy(invite.id)}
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

      {/* Bloque 2: Seguridad 2FA de mandos */}
      <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs sm:p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-ink">
          <ShieldCheck className="h-4 w-4 text-brand-primary" />
          <span>Seguridad 2FA del equipo</span>
        </div>

        {requireManager2faPolicy && missingManager2fa ? (
          <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              La política del centro exige 2FA activo a mandos, pero hay responsables pendientes de
              activarlo.
            </span>
          </div>
        ) : null}

        {activeManagers.length === 0 ? (
          <p className="text-xs text-ink-subtle">No hay mandos activos registrados.</p>
        ) : (
          <ul className="divide-y divide-border-subtle rounded-xl border border-border-subtle">
            {activeManagers.map((m) => {
              const status = mfaStatusByUserId[m.user_id] ?? null;
              return (
                <li
                  key={m.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{m.full_name}</p>
                    <p className="text-xs text-ink-subtle">{ROLE_LABELS[m.role]}</p>
                  </div>
                  {status === true ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      <ShieldCheck className="h-3 w-3" />
                      2FA activo
                    </span>
                  ) : status === false ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                      <ShieldAlert className="h-3 w-3" />
                      2FA pendiente
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                      Sin verificar
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Bloque 3: Visor paginado de Auditoría */}
      {canViewAuditLogs ? (
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-ink">
              <History className="h-4 w-4 text-brand-primary" />
              <span>Auditoría ({filteredLogs.length})</span>
            </div>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink-subtle ring-1 ring-[#E2E8F0]">
              Solo lectura
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              aria-label="Categoría de auditoría"
              value={auditCategory}
              onChange={(e) => {
                setAuditCategory(e.target.value as AuditCategory);
                setPage(1);
              }}
              className="min-h-11 rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
            >
              <option value="all">Todas las acciones</option>
              <option value="invitations">Invitaciones</option>
              <option value="members">Altas y fichas</option>
              <option value="offboarding">Bajas</option>
              <option value="approvals">Aprobaciones</option>
              <option value="policies">Políticas</option>
            </select>
            <input
              type="date"
              aria-label="Desde fecha"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="min-h-11 rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
            />
            <input
              type="date"
              aria-label="Hasta fecha"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="min-h-11 rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
            />
          </div>

          {pagedLogs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border-subtle bg-surface-muted px-4 py-5 text-center text-sm text-ink-subtle">
              Sin eventos de auditoría para el filtro seleccionado.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-border-subtle rounded-xl border border-border-subtle">
                {pagedLogs.map((log) => (
                  <li
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">
                        {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      </p>
                      <p className="text-ink-subtle">
                        Por {memberNameByUserId.get(log.actor_id) ?? 'Usuario'}
                      </p>
                    </div>
                    <span className="shrink-0 tabular-nums text-ink-subtle">
                      {formatShortDateEs(log.created_at.slice(0, 10))}
                    </span>
                  </li>
                ))}
              </ul>

              {totalPages > 1 ? (
                <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-3 font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    Anterior
                  </button>
                  <span className="tabular-nums text-ink-subtle">
                    Página {safePage} de {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="min-h-9 rounded-lg border border-border-subtle bg-surface-card px-3 font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    Siguiente
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
