// Validación del orden secuencial, unicidad de prefijos y seguridad RLS de las migraciones SQL.

export const MIGRATION_FILENAME_REGEX = /^(\d{3})_([a-z0-9_]+)\.sql$/;

export interface ParsedMigrationFile {
  index: number;
  prefix: string;
  filename: string;
}

export type MigrationValidationResult =
  | { ok: true; ordered: ParsedMigrationFile[] }
  | { ok: false; errors: string[] };

const CREATE_TABLE_REGEX = /\bCREATE\s+TABLE\b/i;
const ENABLE_RLS_REGEX = /\bENABLE\s+ROW\s+LEVEL\s+SECURITY\b/i;

/**
 * Valida que los nombres de archivo de migración cumplan el formato `NNN_descripcion.sql`,
 * no tengan prefijos duplicados y formen una secuencia contigua desde `001`.
 */
export function validateMigrationFilenames(filenames: string[]): MigrationValidationResult {
  const errors: string[] = [];
  const parsed: ParsedMigrationFile[] = [];
  const seenPrefixes = new Map<string, string[]>();

  for (const filename of filenames) {
    if (!filename || filename.trim().length === 0) {
      errors.push('Se encontró un nombre de migración vacío.');
      continue;
    }

    const match = MIGRATION_FILENAME_REGEX.exec(filename);
    if (!match) {
      errors.push(
        `Nombre de migración inválido: "${filename}". Debe cumplir ${MIGRATION_FILENAME_REGEX.source}.`
      );
      continue;
    }

    const prefix = match[1];
    const index = Number.parseInt(prefix, 10);
    parsed.push({ index, prefix, filename });

    const existing = seenPrefixes.get(prefix) ?? [];
    existing.push(filename);
    seenPrefixes.set(prefix, existing);
  }

  // Detectar prefijos numéricos duplicados.
  for (const [prefix, files] of seenPrefixes.entries()) {
    if (files.length > 1) {
      errors.push(
        `Prefijo de migración duplicado "${prefix}": ${files.sort().join(', ')}.`
      );
    }
  }

  const ordered = [...parsed].sort((a, b) => {
    if (a.index !== b.index) return a.index - b.index;
    return a.filename.localeCompare(b.filename);
  });

  // Verificar secuencia contigua empezando en 001 solo si no hay prefijos duplicados
  // para evitar errores ruidosos en cascada.
  if (ordered.length > 0 && ![...seenPrefixes.values()].some((files) => files.length > 1)) {
    if (ordered[0].index !== 1) {
      errors.push(
        `La secuencia de migraciones debe empezar en "001", pero empieza en "${ordered[0].prefix}" (${ordered[0].filename}).`
      );
    } else {
      for (let i = 0; i < ordered.length; i += 1) {
        const expected = i + 1;
        if (ordered[i].index !== expected) {
          const expectedPrefix = String(expected).padStart(3, '0');
          errors.push(
            `Salto en la numeración de migraciones: se esperaba "${expectedPrefix}", pero se encontró "${ordered[i].prefix}" (${ordered[i].filename}).`
          );
          break;
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, ordered };
}

/**
 * Comprueba reglas básicas de seguridad en el contenido SQL de una migración:
 * - No puede estar vacío.
 * - Si crea tablas (`CREATE TABLE`), debe habilitar RLS (`ENABLE ROW LEVEL SECURITY`).
 */
export function validateMigrationSqlSecurity(params: {
  filename: string;
  content: string;
}): string[] {
  const { filename, content } = params;
  const errors: string[] = [];

  if (!content || content.trim().length === 0) {
    errors.push(`La migración "${filename}" está vacía.`);
    return errors;
  }

  if (CREATE_TABLE_REGEX.test(content) && !ENABLE_RLS_REGEX.test(content)) {
    errors.push(
      `La migración "${filename}" contiene CREATE TABLE pero no incluye ENABLE ROW LEVEL SECURITY.`
    );
  }

  return errors;
}