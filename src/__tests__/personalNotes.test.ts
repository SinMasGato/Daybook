import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  personalNoteCategorySchema,
  personalNoteIdSchema,
  personalNoteSchema,
} from '../lib/validation/personalNotes';
import {
  filterPersonalNotes,
  listRecentPersonalNotes,
  PERSONAL_NOTE_CATEGORY_LABELS,
} from '../lib/services/personalNotesService';
import { buildPersonalNotesPdfRows } from '../lib/export/pdfReport';

describe('personalNotes validation schemas', () => {
  it('acepta apuntes válidos y normaliza espacios y contenido vacío a null', () => {
    const parsed = personalNoteSchema.safeParse({
      note_date: '2026-12-27',
      category: 'appointment',
      title: '  Revisión médica  ',
      content: '   ',
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        note_date: '2026-12-27',
        category: 'appointment',
        title: 'Revisión médica',
        content: null,
      });
    }

    const withContent = personalNoteSchema.safeParse({
      note_date: '2024-02-29',
      category: 'symptom',
      title: 'Dolor lumbar',
      content: '  Tras turno de tarde  ',
    });
    expect(withContent.success).toBe(true);
    if (withContent.success) {
      expect(withContent.data.content).toBe('Tras turno de tarde');
    }
  });

  it('rechaza campos extra por .strict(), fechas imposibles y longitudes fuera de rango', () => {
    expect(
      personalNoteSchema.safeParse({
        note_date: '2026-12-27',
        category: 'note',
        title: 'Nota válida',
        user_id: '00000000-0000-0000-0000-000000000001',
      }).success,
    ).toBe(false);

    for (const badDate of ['2026-02-30', '2025-02-29', '2026-13-01', '27-12-2026']) {
      expect(
        personalNoteSchema.safeParse({
          note_date: badDate,
          category: 'reminder',
          title: 'Recordatorio',
        }).success,
      ).toBe(false);
    }

    expect(
      personalNoteSchema.safeParse({
        note_date: '2026-12-27',
        category: 'note',
        title: '   ',
      }).success,
    ).toBe(false);

    expect(
      personalNoteSchema.safeParse({
        note_date: '2026-12-27',
        category: 'note',
        title: 'a'.repeat(121),
      }).success,
    ).toBe(false);

    expect(
      personalNoteSchema.safeParse({
        note_date: '2026-12-27',
        category: 'note',
        title: 'Título',
        content: 'x'.repeat(1001),
      }).success,
    ).toBe(false);

    expect(personalNoteCategorySchema.safeParse('other').success).toBe(false);
    expect(personalNoteIdSchema.safeParse('550e8400-e29b-41d4-a716-446655440000').success).toBe(
      true,
    );
    expect(personalNoteIdSchema.safeParse('not-a-uuid').success).toBe(false);
  });
});

function createMockPersonalNotesClient(response: {
  data: unknown;
  count: number | null;
  error: { code?: string; message?: string } | null;
}) {
  const limit = vi.fn().mockResolvedValue(response);
  const orderCreated = vi.fn().mockReturnValue({ limit });
  const orderDate = vi.fn().mockReturnValue({ order: orderCreated });
  const eq = vi.fn().mockReturnValue({ order: orderDate });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });

  return {
    client: { from } as unknown as SupabaseClient<Database>,
    spies: { from, select, eq, orderDate, orderCreated, limit },
  };
}

