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
  const candidate = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof candidate.status === 'number') {
    return candidate.status;
  }
  if (typeof candidate.statusCode === 'number') {
    return candidate.statusCode;
  }
  if (typeof candidate.code === 'number') {
    return candidate.code;
  }
  return undefined;
}

function getSafeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isInvalidApiKeyMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('api_key_invalid') || lower.includes('api key not valid');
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
  const apiKey = params.apiKey.trim();
  const ai = new GoogleGenAI({ apiKey });
  const configuredModels = getConfiguredGeminiModels(
    process.env.GEMINI_MODELS,
    process.env.GEMINI_MODEL,
  );

  let lastError: unknown = null;
  let lastStatus: number | undefined;

  const contents = [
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
  ];

  for (let i = 0; i < configuredModels.length; i += 1) {
    const model = configuredModels[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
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
      const message = getSafeErrorMessage(error);
      lastStatus = status;
      console.error('[ai-provider] error:', {
        model,
        status,
        message: message.slice(0, 200),
      });

      if (isInvalidApiKeyMessage(message)) {
        lastStatus = 401;
        break;
      }

      if (status === 401 || status === 403) {
        break;
      }

      if (status === 400) {
        try {
          const fallbackResponse = await ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction: params.systemInstruction,
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          });

          return { ok: true, rawText: fallbackResponse.text ?? '' };
        } catch (fallbackError) {
          lastError = fallbackError;
          const fallbackStatus = getErrorStatus(fallbackError);
          const fallbackMessage = getSafeErrorMessage(fallbackError);
          lastStatus = fallbackStatus;
          console.error('[ai-provider] error:', {
            model,
            status: fallbackStatus,
            message: fallbackMessage.slice(0, 200),
          });
          if (isInvalidApiKeyMessage(fallbackMessage)) {
            lastStatus = 401;
            break;
          }
          if (fallbackStatus === 401 || fallbackStatus === 403) {
            break;
          }
        }
      }

      const hasNextModel = i < configuredModels.length - 1;
      if (hasNextModel && (lastStatus === 429 || lastStatus === 503)) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      } else if (lastStatus === 429) {
        break;
      }
    }
  }

  return {
    ok: false,
    error: {
      status: lastStatus ?? getErrorStatus(lastError),
      message: getSafeErrorMessage(lastError),
    },
  };
}
