import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  validateMigrationFilenames,
  validateMigrationSqlSecurity,
} from '@/lib/validation/migrations';

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');

describe('migraciones de Supabase', () => {
  it('mantiene un orden secuencial sin duplicados desde 001 en supabase/migrations', () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((name) => !name.startsWith('.'));
    const result = validateMigrationFilenames(files);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ordered.length).toBeGreaterThanOrEqual(21);
      expect(result.ordered[0].prefix).toBe('001');
    }
  });

  it('cumple reglas de seguridad RLS en todos los archivos SQL reales', () => {
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((name) => !name.startsWith('.'))
      .sort();

    for (const filename of files) {
      const content = readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');
      const errors = validateMigrationSqlSecurity({ filename, content });
      expect(errors, `Falló la seguridad en ${filename}`).toEqual([]);
    }
  });

  it('rechaza prefijos duplicados', () => {
    const result = validateMigrationFilenames([
      '001_a.sql',
      '002_b.sql',
      '002_c.sql',
    ]);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('duplicado'))).toBe(true);
    }
  });

  it('rechaza saltos de numeración', () => {
    const result = validateMigrationFilenames(['001_a.sql', '003_c.sql']);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('Salto'))).toBe(true);
    }
  });

  it('rechaza secuencias que no empiezan en 001', () => {
    const result = validateMigrationFilenames(['002_b.sql']);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('001'))).toBe(true);
    }
  });

  it('rechaza nombres de archivo inválidos', () => {
    const result = validateMigrationFilenames([
      '22_sin_cero.sql',
      '001-con-guion.sql',
      'README.txt',
    ]);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBe(3);
    }
  });

  it('rechaza CREATE TABLE sin ENABLE ROW LEVEL SECURITY', () => {
    const errors = validateMigrationSqlSecurity({
      filename: '099_sin_rls.sql',
      content: 'CREATE TABLE public.ejemplo (id uuid primary key);',
    });

    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('ENABLE ROW LEVEL SECURITY');
  });
});