describe('listRecentPersonalNotes', () => {
  it('devuelve las notas del usuario y totalCount cuando la consulta tiene éxito', async () => {
    const sampleNotes = [
      {
        id: 'note-1',
        user_id: 'user-1',
        note_date: '2026-12-27',
        category: 'appointment' as const,
        title: 'Consulta médico',
        content: 'Llevar analítica',
        created_at: '2026-12-27T09:00:00Z',
        updated_at: '2026-12-27T09:00:00Z',
      },
    ];

    const { client, spies } = createMockPersonalNotesClient({
      data: sampleNotes,
      count: 4,
      error: null,
    });

    const result = await listRecentPersonalNotes(client, 'user-1', 1);

    expect(result).toEqual({
      notes: sampleNotes,
      totalCount: 4,
      schemaPending: false,
      error: null,
    });
    expect(spies.from).toHaveBeenCalledWith('personal_notes');
    expect(spies.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(spies.limit).toHaveBeenCalledWith(1);
  });

  it('detecta esquema pendiente (migración 018 no aplicada) sin devolver error', async () => {
    const { client } = createMockPersonalNotesClient({
      data: null,
      count: null,
      error: { code: 'PGRST205', message: 'Could not find the table public.personal_notes' },
    });

    const result = await listRecentPersonalNotes(client, 'user-1');

    expect(result).toEqual({
      notes: [],
      totalCount: 0,
      schemaPending: true,
      error: null,
    });
  });

  it('devuelve mensaje genérico sin filtrar detalles internos ante otros errores', async () => {
    const { client } = createMockPersonalNotesClient({
      data: null,
      count: null,
      error: { code: '42501', message: 'new row violates row-level security policy xyz' },
    });

    const result = await listRecentPersonalNotes(client, 'user-1');

    expect(result).toEqual({
      notes: [],
      totalCount: 0,
      schemaPending: false,
      error: 'No se pudo cargar tu bitácora privada.',
    });
  });
});

describe('buildPersonalNotesPdfRows', () => {
  it('ordena por fecha descendente, traduce categorías y sanitiza texto para PDF', () => {
    const input = [
      {
        note_date: '2026-12-20',
        category: 'note' as const,
        title: '  Nota\t\nbreve ',
        content: null,
      },
      {
        note_date: '2026-12-27',
        category: 'appointment' as const,
        title: 'Traumatología\u0007',
        content: '  Traer   radiografía\nprevia ',
      },
      {
        note_date: '2026-12-24',
        category: 'symptom' as const,
        title: 'Migraña',
        content: '   ',
      },
    ];

    const rows = buildPersonalNotesPdfRows(input);

    expect(rows).toEqual([
      [
        '2026-12-27',
        PERSONAL_NOTE_CATEGORY_LABELS.appointment,
        'Traumatología',
        'Traer radiografía previa',
      ],
      ['2026-12-24', PERSONAL_NOTE_CATEGORY_LABELS.symptom, 'Migraña', '-'],
      ['2026-12-20', PERSONAL_NOTE_CATEGORY_LABELS.note, 'Nota breve', '-'],
    ]);
    // No muta el array de entrada
    expect(input[0].note_date).toBe('2026-12-20');
  });
});

describe('filterPersonalNotes', () => {
  const sampleNotes = [
    {
      id: 'n1',
      user_id: 'u1',
      note_date: '2026-12-29',
      category: 'appointment' as const,
      title: 'Traumatología',
      content: 'Llevar resonancia',
      created_at: '2026-12-28T09:00:00Z',
      updated_at: '2026-12-28T09:00:00Z',
    },
    {
      id: 'n2',
      user_id: 'u1',
      note_date: '2026-12-28',
      category: 'symptom' as const,
      title: 'Cefalea leve',
      content: 'Después del turno',
      created_at: '2026-12-28T08:00:00Z',
      updated_at: '2026-12-28T08:00:00Z',
    },
    {
      id: 'n3',
      user_id: 'u1',
      note_date: '2026-12-20',
      category: 'reminder' as const,
      title: 'Renovar receta',
      content: null,
      created_at: '2026-12-20T08:00:00Z',
      updated_at: '2026-12-20T08:00:00Z',
    },
  ];

  it('filtra por categoría', () => {
    expect(
      filterPersonalNotes(sampleNotes, {
        category: 'appointment',
        todayDateStr: '2026-12-28',
      }).map((n) => n.id),
    ).toEqual(['n1']);
  });

  it('filtra por próximas (>= todayDateStr)', () => {
    expect(
      filterPersonalNotes(sampleNotes, {
        upcomingOnly: true,
        todayDateStr: '2026-12-28',
      }).map((n) => n.id),
    ).toEqual(['n1', 'n2']);
  });

  it('busca sin distinguir mayúsculas en título y contenido', () => {
    expect(
      filterPersonalNotes(sampleNotes, {
        searchQuery: 'RESONANCIA',
        todayDateStr: '2026-12-28',
      }).map((n) => n.id),
    ).toEqual(['n1']);

    expect(
      filterPersonalNotes(sampleNotes, {
        searchQuery: 'cefalea',
        todayDateStr: '2026-12-28',
      }).map((n) => n.id),
    ).toEqual(['n2']);
  });
});
