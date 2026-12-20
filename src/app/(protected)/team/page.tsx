import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import {
  listOrgDepartments,
  listOrgEmployees,
  listOrgInvites,
  listOrgMembers,
  listOrgOvertimeEntries,
  listUserOrganizations,
  type DepartmentRow,
  type EmployeeRow,
  type MembershipRow,
  type OrganizationInviteRow,
  type OvertimeEntryRow,
} from '@/lib/services/organizationService';
import { TeamManagerView } from '@/components/TeamManagerView';

export const dynamic = 'force-dynamic';

interface TeamPageProps {
  searchParams: Promise<{ org?: string | string[] }>;
}

export default async function TeamPage({ searchParams }: TeamPageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const orgsResult = await listUserOrganizations(supabase);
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
      />
    );
  }

  const organizations = orgsResult.data;
  const params = await searchParams;
  const requestedOrgId = Array.isArray(params.org) ? params.org[0] : params.org;
  const selectedOrg =
    organizations.find((o) => o.id === requestedOrgId) ?? organizations[0] ?? null;

  let members: MembershipRow[] = [];
  let overtimeEntries: OvertimeEntryRow[] = [];
  let invites: OrganizationInviteRow[] = [];
  let departments: DepartmentRow[] = [];
  let employees: EmployeeRow[] = [];

  if (selectedOrg) {
    const isManager = selectedOrg.role === 'owner' || selectedOrg.role === 'manager';
    const [membersResult, overtimeResult, invitesResult, deptsResult, empsResult] =
      await Promise.all([
        listOrgMembers(supabase, selectedOrg.id),
        listOrgOvertimeEntries(supabase, selectedOrg.id),
        isManager
          ? listOrgInvites(supabase, selectedOrg.id)
          : Promise.resolve({ ok: true as const, data: [] as OrganizationInviteRow[] }),
        listOrgDepartments(supabase, selectedOrg.id).catch(() => ({ ok: false as const, error: '' })),
        listOrgEmployees(supabase, selectedOrg.id).catch(() => ({ ok: false as const, error: '' })),
      ]);

    if (membersResult.ok) {
      members = membersResult.data;
    }
    if (overtimeResult.ok) {
      overtimeEntries = overtimeResult.data;
    }
    if (invitesResult.ok) {
      invites = invitesResult.data;
    }
    if (deptsResult.ok) {
      departments = deptsResult.data;
    }
    if (empsResult.ok) {
      employees = empsResult.data;
    }
  }

  return (
    <TeamManagerView
      userId={user.id}
      schemaPending={false}
      organizations={organizations}
      selectedOrgId={selectedOrg?.id ?? null}
      members={members}
      overtimeEntries={overtimeEntries}
      invites={invites}
      departments={departments}
      employees={employees}
    />
  );
}
