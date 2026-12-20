import { describe, expect, it } from 'vitest';
import { DEFAULT_GEMINI_MODELS, getConfiguredGeminiModels } from '@/lib/ai/models';

describe('getConfiguredGeminiModels', () => {
  it('devuelve los modelos por defecto con undefined o cadena vacía', () => {
    expect(getConfiguredGeminiModels(undefined)).toEqual([...DEFAULT_GEMINI_MODELS]);
    expect(getConfiguredGeminiModels('')).toEqual([...DEFAULT_GEMINI_MODELS]);
    expect(getConfiguredGeminiModels('   ,  , ')).toEqual([...DEFAULT_GEMINI_MODELS]);
  });

  it('recorta espacios y elimina duplicados preservando el orden', () => {
    expect(
      getConfiguredGeminiModels(' gemini-3.8-flash , gemini-3.5-flash-lite , gemini-3.8-flash '),
    ).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  });

  it('admite una lista personalizada de modelos o fallback a GEMINI_MODEL único', () => {
    expect(getConfiguredGeminiModels('modelo-a, modelo-b,modelo-c')).toEqual([
      'modelo-a',
      'modelo-b',
      'modelo-c',
    ]);
    expect(getConfiguredGeminiModels(undefined, 'gemini-pro-custom')).toEqual([
      'gemini-pro-custom',
    ]);
  });
});
