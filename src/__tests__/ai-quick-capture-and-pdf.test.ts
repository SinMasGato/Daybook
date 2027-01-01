import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  documentParseResponseSchema,
  quickCaptureRequestSchema,
  quickCaptureResponseSchema,
} from '@/lib/ai/schemas';

const mockGetUser = vi.fn();
const mockRpc = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
    rpc: mockRpc,
  })),
}));

const mockExtractStructuredJsonFromText = vi.fn();
const mockExtractStructuredJsonFromImage = vi.fn();

vi.mock('@/lib/ai/provider', () => ({
  extractStructuredJsonFromText: (...args: unknown[]) =>
    mockExtractStructuredJsonFromText(...args),
  extractStructuredJsonFromImage: (...args: unknown[]) =>
    mockExtractStructuredJsonFromImage(...args),
}));

import { POST as quickCapturePost } from '@/app/api/ai/quick-capture/route';
import { POST as parseScreenshotPost } from '@/app/api/ai/parse-screenshot/route';

describe('Esquemas IA de captura rápida y documentos PDF', () => {
  it('valida quickCaptureRequestSchema y rechaza texto < 3 o > 800 y fechas fuera de rango', () => {
    expect(
      quickCaptureRequestSchema.safeParse({
        text: 'Hoy salí 45 minutos tarde',
        referenceDate: '2026-05-10',
      }).success,
    ).toBe(true);

    expect(
      quickCaptureRequestSchema.safeParse({
        text: 'ok',
        referenceDate: '2026-05-10',
      }).success,
    ).toBe(false);

    expect(
      quickCaptureRequestSchema.safeParse({
        text: 'a'.repeat(801),
        referenceDate: '2026-05-10',
      }).success,
    ).toBe(false);

    expect(
      quickCaptureRequestSchema.safeParse({
        text: 'Texto válido de prueba',
        referenceDate: '1999-01-01',
      }).success,
    ).toBe(false);
  });

  it('valida quickCaptureResponseSchema y rechaza minutos > 960', () => {
    const valid = quickCaptureResponseSchema.safeParse({
      overtimeDrafts: [
        {
          entryDate: '2026-05-10',
          entryType: 'earned',
          minutes: 45,
          notes: 'Cierre',
          confidence: 'high',
        },
      ],
      noteDrafts: [
        {
          title: 'Recordatorio',
          content: 'Llevar uniforme limpio',
          category: 'work',
          confidence: 'medium',
        },
      ],
      swapHints: [
        {
          targetDate: '2026-05-15',
          coworkerName: 'Laura',
          summary: 'Pedir cambio de turno',
          confidence: 'high',
        },
      ],
      warnings: [],
    });
    expect(valid.success).toBe(true);

    const invalidMinutes = quickCaptureResponseSchema.safeParse({
      overtimeDrafts: [
        {
          entryDate: '2026-05-10',
          entryType: 'earned',
          minutes: 961,
          confidence: 'high',
        },
      ],
      noteDrafts: [],
      swapHints: [],
      warnings: [],
    });
    expect(invalidMinutes.success).toBe(false);
  });

  it('valida documentParseResponseSchema y rechaza eventos de más de 960 minutos', () => {
    const valid = documentParseResponseSchema.safeParse({
      calendarEvents: [
        {
          title: 'Cita médica',
          date: '2026-05-12',
          startTime: '10:00',
          endTime: '11:00',
          category: 'personal',
          confidence: 'high',
        },
      ],
      personalNotes: [
        {
          title: 'Justificante',
          content: 'Entregar copia en RRHH',
          confidence: 'high',
        },
      ],
      warnings: [],
    });
    expect(valid.success).toBe(true);

    const invalidDuration = documentParseResponseSchema.safeParse({
      calendarEvents: [
        {
          title: 'Evento imposible',
          date: '2026-05-12',
          startTime: '08:00',
          endTime: '08:00',
          category: 'personal',
          confidence: 'low',
        },
      ],
      personalNotes: [],
      warnings: [],
    });
    expect(invalidDuration.success).toBe(false);
  });
});

