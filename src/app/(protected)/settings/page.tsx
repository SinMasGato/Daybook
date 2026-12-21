import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { SettingsView } from '@/components/SettingsView';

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
  const { data: settings } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  return (
    <SettingsView
      userEmail={user.email ?? 'Usuario'}
      initialTimezone={settings?.timezone ?? 'Europe/Madrid'}
      initialOvertimeEnabled={settings?.overtime_reminder_enabled ?? true}
      initialOvertimeDelay={settings?.overtime_reminder_delay_minutes ?? 15}
      initialShowMedications={settings?.show_medications ?? true}
      initialIcalToken={settings?.ical_token ?? null}
    />
  );
}
