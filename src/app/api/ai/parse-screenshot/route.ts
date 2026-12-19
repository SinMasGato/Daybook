import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { createClient } from '@/lib/supabase/server';
import {
  medicationParseResponseSchema,
  parseModeSchema,
  referenceDateSchema,
  scheduleParseResponseSchema,
} from '@/lib/ai/schemas';

export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function matchesMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;

  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }

  if (mimeType === 'image/webp') {
    const riff = buffer.subarray(0, 4).toString('ascii');
    const webp = buffer.subarray(8, 12).toString('ascii');
    return riff === 'RIFF' && webp === 'WEBP';
  }

  return false;
}

function buildPrompt(mode: 'schedule' | 'medication', referenceDate: string): string {
  if (mode === 'schedule') {
    return [
      'Analiza esta captura de pantalla de un horario o cuadrante (trabajo, turnos o clases de boxeo).',
      `Usa la fecha de referencia ${referenceDate} para resolver días relativos (hoy, mañana, lunes, etc.).`,
      'Devuelve EXCLUSIVAMENTE un objeto JSON válido con la estructura:',
      '{ "items": [{ "title": string, "suggestedCategory": "work" | "boxing", "date": "YYYY-MM-DD", "startTime": "HH:MM", "endTime": "HH:MM", "confidence": "high" | "medium" | "low" }], "warnings": string[] }',
      'Reglas: usa formato 24h (HH:MM), títulos breves en español, y añade advertencias si alguna hora o fecha no es legible.',
    ].join('\n');
  }

  return [
    'Analiza esta captura de pantalla de una receta, pauta médica o recordatorio de medicación.',
    `Fecha de referencia: ${referenceDate}.`,
    'Devuelve EXCLUSIVAMENTE un objeto JSON válido con la estructura:',
    '{ "items": [{ "name": string, "dosage": string | null, "scheduleTimes": ["HH:MM"], "notes": string | null, "confidence": "high" | "medium" | "low" }], "warnings": string[] }',
    'Reglas: usa formato 24h (HH:MM), incluye al menos una hora por medicamento en scheduleTimes (por ejemplo "08:00", "20:00"), y añade advertencias si algo no se lee con claridad.',
  ].join('\n');
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Formulario inválido.' }, { status: 400 });
  }

  const parsedMode = parseModeSchema.safeParse(formData.get('mode'));
  const parsedDate = referenceDateSchema.safeParse(formData.get('referenceDate'));
  const fileEntry = formData.get('file');

  if (!parsedMode.success || !parsedDate.success) {
    return NextResponse.json(
      { error: 'Modo o fecha de referencia inválidos.' },
      { status: 400 },
    );
  }

  if (!(fileEntry instanceof File)) {
    return NextResponse.json({ error: 'Falta el archivo de imagen.' }, { status: 400 });
  }

  if (fileEntry.size === 0 || fileEntry.size > MAX_FILE_SIZE_BYTES) {
    return NextResponse.json(
      { error: 'La imagen debe pesar entre 1 byte y 5 MB.' },
      { status: 400 },
    );
  }

  if (!ALLOWED_MIME_TYPES.has(fileEntry.type)) {
    return NextResponse.json(
      { error: 'Formato no permitido. Usa JPG, PNG o WebP.' },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());
  if (!matchesMagicBytes(buffer, fileEntry.type)) {
    return NextResponse.json(
      { error: 'El contenido del archivo no coincide con una imagen válida.' },
      { status: 400 },
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: 'El servicio de análisis IA no está configurado en el servidor.' },
      { status: 503 },
    );
  }

  let rawText: string;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          role: 'user',
          parts: [
            { text: buildPrompt(parsedMode.data, parsedDate.data) },
            {
              inlineData: {
                mimeType: fileEntry.type,
                data: buffer.toString('base64'),
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
      },
    });

    rawText = response.text ?? '';
  } catch {
    return NextResponse.json(
      { error: 'No se pudo analizar la captura en este momento.' },
      { status: 502 },
    );
  }

  let jsonPayload: unknown;
  try {
    jsonPayload = JSON.parse(extractJsonText(rawText));
  } catch {
    return NextResponse.json(
      { error: 'La respuesta del modelo no contiene un JSON válido.' },
      { status: 422 },
    );
  }

  if (parsedMode.data === 'schedule') {
    const result = scheduleParseResponseSchema.safeParse(jsonPayload);
    if (!result.success) {
      return NextResponse.json(
        { error: 'No se pudieron validar los horarios detectados.' },
        { status: 422 },
      );
    }
    return NextResponse.json(result.data);
  }

  const result = medicationParseResponseSchema.safeParse(jsonPayload);
  if (!result.success) {
    return NextResponse.json(
      { error: 'No se pudieron validar los medicamentos detectados.' },
      { status: 422 },
    );
  }
  return NextResponse.json(result.data);
}
