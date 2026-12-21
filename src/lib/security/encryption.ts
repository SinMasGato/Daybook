import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const CIPHER_ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT_VERSION = 'v1';

/**
 * Parsea y valida una clave de cifrado simétrica de 256 bits (32 bytes).
 * Acepta 64 caracteres hexadecimales o una cadena base64 que decodifique exactamente a 32 bytes.
 */
export function parseEncryptionKey(rawKey?: string): Buffer {
  const source = (rawKey ?? process.env.SQUARE_TOKEN_ENCRYPTION_KEY ?? '').trim();
  if (!source) {
    throw new Error('Falta configurar SQUARE_TOKEN_ENCRYPTION_KEY (32 bytes en hex o base64).');
  }

  if (/^[0-9a-fA-F]{64}$/.test(source)) {
    return Buffer.from(source, 'hex');
  }

  const base64Regex = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!base64Regex.test(source)) {
    throw new Error('La clave de cifrado debe tener 64 caracteres hex o base64 válido de 32 bytes.');
  }

  const decoded = Buffer.from(source, 'base64');
  if (decoded.length !== KEY_BYTES) {
    throw new Error(`La clave de cifrado debe decodificar exactamente a ${KEY_BYTES} bytes.`);
  }
  return decoded;
}

/**
 * Cifra un secreto en formato versionado `v1:{ivB64}:{tagB64}:{cipherB64}` usando AES-256-GCM.
 */
export function encryptSecret(plaintext: string, rawKey?: string): string {
  const key = parseEncryptionKey(rawKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER_ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    FORMAT_VERSION,
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

/**
 * Descifra un secreto previamente cifrado con `encryptSecret`, validando versión, tamaños e integridad GCM.
 */
export function decryptSecret(payload: string, rawKey?: string): string {
  const key = parseEncryptionKey(rawKey);
  const parts = payload.split(':');
  if (parts.length !== 4) {
    throw new Error('Formato de secreto cifrado inválido: se esperaban 4 segmentos.');
  }

  const [version, ivB64, tagB64, cipherB64] = parts;
  if (version !== FORMAT_VERSION) {
    throw new Error(`Versión de cifrado no soportada: ${version}.`);
  }

  const iv = Buffer.from(ivB64, 'base64');
  if (iv.length !== IV_BYTES) {
    throw new Error(`Vector de inicialización inválido: se esperaban ${IV_BYTES} bytes.`);
  }

  const authTag = Buffer.from(tagB64, 'base64');
  if (authTag.length !== TAG_BYTES) {
    throw new Error(`Etiqueta de autenticación inválida: se esperaban ${TAG_BYTES} bytes.`);
  }

  const ciphertext = Buffer.from(cipherB64, 'base64');
  const decipher = createDecipheriv(CIPHER_ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
