'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, KeyRound, Loader2, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { formatQrCodeDataUrl, isValidTotpCode } from '@/lib/security/mfa';
import { sanitizeNextPath } from '@/lib/security/redirect';
import { formatShortDateEs } from '@/lib/time';

interface VerifiedFactorInfo {
  id: string;
  friendlyName: string;
  createdAt: string;
}

interface PendingEnrollment {
  factorId: string;
  qrDataUrl: string;
  secret: string;
}

interface MfaSetupCardProps {
  mandatory?: boolean;
  nextPath?: string | null;
}

export function MfaSetupCard({ mandatory = false, nextPath = null }: MfaSetupCardProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [currentLevel, setCurrentLevel] = useState<string | null>(null);
  const [verifiedFactors, setVerifiedFactors] = useState<VerifiedFactorInfo[]>([]);
  const [pendingEnrollment, setPendingEnrollment] = useState<PendingEnrollment | null>(null);
  const [code, setCode] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [confirmUnenrollId, setConfirmUnenrollId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fetchMfaState = useCallback(async () => {
    try {
      const supabase = createClient();
      const [{ data: aalData }, { data: factorsData, error: factorsError }] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors(),
      ]);

      if (factorsError) {
        return { error: 'No se pudo consultar la configuración de verificación en dos pasos.' };
      }

      const totpFactors = (factorsData?.totp ?? []).map((f) => ({
        id: f.id,
        friendlyName: f.friendly_name ?? 'App autenticadora',
        createdAt: f.created_at,
      }));

      return {
        currentLevel: aalData?.currentLevel ?? null,
        totpFactors,
        error: null,
      };
    } catch {
      return { error: 'Error de conexión al cargar la seguridad de la cuenta.' };
    }
  }, []);

  const loadMfaState = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await fetchMfaState();
    if (result.error) {
      setError(result.error);
    } else {
      setCurrentLevel(result.currentLevel ?? null);
      setVerifiedFactors(result.totpFactors ?? []);
    }
    setLoading(false);
  }, [fetchMfaState]);

  useEffect(() => {
    let active = true;
    void fetchMfaState().then((result) => {
      if (!active) return;
      if (result.error) {
        setError(result.error);
      } else {
        setCurrentLevel(result.currentLevel ?? null);
        setVerifiedFactors(result.totpFactors ?? []);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchMfaState]);

  async function handleStartEnroll() {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    setCopiedSecret(false);

    try {
      const supabase = createClient();
      const { data: existingFactors } = await supabase.auth.mfa.listFactors();

      // Elimina factores TOTP sin verificar de intentos anteriores abandonados.
      for (const factor of existingFactors?.all ?? []) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified') {
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
        }
      }

      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Google Authenticator',
      });

      if (enrollError || !data) {
        setError('No se pudo iniciar la vinculación. Verifica que TOTP esté activo en Supabase.');
        return;
      }

      setPendingEnrollment({
        factorId: data.id,
        qrDataUrl: formatQrCodeDataUrl(data.totp.qr_code),
        secret: data.totp.secret,
      });
      setCode('');
    } catch {
      setError('No se pudo generar el código QR.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelEnroll() {
    if (!pendingEnrollment) return;
    setBusy(true);
    try {
      const supabase = createClient();
      await supabase.auth.mfa.unenroll({ factorId: pendingEnrollment.factorId });
    } catch {
      // Silencioso: si falla el unenroll de un factor no verificado, cerramos el asistente igualmente.
    } finally {
      setPendingEnrollment(null);
      setCode('');
      setBusy(false);
    }
  }

  async function handleVerifyEnroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingEnrollment) return;

    const cleanCode = code.trim();
    if (!isValidTotpCode(cleanCode)) {
      setError('Introduce los 6 dígitos numéricos de tu app autenticadora.');
      return;
    }

    setBusy(true);
    setError(null);
    setStatusMessage(null);

    try {
      const supabase = createClient();
      const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
        factorId: pendingEnrollment.factorId,
      });

      if (challengeError || !challengeData) {
        setError('No se pudo iniciar el reto de verificación. Inténtalo de nuevo.');
        return;
      }

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: pendingEnrollment.factorId,
        challengeId: challengeData.id,
        code: cleanCode,
      });

      if (verifyError) {
        setError('Código incorrecto o caducado. Revisa los 6 dígitos de tu app.');
        return;
      }

      setPendingEnrollment(null);
      setCode('');
      setStatusMessage('Verificación en dos pasos activada correctamente.');

      if (mandatory) {
        const destination = sanitizeNextPath(nextPath);
        router.replace(destination);
        router.refresh();
        return;
      }

      await loadMfaState();
      router.refresh();
    } catch {
      setError('Error de conexión al verificar el código.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopySecret() {
    if (!pendingEnrollment) return;
    try {
      await navigator.clipboard.writeText(pendingEnrollment.secret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2500);
    } catch {
      setError('No se pudo copiar la clave automáticamente. Cópiala manualmente.');
    }
  }

  async function handleUnenroll(factorId: string) {
    setBusy(true);
    setError(null);
    setStatusMessage(null);

    try {
      const supabase = createClient();
      const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId });

      if (unenrollError) {
        setError('No se pudo desvincular. Requiere sesión verificada reciente (2FA).');
        return;
      }

      setConfirmUnenrollId(null);
      setStatusMessage('Autenticador desvinculado.');
      await loadMfaState();
      router.refresh();
    } catch {
      setError('Error de conexión al desvincular el autenticador.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-ink-subtle">
        <Loader2 className="h-4 w-4 animate-spin text-brand-primary" />
        Comprobando seguridad 2FA...
      </div>
    );
  }

  return (
    <div className="divide-y divide-border-subtle">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div className="flex items-center gap-2.5">
          {verifiedFactors.length > 0 ? (
            <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700" />
          ) : (
            <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
          )}
          <div>
            <p className="text-sm font-semibold text-ink">
              Verificación en dos pasos (TOTP)
            </p>
            <p className="text-xs text-ink-subtle">
              Google Authenticator, Authy o Contraseñas de Apple.
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            verifiedFactors.length > 0
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-amber-50 text-amber-800'
          }`}
        >
          {verifiedFactors.length > 0 ? '2FA activo' : 'Sin configurar'}
        </span>
      </div>

      {error ? (
        <div
          role="alert"
          className="bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      {statusMessage ? (
        <div className="bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {statusMessage}
        </div>
      ) : null}

      {verifiedFactors.length > 0 && !pendingEnrollment ? (
        <div className="space-y-3 p-4">
          {verifiedFactors.map((factor) => (
            <div
              key={factor.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-muted px-3.5 py-2.5"
            >
              <div>
                <p className="text-sm font-medium text-ink">{factor.friendlyName}</p>
                <p className="text-xs tabular-nums text-ink-subtle">
                  Vinculado el {formatShortDateEs(factor.createdAt.slice(0, 10))}
                </p>
              </div>

              {!mandatory ? (
                confirmUnenrollId === factor.id ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || currentLevel !== 'aal2'}
                      onClick={() => handleUnenroll(factor.id)}
                      className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                      Confirmar baja
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmUnenrollId(null)}
                      className="inline-flex min-h-10 items-center rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-muted"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy || currentLevel !== 'aal2'}
                    onClick={() => setConfirmUnenrollId(factor.id)}
                    title={
                      currentLevel !== 'aal2'
                        ? 'Requiere haber validado el código 2FA en esta sesión'
                        : 'Desvincular autenticador'
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    Desvincular
                  </button>
                )
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {!pendingEnrollment && verifiedFactors.length === 0 ? (
        <div className="space-y-3 p-4">
          <p className="text-sm text-ink-subtle">
            Protege el acceso de encargados con códigos temporales de 6 dígitos en tu móvil.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={handleStartEnroll}
            className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            Configurar app autenticadora (QR)
          </button>
        </div>
      ) : null}

      {pendingEnrollment ? (
        <form onSubmit={handleVerifyEnroll} className="space-y-4 p-4">
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border-subtle bg-surface-muted p-4 text-center">
            <p className="text-xs font-medium text-ink">
              1. Escanea este QR con tu app autenticadora o copia la clave manual:
            </p>
            {pendingEnrollment.qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={pendingEnrollment.qrDataUrl}
                alt="Código QR para configurar verificación en dos pasos"
                className="h-44 w-44 rounded-xl border border-border-subtle bg-surface-card p-2"
              />
            ) : null}
            <div className="flex w-full flex-col items-center gap-2">
              <code className="max-w-full break-all rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 font-mono text-xs text-ink">
                {pendingEnrollment.secret}
              </code>
              <button
                type="button"
                onClick={handleCopySecret}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                {copiedSecret ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                    Clave copiada
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar clave manual
                  </>
                )}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="mfa-enroll-code"
              className="mb-1.5 block text-xs font-semibold text-ink-subtle"
            >
              2. Introduce el código de 6 dígitos que muestra la app
            </label>
            <input
              id="mfa-enroll-code"
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-4 py-2 text-center text-base font-semibold tracking-[0.3em] tabular-nums text-ink outline-none transition focus:border-[#1E3A8A] focus:bg-surface-card focus:ring-2 focus:ring-[#1E3A8A]/15"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || code.length !== 6}
              className="inline-flex min-h-11 flex-1 select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Verificar y activar
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleCancelEnroll}
              className="inline-flex min-h-11 select-none items-center justify-center rounded-lg border border-border-subtle bg-surface-card px-4 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
