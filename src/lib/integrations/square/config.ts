import { parseEncryptionKey } from '@/lib/security/encryption';

export type SquareEnvironment = 'sandbox' | 'production';

export const SQUARE_DEFAULT_API_VERSION = '2025-05-21';

export const SQUARE_DEFAULT_SCOPES = [
  'MERCHANT_PROFILE_READ',
  'EMPLOYEES_READ',
  'TIMECARDS_READ',
  'TIMECARDS_SETTINGS_READ',
] as const;

export interface SquareConfig {
  appId: string;
  appSecret: string;
  encryptionKey: string;
  environment: SquareEnvironment;
  apiBaseUrl: string;
  authBaseUrl: string;
  apiVersion: string;
  webhookSignatureKey: string | null;
  webhookNotificationUrl: string | null;
}

/**
 * Comprueba de forma segura (sin lanzar excepciones) si la integración Square POS
 * tiene todas las variables obligatorias correctamente configuradas.
 */
export function isSquareConfigured(): boolean {
  const appId = process.env.SQUARE_APP_ID?.trim() ?? '';
  const appSecret = process.env.SQUARE_APP_SECRET?.trim() ?? '';
  const rawKey = process.env.SQUARE_TOKEN_ENCRYPTION_KEY?.trim() ?? '';

  if (!appId || !appSecret || !rawKey) {
    return false;
  }

  try {
    parseEncryptionKey(rawKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * Devuelve la configuración activa de Square POS o lanza un error descriptivo si faltan variables.
 */
export function getSquareConfig(): SquareConfig {
  const appId = process.env.SQUARE_APP_ID?.trim() ?? '';
  const appSecret = process.env.SQUARE_APP_SECRET?.trim() ?? '';
  const encryptionKey = process.env.SQUARE_TOKEN_ENCRYPTION_KEY?.trim() ?? '';

  if (!appId || !appSecret || !encryptionKey) {
    throw new Error(
      'La integración con Square POS no está configurada (faltan SQUARE_APP_ID, SQUARE_APP_SECRET o SQUARE_TOKEN_ENCRYPTION_KEY).',
    );
  }

  // Validar la clave de cifrado de forma temprana.
  parseEncryptionKey(encryptionKey);

  const envRaw = (process.env.SQUARE_ENVIRONMENT ?? 'sandbox').trim().toLowerCase();
  const environment: SquareEnvironment = envRaw === 'production' ? 'production' : 'sandbox';
  const apiBaseUrl =
    environment === 'production'
      ? 'https://connect.squareup.com'
      : 'https://connect.squareupsandbox.com';
  const authBaseUrl =
    environment === 'production'
      ? 'https://connect.squareup.com'
      : 'https://connect.squareupsandbox.com';

  return {
    appId,
    appSecret,
    encryptionKey,
    environment,
    apiBaseUrl,
    authBaseUrl,
    apiVersion: process.env.SQUARE_API_VERSION?.trim() || SQUARE_DEFAULT_API_VERSION,
    webhookSignatureKey: process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim() || null,
    webhookNotificationUrl: process.env.SQUARE_WEBHOOK_NOTIFICATION_URL?.trim() || null,
  };
}
