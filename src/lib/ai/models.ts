export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
] as const;

/**
 * Obtiene la lista ordenada de modelos Gemini desde una variable separada por comas.
 * Recorta espacios, elimina vacíos y duplicados; si queda vacía usa los modelos por defecto.
 */
export function getConfiguredGeminiModels(rawEnv?: string): string[] {
  if (!rawEnv) {
    return [...DEFAULT_GEMINI_MODELS];
  }

  const unique: string[] = [];
  const seen = new Set<string>();

  for (const part of rawEnv.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }

  return unique.length > 0 ? unique : [...DEFAULT_GEMINI_MODELS];
}