describe('POST /api/ai/quick-capture', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = 'test-key';
    mockRpc.mockResolvedValue({ data: true, error: null });
  });

  it('devuelve 401 si no hay sesión', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    const req = new Request('http://localhost/api/ai/quick-capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hoy hice 30 minutos extra', referenceDate: '2026-05-10' }),
    });

    const res = await quickCapturePost(req);
    expect(res.status).toBe(401);
  });

  it('devuelve 400 si el texto es < 3 o > 800 caracteres', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });

    const shortReq = new Request('http://localhost/api/ai/quick-capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hi', referenceDate: '2026-05-10' }),
    });
    expect((await quickCapturePost(shortReq)).status).toBe(400);

    const longReq = new Request('http://localhost/api/ai/quick-capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'x'.repeat(801), referenceDate: '2026-05-10' }),
    });
    expect((await quickCapturePost(longReq)).status).toBe(400);
  });

  it('devuelve 429 cuando se supera el rate limit', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    mockRpc.mockResolvedValue({ data: false, error: null });

    const req = new Request('http://localhost/api/ai/quick-capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hoy hice 30 minutos extra', referenceDate: '2026-05-10' }),
    });

    const res = await quickCapturePost(req);
    expect(res.status).toBe(429);
  });

  it('devuelve 200 con borradores validados', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    mockExtractStructuredJsonFromText.mockResolvedValue({
      ok: true,
      rawText: JSON.stringify({
        overtimeDrafts: [
          {
            entryDate: '2026-05-10',
            entryType: 'earned',
            minutes: 45,
            notes: 'Cierre de caja',
            confidence: 'high',
          },
        ],
        noteDrafts: [],
        swapHints: [],
        warnings: [],
      }),
    });

    const req = new Request('http://localhost/api/ai/quick-capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hoy hice 45 min extra cerrando caja', referenceDate: '2026-05-10' }),
    });

    const res = await quickCapturePost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { overtimeDrafts: Array<{ minutes: number }> } };
    expect(json.data.overtimeDrafts[0]?.minutes).toBe(45);
  });

  it('devuelve 503 sin llamar a Gemini si check_rate_limit falla operativamente', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'database unavailable' },
      });

      const req = new Request('http://localhost/api/ai/quick-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Hoy hice 45 min extra cerrando caja', referenceDate: '2026-05-10' }),
      });

      const res = await quickCapturePost(req);
      expect(res.status).toBe(503);
      expect(mockExtractStructuredJsonFromText).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('POST /api/ai/parse-screenshot con PDF y modo document', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = 'test-key';
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    mockRpc.mockResolvedValue({ data: true, error: null });
  });

  it('acepta un PDF válido (%PDF-) en modo document y devuelve 200', async () => {
    mockExtractStructuredJsonFromImage.mockResolvedValue({
      ok: true,
      rawText: JSON.stringify({
        calendarEvents: [
          {
            title: 'Consulta traumatología',
            date: '2026-05-20',
            startTime: '09:30',
            endTime: '10:00',
            category: 'personal',
            confidence: 'high',
          },
        ],
        personalNotes: [],
        warnings: [],
      }),
    });

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');
    const formData = new FormData();
    formData.append('mode', 'document');
    formData.append('referenceDate', '2026-05-10');
    formData.append('file', new File([pdfBytes], 'justificante.pdf', { type: 'application/pdf' }));

    const req = new Request('http://localhost/api/ai/parse-screenshot', {
      method: 'POST',
      body: formData,
    });

    const res = await parseScreenshotPost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { calendarEvents: Array<{ title: string }> };
    expect(json.calendarEvents[0]?.title).toBe('Consulta traumatología');
  });

  it('rechaza con 400 un archivo application/pdf sin cabecera mágica %PDF-', async () => {
    const fakePdfBytes = Buffer.from('NOT_A_PDF_HEADER', 'ascii');
    const formData = new FormData();
    formData.append('mode', 'document');
    formData.append('referenceDate', '2026-05-10');
    formData.append('file', new File([fakePdfBytes], 'falso.pdf', { type: 'application/pdf' }));

    const req = new Request('http://localhost/api/ai/parse-screenshot', {
      method: 'POST',
      body: formData,
    });

    const res = await parseScreenshotPost(req);
    expect(res.status).toBe(400);
  });

  it('devuelve 503 sin llamar a Gemini si check_rate_limit falla operativamente', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'database unavailable' },
      });

      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');
      const formData = new FormData();
      formData.append('mode', 'document');
      formData.append('referenceDate', '2026-05-10');
      formData.append('file', new File([pdfBytes], 'justificante.pdf', { type: 'application/pdf' }));

      const req = new Request('http://localhost/api/ai/parse-screenshot', {
        method: 'POST',
        body: formData,
      });

      const res = await parseScreenshotPost(req);
      expect(res.status).toBe(503);
      expect(mockExtractStructuredJsonFromImage).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
