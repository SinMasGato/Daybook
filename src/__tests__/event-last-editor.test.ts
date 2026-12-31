import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatEventLastEditorLabel } from '@/lib/security/coworkerPrivacy';

describe('formatEventLastEditorLabel y migración 033_event_last_editor', () => {
  it('devuelve null si no hay updatedAt', () => {
    expect(
      formatEventLastEditorLabel({
        updatedAt: null,
        updatedBy: 'user-1',
        viewerUserId: 'user-1',
        timeZone: 'Europe/Madrid',
      }),
    ).toBeNull();
  });

  it('muestra "por ti" cuando el último editor es el propio usuario', () => {
    const label = formatEventLastEditorLabel({
      updatedAt: '2026-12-31T10:15:00.000Z',
      updatedBy: 'user-1',
      viewerUserId: 'user-1',
      editorNameByUserId: { 'user-1': 'Carlos Pérez' },
      timeZone: 'Europe/Madrid',
    });

    expect(label).toContain('Último cambio por ti · ');
    expect(label).toContain('11:15');
  });

  it('muestra el primer nombre cuando el último editor es un compañero conocido', () => {
    const label = formatEventLastEditorLabel({
      updatedAt: '2026-12-31T10:15:00.000Z',
      updatedBy: 'user-2',
      viewerUserId: 'user-1',
      editorNameByUserId: { 'user-2': 'Ana Gómez' },
      timeZone: 'Europe/Madrid',
    });

    expect(label).toContain('Último cambio por Ana · ');
    expect(label).toContain('11:15');
  });

  it('muestra "por un compañero" cuando el ID no está en el mapa', () => {
    const label = formatEventLastEditorLabel({
      updatedAt: '2026-12-31T10:15:00.000Z',
      updatedBy: 'user-99',
      viewerUserId: 'user-1',
      editorNameByUserId: {},
      timeZone: 'Europe/Madrid',
    });

    expect(label).toContain('Último cambio por un compañero · ');
  });

  it('la migración 033 define trigger servidor seguro y anti-spoofing', () => {
    const sqlPath = path.resolve(
      process.cwd(),
      'supabase/migrations/033_event_last_editor.sql',
    );
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = public');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.track_event_last_editor() FROM PUBLIC, anon');
    expect(sql).toContain('BEFORE INSERT OR UPDATE ON public.events');
  });
});
