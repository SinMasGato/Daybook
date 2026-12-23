import { describe, expect, it } from 'vitest';
import { parseRecoveryParams } from '@/lib/security/recovery';

describe('parseRecoveryParams', () => {
  it('detecta errores de enlace caducado en query o fragmento hash', () => {
    expect(
      parseRecoveryParams('', '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid'),
    ).toEqual({
      kind: 'error',
      errorCode: 'otp_expired',
      errorDescription: 'Email link is invalid',
    });
  });

  it('extrae token_hash para enlaces OTP de recuperación', () => {
    expect(parseRecoveryParams('?token_hash=abc123&type=recovery', '')).toEqual({
      kind: 'token_hash',
      tokenHash: 'abc123',
      type: 'recovery',
    });
  });

  it('extrae access_token y refresh_token del flujo implícito cross-device', () => {
    expect(
      parseRecoveryParams('', '#access_token=tok_a&refresh_token=tok_r&type=recovery'),
    ).toEqual({
      kind: 'implicit_tokens',
      accessToken: 'tok_a',
      refreshToken: 'tok_r',
      type: 'recovery',
    });
  });

  it('extrae code de PKCE cuando viene en query string', () => {
    expect(parseRecoveryParams('?code=pkce-xyz', '')).toEqual({
      kind: 'pkce_code',
      code: 'pkce-xyz',
    });
  });

  it('devuelve kind none si no hay parámetros de recuperación', () => {
    expect(parseRecoveryParams('', '')).toEqual({ kind: 'none' });
  });
});
