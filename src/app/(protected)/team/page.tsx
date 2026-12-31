import { redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  listOrgDepartments,
  listOrgEmployees,
  listOrgInvites,
  listOrgMembers,
  listOrgOvertimeEntries,
  type DepartmentRow,
  type EmployeeRow,
  type OrganizationInviteRow,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';
import {
  getCurrentUserActiveOrganization,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
import {
  isEmployeeOnlyView,
  listOrgAuditLogs,
  listOrgInvitations,
  listOrgMembersWithProfiles,
  type AuditLogRow,
  type MemberWithProfile,
  type OrganizationInvitationRow,
} from '@/lib/services/hrService';
import {
  listTimeClockEntries,
  type TimeClockEntryRow,
} from '@/lib/services/timeClockService';
import type { PayrollEventInput } from '@/lib/services/payrollExportService';
import { maskMembersForCoworkerGroup } from '@/lib/security/coworkerPrivacy';
import { TeamManagerView } from '@/components/TeamManagerView';
import { listOrgShiftSwaps, type ShiftSwapRequestRow } from '@/lib/services/shiftSwapService';

export const dynamic = 'force-dynamic';

interface TeamPageProps {
  searchParams: Promise<{
    org?: string | string[];
    square?: string | string[];
    code?: string | string[];
  }>;
}

function getPayrollEventWindowIso(): { startIso: string; endIso: string } {
  const nowMs = new Date().getTime();
  return {
    startIso: new Date(nowMs - 120 * 86_400_000).toISOString(),
    endIso: new Date(nowMs + 45 * 86_400_000).toISOString(),
  };
}

export default async function TeamPage({ searchParams }: TeamPageProps) {
  const [supabase, user] = await Promise.all([
    getRequestSupabase(),
    requireAuthenticatedUser(),
  ]);

  const orgsResult = await getCurrentUserOrganizations();
  if (!orgsResult.ok) {
    const isMissingSchema = orgsResult.code === 'MISSING_SCHEMA';
    return (
      <TeamManagerView
        userId={user.id}
        schemaPending={isMissingSchema}
        initialLoadError={isMissingSchema ? null : orgsResult.error}
        organizations={[]}
        selectedOrgId={null}
        members={[]}
        overtimeEntries={[]}
        invites={[]}
        invitations={[]}
        auditLogs={[]}
        mfaStatusByUserId={{}}
      />
    );
  }

  const organizations = [...orgsResult.data];
  const params = await searchParams;
  const rawJoinCode = Array.isArray(params.code) ? params.code[0] : params.code;
  const initialJoinCode = rawJoinCode?.trim() ? rawJoinCode.trim().toUpperCase() : null;
  const employeeOnly = isEmployeeOnlyView(organizations);

  if (employeeOnly && !initialJoinCode) {
    redirect('/');
  }

  // Si llega un empleado con ?code=..., abre /team en modo seguro sin exponer datos internos.
  if (employeeOnly && initialJoinCode) {
    return (
      <TeamManagerView
        userId={user.id}
        schemaPending={false}
        organizations={[]}
        selectedOrgId={null}
        members={[]}
        overtimeEntries={[]}
        invites={[]}
        invitations={[]}
        auditLogs={[]}
        mfaStatusByUserId={{}}
        initialJoinCode={initialJoinCode}
      />
    );
  }

  const requestedOrgId = Array.isArray(params.org) ? params.org[0] : params.org;
  const squareCallbackStatus = Array.isArray(params.square) ? params.square[0] : params.square;
  const activeOrg = await getCurrentUserActiveOrganization();
  const selectedOrg =
    organizations.find((o) => o.id === requestedOrgId) ?? activeOrg ?? organizations[0] ?? null;

  let members: MemberWithProfile[] = [];
  let overtimeEntries: OvertimeEntryRow[] = [];
  let invites: OrganizationInviteRow[] = [];
  let invitations: OrganizationInvitationRow[] = [];
  let departments: DepartmentRow[] = [];
  let employees: EmployeeRow[] = [];
  let auditLogs: AuditLogRow[] = [];
  let orgEvents: PayrollEventInput[] = [];
  let orgClockEntries: TimeClockEntryRow[] = [];
  let shiftSwaps: ShiftSwapRequestRow[] = [];
  let swapsSchemaPending = false;
  const swapEventsById: Record<string, { id: string; title: string; start_time: string; end_time: string }> = {};
  const mfaStatusByUserId: Record<string, boolean | null> = {};
  const settings = await getCurrentUserSettings(user.id);
  const timeZone = settings?.timezone ?? 'Europe/Madrid';

  if (selectedOrg) {
    const isCoworkerGroup = selectedOrg.mode === 'coworker_group';
    const isOwner = selectedOrg.role === 'owner';
    const isManager = selectedOrg.role === 'owner' || selectedOrg.role === 'manager';
    const isAdvisor = selectedOrg.role === 'advisor';
    const canViewInvitations = isManager || isAdvisor;
    const canViewAudit = !isCoworkerGroup && (isOwner || isAdvisor);
    const canViewPayroll = !isCoworkerGroup && (isOwner || isAdvisor || isManager);

    const { startIso: eventsStartIso, endIso: eventsEndIso } = getPayrollEventWindowIso();

    const [
      membersResult,
      overtimeResult,
      invitesResult,
      invitationsResult,
      deptsResult,
      empsResult,
      auditResult,
      eventsResult,
      clockResult,
    ] = await Promise.all([
      listOrgMembersWithProfiles(supabase, selectedOrg.id),
      isCoworkerGroup
        ? Promise.resolve({ ok: true as const, data: [] as OvertimeEntryRow[] })
        : listOrgOvertimeEntries(supabase, selectedOrg.id),
      isManager
        ? listOrgInvites(supabase, selectedOrg.id)
        : Promise.resolve({ ok: true as const, data: [] as OrganizationInviteRow[] }),
      canViewInvitations
        ? listOrgInvitations(supabase, selectedOrg.id)
        : Promise.resolve({ ok: true as const, data: [] as OrganizationInvitationRow[] }),
      listOrgDepartments(supabase, selectedOrg.id).catch(() => ({ ok: false as const, error: '' })),
      listOrgEmployees(supabase, selectedOrg.id).catch(() => ({ ok: false as const, error: '' })),
      canViewAudit
        ? listOrgAuditLogs(supabase, selectedOrg.id, 100)
        : Promise.resolve({ ok: true as const, data: [] as AuditLogRow[] }),
      canViewPayroll
        ? supabase
            .from('events')
            .select('employee_id, calendar_id, start_time, end_time, organization_id')
            .eq('organization_id', selectedOrg.id)
            .gte('end_time', eventsStartIso)
            .lte('start_time', eventsEndIso)
        : Promise.resolve({ data: [] as PayrollEventInput[], error: null }),
      canViewPayroll
        ? listTimeClockEntries(supabase, { organizationId: selectedOrg.id, limit: 1000 }).catch(
            () => ({ ok: false as const, error: '' }),
          )
        : Promise.resolve({ ok: true as const, data: [] as TimeClockEntryRow[] }),
    ]);

    if (eventsResult.data) {
      orgEvents = eventsResult.data;
    }
    if (clockResult.ok) {
      orgClockEntries = clockResult.data;
    }

    if (selectedOrg.mode === 'company' && isManager) {
      const swapsRes = await listOrgShiftSwaps(supabase, selectedOrg.id);
      if (swapsRes.ok) {
        shiftSwaps = swapsRes.data;
        swapsSchemaPending = swapsRes.schemaPending;
        const swapEventIds = Array.from(
          new Set(
            shiftSwaps
              .flatMap((s) => [s.requester_event_id, s.target_event_id])
              .filter((id): id is string => Boolean(id)),
          ),
        );
        if (swapEventIds.length > 0) {
          const { data: swapEvents } = await supabase
            .from('events')
            .select('id, title, start_time, end_time')
            .in('id', swapEventIds);
          for (const ev of swapEvents ?? []) {
            swapEventsById[ev.id] = ev;
          }
        }
      }
    }

    if (membersResult.ok) {
      members = membersResult.data;
    } else {
      const fallbackResult = await listOrgMembers(supabase, selectedOrg.id);
      if (fallbackResult.ok) {
        members = fallbackResult.data.map((m) => ({
          ...m,
          full_name: 'Sin nombre',
          email: null,
          phone: null,
        }));
      }
    }

    if (overtimeResult.ok) {
      overtimeEntries = overtimeResult.data;
    }
    if (invitesResult.ok) {
      invites = invitesResult.data;
    }
    if (invitationsResult.ok) {
      invitations = invitationsResult.data;
    }
    if (deptsResult.ok) {
      departments = deptsResult.data;
    }
    if (empsResult.ok) {
      employees = empsResult.data;
    }
    if (auditResult.ok) {
      auditLogs = auditResult.data;
    }

    // En coworker_group se omite por completo el estado 2FA de terceros
    if (!isCoworkerGroup) {
      const managerMembers = members.filter(
        (m) => (m.role === 'owner' || m.role === 'manager') && (m.status ?? 'active') === 'active',
      );
      const hasAdminKey = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
      let adminClient: ReturnType<typeof createAdminClient> | null = null;
      if (hasAdminKey && managerMembers.some((m) => m.user_id !== user.id)) {
        try {
          adminClient = createAdminClient();
        } catch {
          adminClient = null;
        }
      }

      await Promise.all(
        managerMembers.map(async (m) => {
          if (m.user_id === user.id) {
            mfaStatusByUserId[m.user_id] =
              user.factors?.some((f) => f.status === 'verified') ?? false;
            return;
          }
          if (!adminClient) {
            mfaStatusByUserId[m.user_id] = null;
            return;
          }
          try {
            const { data: factorsData, error: factorsError } =
              await adminClient.auth.admin.mfa.listFactors({ userId: m.user_id });
            if (factorsError || !factorsData) {
              mfaStatusByUserId[m.user_id] = null;
              return;
            }
            mfaStatusByUserId[m.user_id] = factorsData.factors.some((f) => f.status === 'verified');
          } catch {
            mfaStatusByUserId[m.user_id] = null;
          }
        }),
      );
    }
  }

  return (
    <TeamManagerView
      key={selectedOrg?.id ?? 'none'}
      userId={user.id}
      schemaPending={false}
      organizations={organizations}
      selectedOrgId={selectedOrg?.id ?? null}
      members={maskMembersForCoworkerGroup(
        members,
        user.id,
        selectedOrg?.mode === 'coworker_group',
      )}
      overtimeEntries={overtimeEntries}
      invites={invites}
      invitations={invitations}
      departments={departments}
      employees={employees}
      auditLogs={auditLogs}
      mfaStatusByUserId={mfaStatusByUserId}
      orgEvents={orgEvents}
      orgClockEntries={orgClockEntries}
      timeZone={timeZone}
      shiftSwaps={shiftSwaps}
      swapEventsById={swapEventsById}
      swapsSchemaPending={swapsSchemaPending}
      squareCallbackStatus={squareCallbackStatus ?? null}
      initialJoinCode={initialJoinCode}
    />
  );
}
