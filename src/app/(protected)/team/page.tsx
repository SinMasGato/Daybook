import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import {
  listOrgMembers,
  listOrgOvertimeEntries,
  listUserOrganizations,
  type MembershipRow,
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
    return (
      <TeamManagerView
        userId={user.id}
        schemaPending
        organizations={[]}
        selectedOrgId={null}
        members={[]}
        overtimeEntries={[]}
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

  if (selectedOrg) {
    const [membersResult, overtimeResult] = await Promise.all([
      listOrgMembers(supabase, selectedOrg.id),
      listOrgOvertimeEntries(supabase, selectedOrg.id),
    ]);

    if (membersResult.ok) {
      members = membersResult.data;
    }
    if (overtimeResult.ok) {
      overtimeEntries = overtimeResult.data;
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
    />
  );
}
