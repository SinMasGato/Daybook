import { describe, expect, it } from 'vitest';
import { sanitizeNextPath } from '../lib/security/redirect';

describe('sanitizeNextPath', () => {
  it('permite rutas internas válidas', () => {
    expect(sanitizeNextPath('/')).toBe('/');
    expect(sanitizeNextPath('/calendar')).toBe('/calendar');
    expect(sanitizeNextPath('/overtime?new=true')).toBe('/overtime?new=true');
  });

  it('rechaza redirecciones externas, barras dobles, barras invertidas y saltos de línea', () => {
    expect(sanitizeNextPath('https://evil.com')).toBe('/');
    expect(sanitizeNextPath('//evil.com')).toBe('/');
    expect(sanitizeNextPath('/\\evil.com')).toBe('/');
    expect(sanitizeNextPath('/calendar\r\nLocation: https://evil.com')).toBe('/');
    expect(sanitizeNextPath('/calendar\n')).toBe('/');
    expect(sanitizeNextPath('/calendar\r')).toBe('/');
  });

  it('devuelve "/" para null o cadena vacía', () => {
    expect(sanitizeNextPath(null)).toBe('/');
    expect(sanitizeNextPath('')).toBe('/');
  });
});
