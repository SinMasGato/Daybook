'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Lock } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { parseRecoveryParams } from '@/lib/security/recovery';

export default function UpdatePasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState(false);

  useEffect(() => {
    let active = true;

    async function initRecovery() {
      const supabase = createClient();
      const parsed = parseRecoveryParams(window.location.search, window.location.hash);

      if (parsed.kind === 'error') {
        if (!active) return;
        setLinkProblem(
          parsed.errorCode === 'otp_expired'
            ? 'Este enlace de recuperación ya caducó o fue consumido al abrirse antes (por ejemplo, por una vista previa del correo). Solicita uno nuevo.'
            : 'El enlace de recuperación no es válido o ha caducado. Solicita uno nuevo desde el acceso.',
        );
        setHasSession(false);
        setReady(true);
        return;
      }

      if (parsed.kind === 'token_hash') {
        await supabase.auth
          .verifyOtp({ token_hash: parsed.tokenHash, type: parsed.type })
          .catch(() => null);
      } else if (parsed.kind === 'implicit_tokens') {
        await supabase.auth
          .setSession({
            access_token: parsed.accessToken,
            refresh_token: parsed.refreshToken,
          })
          .catch(() => null);
      } else if (parsed.kind === 'pkce_code') {
        const exchangeRes = await supabase.auth
          .exchangeCodeForSession(parsed.code)
          .catch(() => null);
        if (exchangeRes?.error && active) {
          setLinkProblem(
            'El enlace se abrió en un navegador o teléfono distinto al que lo pidió. Solicita uno nuevo desde el acceso para recibir un enlace compatible con cualquier dispositivo.',
          );
        }
      }

      if (parsed.kind !== 'none' && typeof window.history?.replaceState === 'function') {
        window.history.replaceState(null, '', '/auth/update-password');
      }

      const { data } = await supabase.auth.getUser();
      if (!active) return;
      setHasSession(Boolean(data.user));
      setReady(true);
    }

    void initRecovery();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError('No se pudo actualizar la contraseña. Vuelve a solicitar un enlace.');
        setSaving(false);
        return;
      }

      setUpdated(true);
      router.replace('/');
      router.refresh();
    } catch {
      setError('Error de conexión al actualizar la contraseña.');
      setSaving(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-muted px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface-card p-6 shadow-xs">
        <p className="text-[11px] font-bold tracking-wider text-brand-primary uppercase">
          Recuperación de acceso
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">
          Nueva contraseña
        </h1>
        <p className="mt-1 text-sm text-ink-subtle">
          Elige una contraseña segura de al menos 8 caracteres para tu cuenta de Daybook.
        </p>

        {!ready ? (
          <div className="mt-6 flex items-center justify-center gap-2 py-8 text-sm text-ink-subtle">
            <Loader2 className="h-4 w-4 animate-spin" />
            Verificando enlace...
          </div>
        ) : !hasSession ? (
          <div className="mt-6 space-y-4">
            <div
              role="alert"
              className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              {linkProblem ??
                'El enlace de recuperación ha caducado o no es válido. Solicita uno nuevo desde el acceso.'}
            </div>
            <Link
              href="/login"
              className="flex min-h-11 w-full items-center justify-center rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A]"
            >
              Ir a iniciar sesión
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="new-password"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Nueva contraseña
              </label>
              <input
                id="new-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-4 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="mb-1.5 block text-sm font-medium text-slate-700"
              >
                Confirmar contraseña
              </label>
              <input
                id="confirm-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repite la contraseña"
                className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-4 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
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

            {updated ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
                <Check className="h-4 w-4" />
                Contraseña actualizada. Entrando...
              </div>
            ) : null}

            <button
              type="submit"
              disabled={saving}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Guardando...
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" />
                  Guardar nueva contraseña
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
