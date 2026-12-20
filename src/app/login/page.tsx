import Link from 'next/link';
import { CalendarCheck2 } from 'lucide-react';
import { LoginForm } from '@/components/auth/LoginForm';

export const dynamic = 'force-dynamic';

interface LoginPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] ?? null : params.next ?? null;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#F4F5F7] px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-[#DFE1E6] bg-white p-7 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl bg-[#0052CC] text-white shadow-xs">
            <CalendarCheck2 className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#172B4D]">Daybook</h1>
          <p className="mt-1 text-sm text-[#5E6C84]">Consola operativa de turnos y horas</p>
        </div>

        <LoginForm nextPath={rawNext} />

        <p className="mt-5 text-center text-xs text-stone-400">
          El registro público está desactivado. Usa tu cuenta autorizada.
        </p>

        <div className="mt-3 flex items-center justify-center gap-3 text-xs text-stone-400">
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
