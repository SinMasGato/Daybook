/**
 * Convierte una clave pública VAPID Base64URL a Uint8Array compatible con PushManager.
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = globalThis.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Compara la clave VAPID almacenada en una suscripción Push existente frente a la clave activa.
 * Permite detectar rotaciones de clave VAPID y re-suscribir el dispositivo en silencio.
 */
export function vapidKeysMatch(
  existingKeyBuffer: ArrayBuffer | null | undefined,
  expectedBase64: string,
): boolean {
  if (!existingKeyBuffer || !expectedBase64) return false;
  try {
    const existingBytes = new Uint8Array(existingKeyBuffer);
    const expectedBytes = urlBase64ToUint8Array(expectedBase64);
    if (existingBytes.length !== expectedBytes.length) return false;
    for (let i = 0; i < existingBytes.length; i += 1) {
      if (existingBytes[i] !== expectedBytes[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}
