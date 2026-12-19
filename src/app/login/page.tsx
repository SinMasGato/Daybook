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
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#FAF8F5] px-4 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-stone-200/80 bg-white/95 p-7 shadow-[0_2px_12px_rgba(28,25,23,0.04)]">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-3xl bg-[#2D6A4F] text-white shadow-sm">
            <CalendarCheck2 className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-stone-800">Guerreando mi amor</h1>
          <p className="mt-1 text-sm text-stone-500">Acceso privado a tu agenda personal</p>
        </div>

        <LoginForm nextPath={rawNext} />

        <p className="mt-5 text-center text-xs text-stone-400">
          El registro público está desactivado. Usa tu cuenta autorizada.
        </p>
      </div>
    </main>
  );
}
