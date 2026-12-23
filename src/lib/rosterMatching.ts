/**
 * Utilidades puras de emparejamiento de nombres para cuadrantes (sin dependencias de Node).
 */

/**
 * Normaliza un nombre de cuadrante quitando acentos, pasando a minúsculas
 * y colapsando espacios repetidos.
 */
export function normalizeRosterKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Divide un texto normalizado en tokens alfanuméricos Unicode.
 */
export function tokenizeNormalized(value: string): string[] {
  return value.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Comprueba si `rosterName` aparece como palabra(s) contigua(s) en `title`,
 * evitando falsos positivos por subcadena (ej. "Ana" no coincide con "Mañana").
 */
export function matchesRosterWord(title: string, rosterName: string): boolean {
  const normalizedTitle = normalizeRosterKey(title);
  const normalizedRoster = normalizeRosterKey(rosterName);
  if (!normalizedTitle || !normalizedRoster) return false;

  const titleTokens = tokenizeNormalized(normalizedTitle);
  const rosterTokens = tokenizeNormalized(normalizedRoster);
  if (rosterTokens.length === 0 || titleTokens.length < rosterTokens.length) return false;

  for (let i = 0; i <= titleTokens.length - rosterTokens.length; i += 1) {
    let matches = true;
    for (let j = 0; j < rosterTokens.length; j += 1) {
      if (titleTokens[i + j] !== rosterTokens[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }

  return false;
}
