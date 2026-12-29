import { describe, expect, it } from 'vitest';
import { buildSafeShortcutUrl, getIosShortcutOptions } from '@/lib/navigation';

describe('getIosShortcutOptions', () => {
  it('incluye overtime_now y meds_next cuando showMedications es true', () => {
    const options = getIosShortcutOptions({ showMedications: true });
    expect(options.map((o) => o.id)).toEqual(['overtime_now', 'meds_next']);
    expect(options[0].path).toBe('/overtime?quick=now');
    expect(options[1].path).toBe('/meds?focus=next');
  });

  it('incluye solo overtime_now cuando showMedications es false', () => {
    const options = getIosShortcutOptions({ showMedications: false });
    expect(options.map((o) => o.id)).toEqual(['overtime_now']);
    expect(options[0].path).toBe('/overtime?quick=now');
  });
});

describe('buildSafeShortcutUrl', () => {
  it('construye URL completa para orígenes https y http locales', () => {
    expect(buildSafeShortcutUrl('https://daybook.example.com', '/overtime?quick=now')).toBe(
      'https://daybook.example.com/overtime?quick=now'
    );
    expect(buildSafeShortcutUrl('http://127.0.0.1:3000', '/meds?focus=next')).toBe(
      'http://127.0.0.1:3000/meds?focus=next'
    );
  });

  it('rechaza orígenes javascript:, credenciales en URL o vacíos devolviendo solo la ruta', () => {
    expect(buildSafeShortcutUrl('javascript:alert(1)', '/overtime?quick=now')).toBe(
      '/overtime?quick=now'
    );
    expect(buildSafeShortcutUrl('https://user:pass@daybook.example.com', '/meds?focus=next')).toBe(
      '/meds?focus=next'
    );
    expect(buildSafeShortcutUrl('', '/overtime?quick=now')).toBe('/overtime?quick=now');
    expect(buildSafeShortcutUrl(null, '/overtime?quick=now')).toBe('/overtime?quick=now');
  });

  it('normaliza rutas inseguras como //evil.com a /', () => {
    expect(buildSafeShortcutUrl('https://daybook.example.com', '//evil.com')).toBe(
      'https://daybook.example.com/'
    );
    expect(buildSafeShortcutUrl(null, '//evil.com')).toBe('/');
  });
});
