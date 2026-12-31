'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, Lock, Mail } from 'lucide-react';
import { createClient, createRecoveryClient } from '@/lib/supabase/client';
import { sanitizeNextPath } from '@/lib/security/redirect';

interface LoginFormProps {
  nextPath: string | null;
}

export function LoginForm({ nextPath }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'recover'>('login');
  const [error, setError] = useState<string | null>(null);
  const [recoverySent, setRecoverySent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === 'recover') {
        const trimmedEmail = email.trim();
        if (!trimmedEmail || !trimmedEmail.includes('@')) {
          setError('Introduce un correo electrónico válido.');
          setLoading(false);
          return;
        }
        const recoveryClient = createRecoveryClient();
        const { error: resetError } = await recoveryClient.auth.resetPasswordForEmail(
          trimmedEmail,
          {
            redirectTo: `${window.location.origin}/auth/update-password`,
          },
        );
        const lowerMsg = resetError?.message?.toLowerCase() ?? '';
        if (
          resetError?.status === 429 ||
          lowerMsg.includes('rate limit') ||
          lowerMsg.includes('security purposes')
        ) {
          setError(
            'Límite temporal de envíos de correo alcanzado. Espera unos minutos antes de volver a intentarlo.',
          );
          setLoading(false);
          return;
        }
        // Mensaje neutro anti-enumeración independientemente de si el correo existe o no.
        setRecoverySent(true);
        setLoading(false);
        return;
      }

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
        <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-700">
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
          className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-4 py-2.5 text-base text-ink shadow-xs outline-none transition placeholder:text-slate-400 focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
        />
      </div>

      {mode === 'login' ? (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor="password" className="block text-sm font-medium text-slate-700">
              Contraseña
            </label>
            <button
              type="button"
              onClick={() => {
                setMode('recover');
                setError(null);
                setRecoverySent(false);
              }}
              className="text-xs font-semibold text-brand-primary hover:underline"
            >
              ¿Olvidaste tu contraseña?
            </button>
          </div>
          <input
            id="password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-4 py-2.5 text-base text-ink shadow-xs outline-none transition placeholder:text-slate-400 focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
          />
        </div>
      ) : null}

      {mode === 'recover' && recoverySent ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
        >
          Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={loading}
        className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            {mode === 'recover' ? 'Enviando enlace...' : 'Entrando...'}
          </>
        ) : mode === 'recover' ? (
          <>
            <Mail className="h-4 w-4" />
            Enviar enlace de recuperación
          </>
        ) : (
          <>
            <Lock className="h-4 w-4" />
            Iniciar sesión
          </>
        )}
      </button>

      {mode === 'recover' ? (
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError(null);
            setRecoverySent(false);
          }}
          className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a iniciar sesión
        </button>
      ) : null}
    </form>
  );
}
