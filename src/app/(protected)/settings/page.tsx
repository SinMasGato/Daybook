import { SettingsView } from '@/components/SettingsView';
import { isEmployeeOnlyView } from '@/lib/services/hrService';
import {
  getCurrentUserIcalToken,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const user = await requireAuthenticatedUser();

  const [settings, icalToken, orgsResult] = await Promise.all([
    getCurrentUserSettings(user.id),
    getCurrentUserIcalToken(user.id),
    getCurrentUserOrganizations(),
  ]);

  const organizations = orgsResult.ok ? [...orgsResult.data] : [];
  const isEmployeeOnly = isEmployeeOnlyView(organizations);
  const isCoworkerGroupOnly =
    organizations.length > 0 && organizations.every((org) => org.mode === 'coworker_group');
  const squareOrg =
    organizations.find((org) => (org.mode ?? 'company') === 'company' && org.role === 'owner') ??
    null;

  return (
    <SettingsView
      userEmail={user.email ?? 'Usuario'}
      initialTimezone={settings?.timezone ?? 'Europe/Madrid'}
      initialOvertimeEnabled={settings?.overtime_reminder_enabled ?? true}
      initialOvertimeDelay={settings?.overtime_reminder_delay_minutes ?? 15}
      initialShift1hEnabled={settings?.shift_reminder_1h_enabled ?? true}
      initialShift30mEnabled={settings?.shift_reminder_30m_enabled ?? true}
      initialPushDiscreteMode={settings?.push_discrete_mode ?? false}
      initialShowMedications={settings?.show_medications ?? true}
      initialRosterName={settings?.roster_name ?? ''}
      initialIcalToken={icalToken}
      isEmployeeOnly={isEmployeeOnly}
      isCoworkerGroupOnly={isCoworkerGroupOnly}
      squareOrganizationId={squareOrg?.id ?? null}
    />
  );
}
