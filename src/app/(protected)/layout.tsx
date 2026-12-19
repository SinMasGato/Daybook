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

  return <ProtectedShell userEmail={user.email ?? 'Usuario'}>{children}</ProtectedShell>;
}
