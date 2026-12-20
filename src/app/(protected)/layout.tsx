import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ProtectedShell } from '@/components/layout/ProtectedShell';
import {
  listUserOrganizations,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';

export const dynamic = 'force-dynamic';

export default async function ProtectedLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const [{ data: settings }, { data: calendars }, orgsResult] = await Promise.all([
    supabase
      .from('user_settings')
      .select('timezone, show_medications')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('calendars')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true }),
    listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
  ]);

  const organizations: OrganizationWithRole[] = orgsResult.ok ? orgsResult.data : [];
  const activeCalendars = (calendars ?? []).filter((c) => !c.deleted_at);

  return (
    <ProtectedShell
      userEmail={user.email ?? 'Usuario'}
      calendars={activeCalendars}
      timezone={settings?.timezone ?? 'Europe/Madrid'}
      showMedications={settings?.show_medications ?? true}
      organizations={organizations}
    >
      {children}
    </ProtectedShell>
  );
}
