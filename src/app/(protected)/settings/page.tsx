import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { SettingsView } from '@/components/SettingsView';
import { listUserOrganizations } from '@/lib/services/organizationService';
import { isEmployeeOnlyView } from '@/lib/services/hrService';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  // select('*') mantiene compatibilidad aunque la columna ical_token (migración 008) aún no exista.
  const [{ data: settings }, orgsResult] = await Promise.all([
    supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle(),
    listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
  ]);

  const organizations = orgsResult.ok ? orgsResult.data : [];
  const isEmployeeOnly = isEmployeeOnlyView(organizations);
  const isCoworkerGroupOnly =
    organizations.length > 0 && organizations.every((org) => org.mode === 'coworker_group');

  return (
    <SettingsView
      userEmail={user.email ?? 'Usuario'}
      initialTimezone={settings?.timezone ?? 'Europe/Madrid'}
      initialOvertimeEnabled={settings?.overtime_reminder_enabled ?? true}
      initialOvertimeDelay={settings?.overtime_reminder_delay_minutes ?? 15}
      initialShift1hEnabled={settings?.shift_reminder_1h_enabled ?? true}
      initialShift30mEnabled={settings?.shift_reminder_30m_enabled ?? true}
      initialShowMedications={settings?.show_medications ?? true}
      initialRosterName={settings?.roster_name ?? ''}
      initialIcalToken={settings?.ical_token ?? null}
      isEmployeeOnly={isEmployeeOnly}
      isCoworkerGroupOnly={isCoworkerGroupOnly}
    />
  );
}
