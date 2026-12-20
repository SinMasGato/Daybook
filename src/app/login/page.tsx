import Link from 'next/link';
import { LoginForm } from '@/components/auth/LoginForm';
import { PuppyIcon } from '@/components/icons/FriendlyIcons';

export const dynamic = 'force-dynamic';

interface LoginPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] ?? null : params.next ?? null;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[#F7F5F2] px-4 py-10">
      <div className="w-full max-w-sm rounded-3xl border border-stone-200/70 bg-white/95 p-7 shadow-[0_4px_24px_rgba(28,25,23,0.05)]">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-50/90 ring-1 ring-amber-200/60">
            <PuppyIcon className="h-11 w-11" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#1C1917]">Guerreando mi amor</h1>
          <p className="mt-1 text-sm text-[#6B7280]">Acceso privado a tu agenda personal</p>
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
