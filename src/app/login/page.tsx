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
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
            <CalendarCheck2 className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Guerreando mi amor</h1>
          <p className="mt-1 text-sm text-slate-500">Acceso privado a tu agenda personal</p>
        </div>

        <LoginForm nextPath={rawNext} />

        <p className="mt-5 text-center text-xs text-slate-400">
          El registro público está desactivado. Usa tu cuenta autorizada.
        </p>
      </div>
    </main>
  );
}
