import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { MfaSetupCard } from '@/components/auth/MfaSetupCard';
import { MfaSignOutButton } from '@/components/auth/MfaSignOutButton';

export const dynamic = 'force-dynamic';

interface MfaSetupPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function MfaSetupPage({ searchParams }: MfaSetupPageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] ?? null : params.next ?? null;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-surface-muted px-4 py-10">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border-subtle bg-surface-card p-6 shadow-xs">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl bg-amber-50 text-amber-800 ring-1 ring-amber-200">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-ink">
            Activa tu verificación 2FA
          </h1>
          <p className="mt-1 text-sm text-ink-subtle">
            Por seguridad del equipo, las cuentas de encargado deben vincular una app autenticadora
            antes de entrar al panel.
          </p>
          {user.email ? (
            <p className="mt-1 text-xs font-medium text-ink-subtle">{user.email}</p>
          ) : null}
        </div>

        <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface-card">
          <MfaSetupCard mandatory nextPath={rawNext} />
        </div>

        <MfaSignOutButton />

        <div className="flex items-center justify-center gap-3 text-xs text-ink-subtle">
          <Link href="/privacy" className="underline-offset-2 hover:text-brand-primary hover:underline">
            Privacidad
          </Link>
          <span>·</span>
          <Link href="/terms" className="underline-offset-2 hover:text-brand-primary hover:underline">
            Condiciones
          </Link>
        </div>
      </div>
    </main>
  );
}
