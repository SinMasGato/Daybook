export const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
] as const;

export const EXTRA_GEMINI_FALLBACK_MODELS = [
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-pro',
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

/**
 * Combina los modelos configurados con todos los respaldos conocidos en orden,
 * garantizando que una variable GEMINI_MODEL obsoleta nunca bloquee los backups.
 */
export function buildGeminiCandidateModels(
  rawModelsEnv?: string,
  rawSingleModelEnv?: string,
): string[] {
  const configured = getConfiguredGeminiModels(rawModelsEnv, rawSingleModelEnv);
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const model of [
    ...configured,
    ...DEFAULT_GEMINI_MODELS,
    ...EXTRA_GEMINI_FALLBACK_MODELS,
  ]) {
    if (!model || seen.has(model)) continue;
    seen.add(model);
    unique.push(model);
  }

  return unique;
}
