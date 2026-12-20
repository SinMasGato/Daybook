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
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#F4F5F7] px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-[#DFE1E6] bg-white p-7 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl bg-[#0052CC] text-white shadow-xs">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B4D]">Verificación 2FA</h1>
          <p className="mt-1 text-sm text-[#5E6C84]">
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
