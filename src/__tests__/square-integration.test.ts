import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, parseEncryptionKey } from '../lib/security/encryption';
import {
  signSquareOAuthState,
  verifySquareOAuthState,
  verifySquareWebhookSignature,
} from '../lib/integrations/square/client';
import { getSquareConfig, isSquareConfigured } from '../lib/integrations/square/config';
import {
  computeSquareTimecardWorkedMinutes,
  formatSquareTeamMemberName,
} from '../lib/integrations/square/squareService';
import { computePlannedVsActualOvertime } from '../lib/services/timeClockService';
import { buildMonthlyPayrollReport } from '../lib/services/payrollExportService';

const TEST_HEX_KEY = randomBytes(32).toString('hex');
const TEST_B64_KEY = randomBytes(32).toString('base64');

const ENV_KEYS = [
  'SQUARE_APP_ID',
  'SQUARE_APP_SECRET',
  'SQUARE_TOKEN_ENCRYPTION_KEY',
  'SQUARE_ENVIRONMENT',
] as const;

const originalEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) {
  originalEnv[key] = process.env[key];
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
});

describe('encryption (AES-256-GCM)', () => {
  it('cifra y descifra secretos con clave hex de 64 chars y base64 de 32 bytes', () => {
    expect(parseEncryptionKey(TEST_HEX_KEY).length).toBe(32);
    expect(parseEncryptionKey(TEST_B64_KEY).length).toBe(32);

    const secret = 'sq0atp-token-de-prueba-seguro-12345';
    const encrypted = encryptSecret(secret, TEST_HEX_KEY);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted.split(':')).toHaveLength(4);
    expect(decryptSecret(encrypted, TEST_HEX_KEY)).toBe(secret);

    const encryptedB64 = encryptSecret(secret, TEST_B64_KEY);
    expect(decryptSecret(encryptedB64, TEST_B64_KEY)).toBe(secret);
  });

  it('rechaza clave inválida, versión no soportada o etiqueta alterada', () => {
    expect(() => parseEncryptionKey('clave-corta')).toThrow();
    expect(() => parseEncryptionKey('abcd')).toThrow();

    const encrypted = encryptSecret('mi-secreto', TEST_HEX_KEY);
    const parts = encrypted.split(':');
    expect(() => decryptSecret(`v2:${parts[1]}:${parts[2]}:${parts[3]}`, TEST_HEX_KEY)).toThrow();
    expect(() => decryptSecret(encrypted, TEST_B64_KEY)).toThrow();

    const tamperedTag = Buffer.from(parts[2], 'base64');
    tamperedTag[0] ^= 0xff;
    const tampered = `${parts[0]}:${parts[1]}:${tamperedTag.toString('base64')}:${parts[3]}`;
    expect(() => decryptSecret(tampered, TEST_HEX_KEY)).toThrow();
  });
});

describe('Square webhook HMAC & OAuth state', () => {
  it('verifica firma HMAC-SHA256 exacta sobre notificationUrl + rawBody', () => {
    const signatureKey = 'sq_webhook_secret_key';
    const notificationUrl = 'https://daybook.example.com/api/webhooks/square';
    const rawBody = '{"merchant_id":"M123","type":"labor.timecard.updated","event_id":"E1","created_at":"2026-12-21T10:00:00Z"}';

    const validSig = createHmac('sha256', signatureKey)
      .update(`${notificationUrl}${rawBody}`, 'utf8')
      .digest('base64');

    expect(
      verifySquareWebhookSignature({
        signatureHeader: validSig,
        rawBody,
        signatureKey,
        notificationUrl,
      }),
    ).toBe(true);

    expect(
      verifySquareWebhookSignature({
        signatureHeader: validSig,
        rawBody: `${rawBody} `,
        signatureKey,
        notificationUrl,
      }),
    ).toBe(false);

    expect(
      verifySquareWebhookSignature({
        signatureHeader: 'firma-invalida',
        rawBody,
        signatureKey,
        notificationUrl,
      }),
    ).toBe(false);
  });

  it('firma y valida state OAuth rechazando alteraciones y expiración', () => {
    const secret = 'oauth_hmac_secret';
    const validState = signSquareOAuthState(
      {
        organizationId: '11111111-1111-4111-8111-111111111111',
        userId: '22222222-2222-4222-8222-222222222222',
        nonce: 'abc123nonce',
        exp: Date.now() + 60_000,
      },
      secret,
    );

    const parsed = verifySquareOAuthState(validState, secret);
    expect(parsed?.nonce).toBe('abc123nonce');
    expect(verifySquareOAuthState(validState, 'otro-secreto')).toBeNull();
    expect(verifySquareOAuthState(`${validState}x`, secret)).toBeNull();

    const expiredState = signSquareOAuthState(
      {
        organizationId: '11111111-1111-4111-8111-111111111111',
        userId: '22222222-2222-4222-8222-222222222222',
        nonce: 'expired',
        exp: Date.now() - 1000,
      },
      secret,
    );
    expect(verifySquareOAuthState(expiredState, secret)).toBeNull();
  });
});

