import { describe, expect, it } from 'vitest';
import { urlBase64ToUint8Array, vapidKeysMatch } from '@/lib/push/vapid';

describe('VAPID rotation helpers', () => {
  it('detecta coincidencia exacta y detecta rotación de clave VAPID', () => {
    const keyA = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    const keyB = 'BO_different_key_bytes_for_testing_vapid_rotation_detection_1234567890abcdef1234567890ab';

    const bytesA = urlBase64ToUint8Array(keyA);

    expect(vapidKeysMatch(bytesA.buffer, keyA)).toBe(true);
    expect(vapidKeysMatch(bytesA.buffer, keyB)).toBe(false);
    expect(vapidKeysMatch(null, keyA)).toBe(false);
  });
});
