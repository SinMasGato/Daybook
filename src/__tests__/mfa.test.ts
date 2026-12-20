import { describe, expect, it } from 'vitest';
import {
  evaluateMfaGate,
  formatQrCodeDataUrl,
  isValidTotpCode,
} from '../lib/security/mfa';

describe('formatQrCodeDataUrl', () => {
  it('antepone el prefijo data:image/svg+xml;utf-8, cuando Supabase devuelve XML SVG crudo', () => {
    const result = formatQrCodeDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#000"/></svg>');
    expect(result.startsWith('data:image/svg+xml;utf-8,')).toBe(true);
    expect(result).toContain('%23000');
  });

  it('conserva intacto el QR si ya viene con prefijo data:image/', () => {
    const dataUrl = 'data:image/svg+xml;utf-8,%3Csvg%3E%3C/svg%3E';
    expect(formatQrCodeDataUrl(dataUrl)).toBe(dataUrl);
  });
});

describe('isValidTotpCode', () => {
  it('acepta exactamente 6 dígitos y rechaza formatos inválidos', () => {
    expect(isValidTotpCode('123456')).toBe(true);
    expect(isValidTotpCode(' 004219 ')).toBe(true);
    expect(isValidTotpCode('12345')).toBe(false);
    expect(isValidTotpCode('1234567')).toBe(false);
    expect(isValidTotpCode('12a456')).toBe(false);
  });
});

describe('evaluateMfaGate', () => {
  it('permite acceso completo cuando la sesión ya tiene nivel aal2', () => {
    expect(
      evaluateMfaGate({
        currentLevel: 'aal2',
        nextLevel: 'aal2',
        hasVerifiedFactor: true,
        isManager: true,
      }),
    ).toBe('ok');
  });

  it('exige verificar el código de 6 dígitos si tiene factor verificado y entró con aal1', () => {
    expect(
      evaluateMfaGate({
        currentLevel: 'aal1',
        nextLevel: 'aal2',
        hasVerifiedFactor: false,
        isManager: false,
      }),
    ).toBe('verify');

    expect(
      evaluateMfaGate({
        currentLevel: 'aal1',
        nextLevel: 'aal1',
        hasVerifiedFactor: true,
        isManager: true,
      }),
    ).toBe('verify');
  });

  it('fuerza a los encargados sin 2FA configurado a vincular su autenticador primero', () => {
    expect(
      evaluateMfaGate({
        currentLevel: 'aal1',
        nextLevel: 'aal1',
        hasVerifiedFactor: false,
        isManager: true,
      }),
    ).toBe('enroll');
  });

  it('permite operar con aal1 a empleados y usuarios personales sin 2FA obligatorio', () => {
    expect(
      evaluateMfaGate({
        currentLevel: 'aal1',
        nextLevel: 'aal1',
        hasVerifiedFactor: false,
        isManager: false,
      }),
    ).toBe('ok');
  });
});
