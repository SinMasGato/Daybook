import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Type } from '@google/genai';

const mockGenerateContent = vi.fn();
const mockListModels = vi.fn();
const mockGoogleGenAIConstructor = vi.fn();

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: mockGenerateContent,
        list: mockListModels,
      };
      constructor(options: { apiKey: string }) {
        mockGoogleGenAIConstructor(options);
      }
    },
  };
});

import { extractStructuredJsonFromImage } from '@/lib/ai/provider';
import { DEFAULT_GEMINI_MODELS } from '@/lib/ai/models';

const baseParams = {
  apiKey: '  test-key-123 \n',
  systemInstruction: 'Eres un extractor estructurado.',
  prompt: 'Extrae horarios.',
  responseSchema: {
    type: Type.OBJECT,
    properties: {
      items: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
  },
  mimeType: 'image/png',
  base64Data: 'aGVsbG8=',
};

describe('extractStructuredJsonFromImage', () => {
  const originalGeminiModels = process.env.GEMINI_MODELS;
  const originalGeminiModel = process.env.GEMINI_MODEL;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    mockListModels.mockResolvedValue({ page: [] });
    delete process.env.GEMINI_MODELS;
    delete process.env.GEMINI_MODEL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalGeminiModels === undefined) {
      delete process.env.GEMINI_MODELS;
    } else {
      process.env.GEMINI_MODELS = originalGeminiModels;
    }
    if (originalGeminiModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = originalGeminiModel;
    }
  });

  it('incluye gemini-2.5-flash como tercer respaldo en DEFAULT_GEMINI_MODELS', () => {
    expect(DEFAULT_GEMINI_MODELS).toEqual([
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
    ]);
  });

  it('recorta espacios y saltos de línea de apiKey antes de instanciar GoogleGenAI', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: '{"items":[],"warnings":[]}' });

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result).toEqual({ ok: true, rawText: '{"items":[],"warnings":[]}' });
    expect(mockGoogleGenAIConstructor).toHaveBeenCalledWith({ apiKey: 'test-key-123' });
  });

  it('reintenta en el mismo modelo sin responseSchema cuando Gemini responde 400', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('Invalid schema argument'), { status: 400 }))
      .mockResolvedValueOnce({ text: '{"items":[],"warnings":[]}' });

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result).toEqual({ ok: true, rawText: '{"items":[],"warnings":[]}' });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(mockGenerateContent.mock.calls[0][0].model).toBe('gemini-3.8-flash');
    expect(mockGenerateContent.mock.calls[0][0].config.responseSchema).toBeDefined();
    expect(mockGenerateContent.mock.calls[1][0].model).toBe('gemini-3.8-flash');
    expect(mockGenerateContent.mock.calls[1][0].config.responseSchema).toBeUndefined();
    expect(mockGenerateContent.mock.calls[1][0].config.responseMimeType).toBe('application/json');
    expect(mockGenerateContent.mock.calls[1][0].config.systemInstruction).toBe(
      baseParams.systemInstruction,
    );
    expect(mockGenerateContent.mock.calls[1][0].config.temperature).toBe(0.1);
  });

  it('detecta API key not valid (400), detiene el bucle y lo mapea a status 401', async () => {
    mockGenerateContent.mockRejectedValueOnce(
      Object.assign(new Error('API key not valid. Please pass a valid API key.'), {
        statusCode: 400,
      }),
    );

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(401);
    }
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('respalda al siguiente modelo ante 404 y 503 hasta obtener respuesta', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('Model not found'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { code: 503 }))
      .mockResolvedValueOnce({ text: '{"items":[],"warnings":[]}' });

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result).toEqual({ ok: true, rawText: '{"items":[],"warnings":[]}' });
    expect(mockGenerateContent).toHaveBeenCalledTimes(3);
    expect(mockGenerateContent.mock.calls.map((call) => call[0].model)).toEqual([
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
    ]);
  });

  it('respalda a modelos por defecto aunque GEMINI_MODEL tenga un modelo obsoleto con 404', async () => {
    process.env.GEMINI_MODEL = 'gemini-2.0-flash';
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404 }))
      .mockResolvedValueOnce({ text: '{"items":[],"warnings":[]}' });

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result).toEqual({ ok: true, rawText: '{"items":[],"warnings":[]}' });
    expect(mockGenerateContent.mock.calls.map((call) => call[0].model)).toEqual([
      'gemini-2.0-flash',
      'gemini-3.8-flash',
    ]);
  });

  it('autodescubre un modelo flash vivo via ai.models.list() cuando los candidatos estáticos devuelven 404', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockResolvedValueOnce({ text: '{"items":[],"warnings":[]}' });

    mockListModels.mockResolvedValueOnce({
      page: [
        { name: 'models/gemini-2.5-flash-tts', supportedActions: ['generateContent'] },
        { name: 'models/text-embedding-004', supportedActions: ['embedContent'] },
        { name: 'models/gemini-live-flash-v2', supportedActions: ['generateContent'] },
        { name: 'models/gemini-3.9-flash-live-test', supportedActions: ['generateContent'] },
        { name: 'models/gemini-latest-flash', supportedActions: ['generateContent'] },
      ],
    });

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result).toEqual({ ok: true, rawText: '{"items":[],"warnings":[]}' });
    expect(mockListModels).toHaveBeenCalledTimes(1);
    expect(mockGenerateContent.mock.calls.at(-1)?.[0].model).toBe('gemini-latest-flash');
  });

  it('reintenta una vez tras espera breve cuando los modelos sufren saturación temporal 503', async () => {
    process.env.GEMINI_MODELS = 'gemini-busy-flash';
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('503'), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('404'), { status: 404 }))
      .mockRejectedValueOnce(Object.assign(new Error('503'), { status: 503 }))
      .mockResolvedValueOnce({ text: '{"items":[],"warnings":[]}' });

    const result = await extractStructuredJsonFromImage(baseParams);

    expect(result).toEqual({ ok: true, rawText: '{"items":[],"warnings":[]}' });
    expect(mockGenerateContent.mock.calls.at(-1)?.[0].model).toBe('gemini-busy-flash');
  });
});
