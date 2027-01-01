import { GoogleGenAI, type Model, type Schema } from '@google/genai';
import { buildGeminiCandidateModels } from '@/lib/ai/models';

export interface ExtractJsonFromImageParams {
  apiKey: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
  mimeType: string;
  base64Data: string;
}

export interface ExtractJsonFromTextParams {
  apiKey: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Schema;
}

interface RunGeminiJsonGenerationParams {
  apiKey: string;
  systemInstruction: string;
  responseSchema: Schema;
  contents: Array<{
    role: 'user';
    parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    >;
  }>;
}

export interface AiProviderErrorInfo {
  status?: number;
  message: string;
}

const EXCLUDED_MODEL_REGEX = /(tts|imagen|image|embedding|aqa|veo|audio|live|transcribe|robotics|computer-use)/i;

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

function extractLiveGeminiCandidates(models: Model[], triedModels: Set<string>): string[] {
  const stableFlashModels: string[] = [];
  const previewFlashModels: string[] = [];
  const otherModels: string[] = [];

  for (const item of models) {
    const rawName = item.name?.trim();
    if (!rawName) continue;
    const modelId = rawName.replace(/^models\//, '');
    if (triedModels.has(modelId)) continue;
    if (!modelId.toLowerCase().includes('gemini')) continue;
    if (EXCLUDED_MODEL_REGEX.test(modelId)) continue;

    if (
      Array.isArray(item.supportedActions) &&
      item.supportedActions.length > 0 &&
      !item.supportedActions.includes('generateContent')
    ) {
      continue;
    }

    const lower = modelId.toLowerCase();
    if (lower.includes('flash')) {
      if (lower.includes('preview') || lower.includes('exp')) {
        previewFlashModels.push(modelId);
      } else {
        stableFlashModels.push(modelId);
      }
    } else {
      otherModels.push(modelId);
    }
  }

  return [...stableFlashModels, ...previewFlashModels, ...otherModels].slice(0, 6);
}

async function discoverLiveGeminiModels(
  ai: GoogleGenAI,
  triedModels: Set<string>,
): Promise<string[]> {
  try {
    const pager = await ai.models.list({ config: { pageSize: 50 } });
    const discovered = extractLiveGeminiCandidates(pager.page ?? [], triedModels);
    console.info('[ai-provider] discovered live models:', { count: discovered.length, discovered });
    return discovered;
  } catch (err) {
    console.error('[ai-provider] list models error:', getSafeErrorMessage(err).slice(0, 200));
    return [];
  }
}

/**
 * Ejecuta la generación JSON estructurada contra Gemini con fallback sin schema,
 * autodescubrimiento de modelos ante 404 y reintento breve ante 503.
 */
async function runGeminiJsonGeneration(
  params: RunGeminiJsonGenerationParams,
): Promise<
  | { ok: true; rawText: string }
  | { ok: false; error: AiProviderErrorInfo }
> {
  const apiKey = params.apiKey.trim();
  const ai = new GoogleGenAI({ apiKey });
  const staticCandidates = buildGeminiCandidateModels(
    process.env.GEMINI_MODELS,
    process.env.GEMINI_MODEL,
  );

  let lastError: unknown = null;
  let lastStatus: number | undefined;
  let abortedByAuthOrQuota = false;
  let sawNotFound = false;
  let first503Model: string | null = null;
  const triedModels = new Set<string>();
  const { contents } = params;

  async function tryCandidateList(candidates: string[]): Promise<string | null> {
    for (let i = 0; i < candidates.length; i += 1) {
      const model = candidates[i];
      if (triedModels.has(model)) continue;
      triedModels.add(model);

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

        return response.text ?? '';
      } catch (error) {
        lastError = error;
        const status = getErrorStatus(error);
        const message = getSafeErrorMessage(error);
        lastStatus = status;
        if (status === 404) sawNotFound = true;
        if (status === 503 && !first503Model) first503Model = model;
        console.error('[ai-provider] error:', {
          model,
          status,
          message: message.slice(0, 200),
        });

        if (isInvalidApiKeyMessage(message)) {
          lastStatus = 401;
          abortedByAuthOrQuota = true;
          break;
        }

        if (status === 401 || status === 403) {
          abortedByAuthOrQuota = true;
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

            return fallbackResponse.text ?? '';
          } catch (fallbackError) {
            lastError = fallbackError;
            const fallbackStatus = getErrorStatus(fallbackError);
            const fallbackMessage = getSafeErrorMessage(fallbackError);
            lastStatus = fallbackStatus;
            if (fallbackStatus === 404) sawNotFound = true;
            if (fallbackStatus === 503 && !first503Model) first503Model = model;
            console.error('[ai-provider] error:', {
              model,
              status: fallbackStatus,
              message: fallbackMessage.slice(0, 200),
            });
            if (isInvalidApiKeyMessage(fallbackMessage)) {
              lastStatus = 401;
              abortedByAuthOrQuota = true;
              break;
            }
            if (fallbackStatus === 401 || fallbackStatus === 403) {
              abortedByAuthOrQuota = true;
              break;
            }
          }
        }

        const hasNextModel = i < candidates.length - 1;
        if (hasNextModel && (lastStatus === 429 || lastStatus === 503)) {
          await new Promise((resolve) => setTimeout(resolve, 400));
        } else if (lastStatus === 429) {
          abortedByAuthOrQuota = true;
          break;
        }
      }
    }

    return null;
  }

  const staticResult = await tryCandidateList(staticCandidates);
  if (staticResult !== null) {
    return { ok: true, rawText: staticResult };
  }

  if (!abortedByAuthOrQuota && sawNotFound) {
    const liveCandidates = await discoverLiveGeminiModels(ai, triedModels);
    if (liveCandidates.length > 0) {
      const liveResult = await tryCandidateList(liveCandidates);
      if (liveResult !== null) {
        return { ok: true, rawText: liveResult };
      }
    }
  }

  if (!abortedByAuthOrQuota && lastStatus === 503 && first503Model) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    triedModels.delete(first503Model);
    const retryResult = await tryCandidateList([first503Model]);
    if (retryResult !== null) {
      return { ok: true, rawText: retryResult };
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

/**
 * Adaptador de proveedor IA para análisis multimodal estructurado (imágenes y PDF en memoria).
 */
export async function extractStructuredJsonFromImage(
  params: ExtractJsonFromImageParams,
): Promise<
  | { ok: true; rawText: string }
  | { ok: false; error: AiProviderErrorInfo }
> {
  return runGeminiJsonGeneration({
    apiKey: params.apiKey,
    systemInstruction: params.systemInstruction,
    responseSchema: params.responseSchema,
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
  });
}

/**
 * Adaptador de proveedor IA para extracción JSON estructurada a partir de texto natural o dictado.
 */
export async function extractStructuredJsonFromText(
  params: ExtractJsonFromTextParams,
): Promise<
  | { ok: true; rawText: string }
  | { ok: false; error: AiProviderErrorInfo }
> {
  return runGeminiJsonGeneration({
    apiKey: params.apiKey,
    systemInstruction: params.systemInstruction,
    responseSchema: params.responseSchema,
    contents: [
      {
        role: 'user',
        parts: [{ text: params.prompt }],
      },
    ],
  });
}
