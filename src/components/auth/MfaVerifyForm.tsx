'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { isValidTotpCode } from '@/lib/security/mfa';
import { sanitizeNextPath } from '@/lib/security/redirect';

interface MfaVerifyFormProps {
  nextPath: string | null;
}

export function MfaVerifyForm({ nextPath }: MfaVerifyFormProps) {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [factorName, setFactorName] = useState<string>('App autenticadora');
  const [loadingFactor, setLoadingFactor] = useState(true);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadFactors() {
      try {
        const supabase = createClient();
        const { data, error: listError } = await supabase.auth.mfa.listFactors();
        if (!active) return;

        if (listError) {
          setError('No se pudo cargar tu factor de seguridad.');
          return;
        }

        const totpFactor = data?.totp?.[0];
        if (!totpFactor) {
          router.replace('/settings/mfa-setup');
          return;
        }

        setFactorId(totpFactor.id);
        setFactorName(totpFactor.friendly_name ?? 'App autenticadora');
      } catch {
        if (active) {
          setError('Error de conexión al comprobar tu segundo factor.');
        }
      } finally {
        if (active) {
          setLoadingFactor(false);
        }
      }
    }

    void loadFactors();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factorId) return;

    const cleanCode = code.trim();
    if (!isValidTotpCode(cleanCode)) {
      setError('Introduce los 6 dígitos de tu app autenticadora.');
      return;
    }

    setError(null);
    setVerifying(true);

    try {
      const supabase = createClient();
      const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
        factorId,
      });

      if (challengeError || !challengeData) {
        setError('No se pudo iniciar la verificación. Inténtalo de nuevo.');
        setVerifying(false);
        return;
      }

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challengeData.id,
        code: cleanCode,
      });

      if (verifyError) {
        setError('Código incorrecto o caducado. Comprueba los 6 dígitos actuales.');
        setVerifying(false);
        return;
      }

      const destination = sanitizeNextPath(nextPath);
      router.replace(destination);
      router.refresh();
    } catch {
      setError('Error de conexión al validar el código.');
      setVerifying(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  if (loadingFactor) {
    return (
      <div className="flex items-center justify-center gap-2 py-6 text-sm text-ink-subtle">
        <Loader2 className="h-4 w-4 animate-spin text-brand-primary" />
        Preparando verificación...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="totp-code" className="mb-1.5 block text-sm font-medium text-slate-700">
            Código de 6 dígitos ({factorName})
          </label>
          <input
            id="totp-code"
            name="code"
            type="text"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-4 py-2.5 text-center text-base font-semibold tracking-[0.35em] tabular-nums text-ink shadow-xs outline-none transition placeholder:text-slate-400 focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
          />
        </div>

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
          disabled={verifying || !factorId || code.length !== 6}
          className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {verifying ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Verificando...
            </>
          ) : (
            <>
              <ShieldCheck className="h-4 w-4" />
              Confirmar acceso
            </>
          )}
        </button>
      </form>

      <button
        type="button"
        disabled={signingOut}
        onClick={handleSignOut}
        className="flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
      >
        {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
        Cerrar sesión
      </button>
    </div>
  );
}
