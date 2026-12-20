'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Lock } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { sanitizeNextPath } from '@/lib/security/redirect';

interface LoginFormProps {
  nextPath: string | null;
}

export function LoginForm({ nextPath }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (signInError) {
        setError('Credenciales inválidas o no se pudo iniciar sesión.');
        setLoading(false);
        return;
      }

      const destination = sanitizeNextPath(nextPath);
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aalData?.currentLevel === 'aal1' && aalData?.nextLevel === 'aal2') {
        const verifyTarget =
          destination !== '/' ? `/mfa-verify?next=${encodeURIComponent(destination)}` : '/mfa-verify';
        router.replace(verifyTarget);
        router.refresh();
        return;
      }

      router.replace(destination);
      router.refresh();
    } catch {
      setError('No se pudo conectar con el servicio de autenticación.');
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-stone-700">
          Correo electrónico
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="tu@correo.com"
          className="min-h-11 w-full rounded-2xl border border-stone-900/10 bg-[#FAF8F5] px-4 py-2.5 text-base text-[#1C1917] shadow-xs outline-none transition placeholder:text-stone-400 focus:border-[#2D6A4F] focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/15"
        />
      </div>

      <div>
        <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-stone-700">
          Contraseña
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          className="min-h-11 w-full rounded-2xl border border-stone-900/10 bg-[#FAF8F5] px-4 py-2.5 text-base text-[#1C1917] shadow-xs outline-none transition placeholder:text-stone-400 focus:border-[#2D6A4F] focus:bg-white focus:ring-2 focus:ring-[#2D6A4F]/15"
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={loading}
        className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-2xl bg-[#2D6A4F] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-all duration-150 hover:bg-emerald-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Entrando...
          </>
        ) : (
          <>
            <Lock className="h-4 w-4" />
            Iniciar sesión
          </>
        )}
      </button>
    </form>
  );
}
