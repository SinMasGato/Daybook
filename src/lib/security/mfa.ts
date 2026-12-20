export type MfaGateAction = 'ok' | 'verify' | 'enroll';

export interface EvaluateMfaGateParams {
  currentLevel: string | null | undefined;
  nextLevel: string | null | undefined;
  hasVerifiedFactor: boolean;
  isManager: boolean;
}

/**
 * Normaliza el código SVG devuelto por Supabase mfa.enroll() para mostrarlo en <img>.
 * Respeta si ya viene como URL data: o lo codifica como SVG UTF-8 seguro para CSP.
 */
export function formatQrCodeDataUrl(qrCode: string): string {
  const trimmed = qrCode.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  return `data:image/svg+xml;utf-8,${encodeURIComponent(trimmed)}`;
}

/**
 * Valida que el código TOTP tenga exactamente 6 dígitos numéricos.
 */
export function isValidTotpCode(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

/**
 * Decide si la sesión puede pasar ('ok'), debe introducir su código 2FA ('verify')
 * o si es un encargado sin 2FA configurado que debe vincular su app ('enroll').
 */
export function evaluateMfaGate({
  currentLevel,
  nextLevel,
  hasVerifiedFactor,
  isManager,
}: EvaluateMfaGateParams): MfaGateAction {
  const effectiveCurrent = currentLevel ?? 'aal1';
  if (effectiveCurrent === 'aal2') {
    return 'ok';
  }

  if (nextLevel === 'aal2' || hasVerifiedFactor) {
    return 'verify';
  }

  if (isManager) {
    return 'enroll';
  }

  return 'ok';
}
