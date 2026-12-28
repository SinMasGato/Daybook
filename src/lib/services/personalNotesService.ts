import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, PersonalNoteCategory, PersonalNoteTag } from '@/types/database';
import { isMissingSchemaError } from '@/lib/services/organizationService';

export type PersonalNoteRow = Database['public']['Tables']['personal_notes']['Row'];

export const PERSONAL_NOTE_CATEGORY_LABELS: Record<PersonalNoteCategory, string> = {
  appointment: 'Cita médica',
  symptom: 'Síntoma / estado',
  reminder: 'Recordatorio',
  note: 'Nota del día',
};

export const PERSONAL_NOTE_TAG_LABELS: Record<PersonalNoteTag, string> = {
  general: 'General',
  incident: 'Incidencia',
  verbal_agreement: 'Acuerdo verbal',
  health: 'Salud',
  schedule_change: 'Cambio',
};

export interface PersonalNotesLoadResult {
  notes: PersonalNoteRow[];
  totalCount: number;
  schemaPending: boolean;
  tagSchemaPending?: boolean;
  error: string | null;
}

export interface PersonalNotesFilterOptions {
  category?: 'all' | PersonalNoteCategory;
  tag?: 'all' | PersonalNoteTag;
  upcomingOnly?: boolean;
  todayDateStr: string;
  searchQuery?: string;
}

/**
 * Filtra los apuntes privados en cliente por categoría, fecha futura/actual y texto libre.
 */
export function filterPersonalNotes<
  T extends Omit<PersonalNoteRow, 'note_tag'> & { note_tag?: PersonalNoteTag | null },
>(notes: T[], options: PersonalNotesFilterOptions): T[] {
  const normalizedQuery = (options.searchQuery ?? '').trim().toLowerCase();

  return notes.filter((item) => {
    if (options.category && options.category !== 'all' && item.category !== options.category) {
      return false;
    }
    if (options.tag && options.tag !== 'all' && (item.note_tag ?? 'general') !== options.tag) {
      return false;
    }
    if (options.upcomingOnly && item.note_date < options.todayDateStr) {
      return false;
    }
    if (normalizedQuery) {
      const inTitle = item.title.toLowerCase().includes(normalizedQuery);
      const inContent = (item.content ?? '').toLowerCase().includes(normalizedQuery);
      if (!inTitle && !inContent) return false;
    }
    return true;
  });
}

/**
 * Carga los apuntes privados más recientes del usuario de forma segura.
 * Si la migración 018 aún no se ha aplicado, devuelve `schemaPending: true` sin romper la vista.
 */
export async function listRecentPersonalNotes(
  supabase: SupabaseClient<Database>,
  userId: string,
  limit = 30,
): Promise<PersonalNotesLoadResult> {
  const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);

  const { data, count, error } = await supabase
    .from('personal_notes')
    .select('id, user_id, note_date, category, note_tag, title, content, created_at, updated_at', {
      count: 'exact',
    })
    .eq('user_id', userId)
    .order('note_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    if (isMissingSchemaError(error)) {
      const {
        data: retryData,
        count: retryCount,
        error: retryError,
      } = await supabase
        .from('personal_notes')
        .select('id, user_id, note_date, category, title, content, created_at, updated_at', {
          count: 'exact',
        })
        .eq('user_id', userId)
        .order('note_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(safeLimit);

      if (retryError) {
        if (isMissingSchemaError(retryError)) {
          return {
            notes: [],
            totalCount: 0,
            schemaPending: true,
            error: null,
          };
        }

        return {
          notes: [],
          totalCount: 0,
          schemaPending: false,
          error: 'No se pudo cargar tu bitácora privada.',
        };
      }

      const mapped: PersonalNoteRow[] = (retryData ?? []).map((row) => ({
        ...(row as Omit<PersonalNoteRow, 'note_tag'>),
        note_tag: 'general' as const,
      }));

      return {
        notes: mapped,
        totalCount: retryCount ?? mapped.length,
        schemaPending: false,
        tagSchemaPending: true,
        error: null,
      };
    }

    return {
      notes: [],
      totalCount: 0,
      schemaPending: false,
      error: 'No se pudo cargar tu bitácora privada.',
    };
  }

  const notes = data ?? [];
  return {
    notes,
    totalCount: count ?? notes.length,
    schemaPending: false,
    error: null,
  };
}
