export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
] as const;

/**
 * Obtiene la lista ordenada de modelos Gemini desde GEMINI_MODELS (lista por comas)
 * o GEMINI_MODEL (modelo único). Si ambas están vacías usa los modelos por defecto.
 */
export function getConfiguredGeminiModels(
  rawModelsEnv?: string,
  rawSingleModelEnv?: string,
): string[] {
  const source = rawModelsEnv?.trim() ? rawModelsEnv : rawSingleModelEnv;
  if (!source) {
    return [...DEFAULT_GEMINI_MODELS];
  }

  const unique: string[] = [];
  const seen = new Set<string>();

  for (const part of source.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }

  return unique.length > 0 ? unique : [...DEFAULT_GEMINI_MODELS];
}
