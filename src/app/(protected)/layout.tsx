import { ProtectedShell } from '@/components/layout/ProtectedShell';
import { type OrganizationWithRole } from '@/lib/services/organizationService';
import {
  getCurrentUserActiveOrganization,
  getCurrentUserCalendars,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';

export const dynamic = 'force-dynamic';

export default async function ProtectedLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await requireAuthenticatedUser();

  const [settings, { calendars: activeCalendars }, orgsResult, activeOrg] = await Promise.all([
    getCurrentUserSettings(user.id),
    getCurrentUserCalendars(),
    getCurrentUserOrganizations(),
    getCurrentUserActiveOrganization(),
  ]);

  const organizations: OrganizationWithRole[] = orgsResult.ok ? [...orgsResult.data] : [];

  return (
    <ProtectedShell
      userId={user.id}
      userEmail={user.email ?? 'Usuario'}
      calendars={[...activeCalendars]}
      timezone={settings?.timezone ?? 'Europe/Madrid'}
      showMedications={settings?.show_medications ?? true}
      organizations={organizations}
      activeOrgId={activeOrg?.id ?? null}
    >
      {children}
    </ProtectedShell>
  );
}
