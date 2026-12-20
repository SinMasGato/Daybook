import { GoogleGenAI, type Schema } from '@google/genai';
import { getConfiguredGeminiModels } from '@/lib/ai/models';

export interface ExtractJsonFromImageParams {
  apiKey: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  mimeType: string;
  base64Data: string;
}

export interface AiProviderErrorInfo {
  status?: number;
  message: string;
}

function getErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('status' in error && typeof (error as { status?: unknown }).status === 'number') {
    return (error as { status: number }).status;
  }
  if ('code' in error && typeof (error as { code?: unknown }).code === 'number') {
    return (error as { code: number }).code;
  }
  return undefined;
}

function getSafeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Adaptador de proveedor IA para análisis multimodal estructurado.
 * Centraliza la integración con Gemini y el respaldo entre modelos configurables.
 */
export async function extractStructuredJsonFromImage(
  params: ExtractJsonFromImageParams,
): Promise<
  | { ok: true; rawText: string }
  | { ok: false; error: AiProviderErrorInfo }
> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const configuredModels = getConfiguredGeminiModels(
    process.env.GEMINI_MODELS,
    process.env.GEMINI_MODEL,
  );

  let lastError: unknown = null;

  for (let i = 0; i < configuredModels.length; i += 1) {
    const model = configuredModels[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: params.prompt },
              {
                inlineData: {
                  mimeType: params.mimeType,
                  data: params.base64Data,
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
          temperature: 0.1,
        },
      });

      return { ok: true, rawText: response.text ?? '' };
    } catch (error) {
      lastError = error;
      const status = getErrorStatus(error);
      console.error('[ai-provider] error:', getSafeErrorMessage(error));
      if (status === 401 || status === 403) {
        break;
      }
      const hasNextModel = i < configuredModels.length - 1;
      if (hasNextModel && (status === 429 || status === 503)) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      } else if (status === 429) {
        break;
      }
    }
  }

  return {
    ok: false,
    error: {
      status: getErrorStatus(lastError),
      message: getSafeErrorMessage(lastError),
    },
  };
}
