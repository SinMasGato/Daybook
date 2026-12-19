import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ProtectedShell } from '@/components/layout/ProtectedShell';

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

  const [{ data: settings }, { data: calendars }] = await Promise.all([
    supabase
      .from('user_settings')
      .select('timezone')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('calendars')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true }),
  ]);

  return (
    <ProtectedShell
      userEmail={user.email ?? 'Usuario'}
      calendars={calendars ?? []}
      timezone={settings?.timezone ?? 'Europe/Madrid'}
    >
      {children}
    </ProtectedShell>
  );
}
