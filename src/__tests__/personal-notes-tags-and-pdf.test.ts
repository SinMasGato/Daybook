import { describe, expect, it, vi } from 'vitest';
import {
  personalNoteSchema,
  personalNoteTagSchema,
  resolvePersonalNoteTag,
} from '@/lib/validation/personalNotes';
import {
  filterPersonalNotes,
  listRecentPersonalNotes,
  PERSONAL_NOTE_TAG_LABELS,
  type PersonalNoteRow,
} from '@/lib/services/personalNotesService';
import { buildPersonalNotesPdfRows, sanitizePdfText } from '@/lib/export/pdfReport';

function makeNote(overrides: Partial<PersonalNoteRow> = {}): PersonalNoteRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: 'user-1',
    note_date: '2026-12-28',
    category: 'note',
    note_tag: 'general',
    title: 'Nota de prueba',
    content: null,
    created_at: '2026-12-28T08:00:00Z',
    updated_at: '2026-12-28T08:00:00Z',
    ...overrides,
  };
}

describe('personalNoteTagSchema & resolvePersonalNoteTag', () => {
  it('acepta las 5 etiquetas permitidas y rechaza valores inválidos', () => {
    for (const tag of ['general', 'incident', 'verbal_agreement', 'health', 'schedule_change']) {
      expect(personalNoteTagSchema.safeParse(tag).success).toBe(true);
    }
    expect(personalNoteTagSchema.safeParse('other').success).toBe(false);
  });

  it('mantiene note_tag opcional en personalNoteSchema y normaliza a general', () => {
    const withoutTag = personalNoteSchema.safeParse({
      note_date: '2026-12-28',
      category: 'note',
      title: 'Sin etiqueta explícita',
      content: null,
    });
    expect(withoutTag.success).toBe(true);
    if (withoutTag.success) {
      expect(withoutTag.data.note_tag).toBeUndefined();
      expect(resolvePersonalNoteTag(withoutTag.data.note_tag)).toBe('general');
    }

    const withTag = personalNoteSchema.safeParse({
      note_date: '2026-12-28',
      category: 'reminder',
      note_tag: 'verbal_agreement',
      title: 'Acuerdo de libranza',
      content: 'Confirmado en turno de tarde',
    });
    expect(withTag.success).toBe(true);
    if (withTag.success) {
      expect(withTag.data.note_tag).toBe('verbal_agreement');
      expect(resolvePersonalNoteTag(withTag.data.note_tag)).toBe('verbal_agreement');
    }
  });
});

describe('filterPersonalNotes por etiqueta', () => {
  const notes: PersonalNoteRow[] = [
    makeNote({ id: '1', note_tag: 'general', title: 'General' }),
    makeNote({ id: '2', note_tag: 'incident', title: 'Incidencia en línea 2' }),
    makeNote({ id: '3', note_tag: 'verbal_agreement', title: 'Cambio pactado' }),
  ];

  it('filtra por etiqueta específica y devuelve todas con all', () => {
    expect(
      filterPersonalNotes(notes, { tag: 'all', todayDateStr: '2026-12-28' }).map((n) => n.id),
    ).toEqual(['1', '2', '3']);

    expect(
      filterPersonalNotes(notes, { tag: 'incident', todayDateStr: '2026-12-28' }).map((n) => n.id),
    ).toEqual(['2']);
  });
});

describe('listRecentPersonalNotes fallback pre-migración 025', () => {
  it('reintenta sin note_tag cuando falta la columna (42703) y marca tagSchemaPending', async () => {
    const legacyRows = [
      {
        id: '1',
        user_id: 'user-1',
        note_date: '2026-12-28',
        category: 'note',
        title: 'Nota legacy',
        content: null,
        created_at: '2026-12-28T08:00:00Z',
        updated_at: '2026-12-28T08:00:00Z',
      },
    ];

    const limitMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        count: null,
        error: { code: '42703', message: 'column personal_notes.note_tag does not exist' },
      })
      .mockResolvedValueOnce({
        data: legacyRows,
        count: 1,
        error: null,
      });

    const supabaseMock = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              order: () => ({
                limit: limitMock,
              }),
            }),
          }),
        }),
      }),
    };

    const result = await listRecentPersonalNotes(
      supabaseMock as unknown as Parameters<typeof listRecentPersonalNotes>[0],
      'user-1',
    );

    expect(result.schemaPending).toBe(false);
    expect(result.tagSchemaPending).toBe(true);
    expect(result.error).toBeNull();
    expect(result.totalCount).toBe(1);
    expect(result.notes[0]?.note_tag).toBe('general');
  });
});

describe('buildPersonalNotesPdfRows con columna de etiqueta', () => {
  it('mantiene 4 columnas por defecto y añade Etiqueta cuando includeTagColumn es true', () => {
    const input = [
      {
        note_date: '2026-12-28',
        category: 'appointment' as const,
        note_tag: 'health' as const,
        title: 'Consulta médica',
        content: 'Traer analítica',
      },
    ];

    expect(buildPersonalNotesPdfRows(input)).toEqual([
      ['2026-12-28', 'Cita médica', 'Consulta médica', 'Traer analítica'],
    ]);

    expect(buildPersonalNotesPdfRows(input, { includeTagColumn: true })).toEqual([
      [
        '2026-12-28',
        'Cita médica',
        PERSONAL_NOTE_TAG_LABELS.health,
        'Consulta médica',
        'Traer analítica',
      ],
    ]);

    expect(sanitizePdfText('Etiqueta:\u0007 Incidencia\n')).toBe('Etiqueta: Incidencia');
  });
});
