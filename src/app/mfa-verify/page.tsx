import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { MfaVerifyForm } from '@/components/auth/MfaVerifyForm';

export const dynamic = 'force-dynamic';

interface MfaVerifyPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function MfaVerifyPage({ searchParams }: MfaVerifyPageProps) {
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
      <div className="w-full max-w-sm rounded-3xl border border-stone-200/70 bg-white/95 p-7 shadow-[0_4px_24px_rgba(28,25,23,0.05)]">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-50 text-[#2D6A4F] ring-1 ring-emerald-200/70">
            <ShieldCheck className="h-9 w-9" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#1C1917]">Verificación 2FA</h1>
          <p className="mt-1 text-sm text-[#6B7280]">
            Introduce el código temporal de tu app autenticadora para continuar.
          </p>
          {user.email ? (
            <p className="mt-1 text-xs font-medium text-stone-400">{user.email}</p>
          ) : null}
        </div>

        <MfaVerifyForm nextPath={rawNext} />

        <div className="mt-5 flex items-center justify-center gap-3 text-xs text-stone-400">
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
