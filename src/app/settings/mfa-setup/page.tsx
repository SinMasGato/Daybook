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
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#F7F5F2] px-4 py-10">
      <div className="w-full max-w-md space-y-4 rounded-3xl border border-stone-200/70 bg-white/95 p-6 shadow-[0_4px_24px_rgba(28,25,23,0.05)]">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-3xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/70">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#1C1917]">
            Activa tu verificación 2FA
          </h1>
          <p className="mt-1 text-sm text-[#6B7280]">
            Por seguridad del equipo, las cuentas de encargado deben vincular una app autenticadora
            antes de entrar al panel.
          </p>
          {user.email ? (
            <p className="mt-1 text-xs font-medium text-stone-400">{user.email}</p>
          ) : null}
        </div>

        <div className="overflow-hidden rounded-2xl border border-stone-200/80 bg-white">
          <MfaSetupCard mandatory nextPath={rawNext} />
        </div>

        <MfaSignOutButton />

        <div className="flex items-center justify-center gap-3 text-xs text-stone-400">
          <Link href="/privacy" className="underline-offset-2 hover:text-[#2D6A4F] hover:underline">
            Privacidad
          </Link>
          <span>·</span>
          <Link href="/terms" className="underline-offset-2 hover:text-[#2D6A4F] hover:underline">
            Condiciones
          </Link>
        </div>
      </div>
    </main>
  );
}
