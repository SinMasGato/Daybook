import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('A2: PWA manifest y metadatos de Daybook', () => {
  it('manifest.webmanifest mantiene name, colores y shortcut /overtime?quick=now', () => {
    const raw = fs.readFileSync(
      path.join(process.cwd(), 'public', 'manifest.webmanifest'),
      'utf8',
    );
    const manifest = JSON.parse(raw) as {
      name: string;
      theme_color: string;
      background_color: string;
      shortcuts: Array<{ name: string; url: string }>;
    };

    expect(manifest.name).toBe('Daybook');
    expect(manifest.theme_color).toBe('#0f172a');
    expect(manifest.background_color).toBe('#0f172a');
    expect(manifest.shortcuts).toContainEqual(
      expect.objectContaining({
        name: 'Apuntar horas',
        url: '/overtime?quick=now',
      }),
    );
  });
});