describe('Square config graceful fallback', () => {
  it('devuelve false sin lanzar si faltan variables de entorno', () => {
    delete process.env.SQUARE_APP_ID;
    delete process.env.SQUARE_APP_SECRET;
    delete process.env.SQUARE_TOKEN_ENCRYPTION_KEY;

    expect(isSquareConfigured()).toBe(false);
    expect(() => getSquareConfig()).toThrow();
  });

  it('reconoce configuración válida con SQUARE_ENVIRONMENT=sandbox por defecto', () => {
    process.env.SQUARE_APP_ID = 'sq0idp-test';
    process.env.SQUARE_APP_SECRET = 'sq0csp-secret';
    process.env.SQUARE_TOKEN_ENCRYPTION_KEY = TEST_HEX_KEY;
    delete process.env.SQUARE_ENVIRONMENT;

    expect(isSquareConfigured()).toBe(true);
    const cfg = getSquareConfig();
    expect(cfg.environment).toBe('sandbox');
    expect(cfg.apiVersion).toBe('2025-05-21');
  });
});

describe('Square timecard mapping & payroll compatibility', () => {
  it('formatea nombre de empleado y calcula minutos netos descontando pausas no pagadas', () => {
    expect(formatSquareTeamMemberName({ id: 'TM_1234', given_name: 'Lucía', family_name: 'Pérez' })).toBe(
      'Lucía Pérez',
    );
    expect(formatSquareTeamMemberName({ id: 'TM_9999' })).toBe('Empleado Square 9999');

    const worked = computeSquareTimecardWorkedMinutes({
      id: 'TC_1',
      location_id: 'LOC_1',
      team_member_id: 'TM_1',
      start_at: '2026-12-21T08:00:00Z',
      end_at: '2026-12-21T16:30:00Z',
      status: 'CLOSED',
      breaks: [
        { start_at: '2026-12-21T12:00:00Z', end_at: '2026-12-21T12:30:00Z', is_paid: false },
        { start_at: '2026-12-21T14:00:00Z', end_at: '2026-12-21T14:15:00Z', is_paid: true },
      ],
    });
    expect(worked).toBe(480);

    const extra = computePlannedVsActualOvertime({
      plannedEndIso: '2026-12-21T16:00:00Z',
      clockOutIso: '2026-12-21T16:30:00Z',
      graceMinutes: 10,
    });
    expect(extra).toBe(30);
  });

  it('suma fichajes de Square por employee_id aunque user_id sea null y excluye voided', () => {
    const report = buildMonthlyPayrollReport({
      month: '2026-12',
      timeZone: 'Europe/Madrid',
      members: [
        {
          id: 'm-1',
          organization_id: 'org-1',
          user_id: 'u-1',
          role: 'employee',
          department_id: null,
          status: 'active',
          full_name: 'Lucía Pérez',
          email: null,
          phone: null,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      employees: [
        {
          id: 'emp-sq-1',
          organization_id: 'org-1',
          department_id: null,
          user_id: 'u-1',
          legacy_calendar_id: null,
          full_name: 'Lucía Pérez',
          color: '#1E3A8A',
          is_active: true,
          external_provider: 'square',
          external_id: 'TM_1',
          external_synced_at: null,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
      departments: [],
      events: [],
      clockEntries: [
        {
          id: 'clk-sq-1',
          organization_id: 'org-1',
          user_id: null,
          employee_id: 'emp-sq-1',
          shift_id: null,
          clock_in: '2026-12-21T08:00:00Z',
          clock_out: '2026-12-21T16:00:00Z',
          planned_start: null,
          planned_end: null,
          worked_minutes: 480,
          overtime_generated_minutes: 0,
          generated_overtime_id: null,
          status: 'clocked_out',
          notes: null,
          external_provider: 'square',
          external_id: 'TC_1',
          created_at: '2026-12-21T08:00:00Z',
        },
        {
          id: 'clk-sq-voided',
          organization_id: 'org-1',
          user_id: null,
          employee_id: 'emp-sq-1',
          shift_id: null,
          clock_in: '2026-12-22T08:00:00Z',
          clock_out: '2026-12-22T12:00:00Z',
          planned_start: null,
          planned_end: null,
          worked_minutes: 240,
          overtime_generated_minutes: 0,
          generated_overtime_id: null,
          status: 'voided',
          notes: null,
          voided_at: '2026-12-22T13:00:00Z',
          external_provider: 'square',
          external_id: 'TC_2',
          created_at: '2026-12-22T08:00:00Z',
        },
      ],
      overtimeEntries: [],
    });

    expect(report).toHaveLength(1);
    expect(report[0].clockedMinutes).toBe(480);
  });
});
