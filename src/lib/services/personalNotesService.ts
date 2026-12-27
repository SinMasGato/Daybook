import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, PersonalNoteCategory } from '@/types/database';
import { isMissingSchemaError } from '@/lib/services/organizationService';

export type PersonalNoteRow = Database['public']['Tables']['personal_notes']['Row'];

export const PERSONAL_NOTE_CATEGORY_LABELS: Record<PersonalNoteCategory, string> = {
  appointment: 'Cita médica',
  symptom: 'Síntoma / estado',
  reminder: 'Recordatorio',
  note: 'Nota del día',
};

export interface PersonalNotesLoadResult {
  notes: PersonalNoteRow[];
  totalCount: number;
  schemaPending: boolean;
  error: string | null;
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
    .select('id, user_id, note_date, category, title, content, created_at, updated_at', {
      count: 'exact',
    })
    .eq('user_id', userId)
    .order('note_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    if (isMissingSchemaError(error)) {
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

  const notes = data ?? [];
  return {
    notes,
    totalCount: count ?? notes.length,
    schemaPending: false,
    error: null,
  };
}
