'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { UndoToast } from '@/components/ui/UndoToast';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CalendarHeart,
  CalendarPlus,
  FileText,
  Loader2,
  Lock,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  enqueueOfflinePersonalNote,
  isOfflineNetworkError,
} from '@/lib/offlineMutationQueue';
import { exportPersonalNotesPdf } from '@/lib/export/pdfReport';
import type { MedicationAdherenceSummary } from '@/lib/services/medicationAdherenceService';
import {
  filterPersonalNotes,
  PERSONAL_NOTE_CATEGORY_LABELS,
  PERSONAL_NOTE_TAG_LABELS,
  type PersonalNoteRow,
} from '@/lib/services/personalNotesService';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  personalNoteIdSchema,
  personalNoteSchema,
  resolvePersonalNoteTag,
} from '@/lib/validation/personalNotes';
import { formatShortDateEs } from '@/lib/time';
import type { PersonalNoteCategory, PersonalNoteTag } from '@/types/database';

interface PersonalNotesCardProps {
  userId: string;
  todayDateStr: string;
  initialNotes: PersonalNoteRow[];
  schemaPending: boolean;
  tagSchemaPending?: boolean;
  loadError: string | null;
  adherenceSummary?: MedicationAdherenceSummary;
  /** Permite omitir router.refresh() en vistas dedicadas donde el estado local ya refleja los cambios. */
  refreshOnMutate?: boolean;
}

const CATEGORY_ORDER: PersonalNoteCategory[] = ['appointment', 'symptom', 'reminder', 'note'];
const TAG_ORDER: PersonalNoteTag[] = [
  'general',
  'incident',
  'verbal_agreement',
  'health',
  'schedule_change',
];

const CATEGORY_BADGE_CLASS: Record<PersonalNoteCategory, string> = {
  appointment: 'bg-blue-50 text-blue-800 ring-1 ring-blue-200/80',
  symptom: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/80',
  reminder: 'bg-violet-50 text-violet-800 ring-1 ring-violet-200/80',
  note: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/80',
};

const TAG_BADGE_CLASS: Record<PersonalNoteTag, string> = {
  general: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200/80',
  incident: 'bg-rose-50 text-rose-800 ring-1 ring-rose-200/80',
  verbal_agreement: 'bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200/80',
  health: 'bg-teal-50 text-teal-800 ring-1 ring-teal-200/80',
  schedule_change: 'bg-orange-50 text-orange-800 ring-1 ring-orange-200/80',
};

export function PersonalNotesCard({
  userId,
  todayDateStr,
  initialNotes,
  schemaPending,
  tagSchemaPending = false,
  loadError,
  adherenceSummary,
  refreshOnMutate = true,
}: PersonalNotesCardProps) {
  const router = useRouter();

  const [notes, setNotes] = useState<PersonalNoteRow[]>(initialNotes);
  const [prevInitialNotes, setPrevInitialNotes] = useState<PersonalNoteRow[]>(initialNotes);
  if (initialNotes !== prevInitialNotes) {
    setPrevInitialNotes(initialNotes);
    setNotes(initialNotes);
  }

  const [categoryFilter, setCategoryFilter] = useState<'all' | PersonalNoteCategory>('all');
  const [tagFilter, setTagFilter] = useState<'all' | PersonalNoteTag>('all');
  const [upcomingOnly, setUpcomingOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<PersonalNoteRow | null>(null);
  const [noteDate, setNoteDate] = useState(todayDateStr);
  const [category, setCategory] = useState<PersonalNoteCategory>('note');
  const [noteTag, setNoteTag] = useState<PersonalNoteTag>('general');
  const [tagSchemaWarning, setTagSchemaWarning] = useState(tagSchemaPending);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [undoDeletedNote, setUndoDeletedNote] = useState<PersonalNoteRow | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndoNote = () => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoDeletedNote(null);
  };

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);
  const [exportingPdf, setExportingPdf] = useState(false);

  const filteredNotes = useMemo(
    () =>
      filterPersonalNotes(notes, {
        category: categoryFilter,
        tag: tagFilter,
        upcomingOnly,
        todayDateStr,
        searchQuery,
      }),
    [notes, categoryFilter, tagFilter, upcomingOnly, todayDateStr, searchQuery],
  );

  function openNewForm() {
    setEditingNote(null);
    setNoteDate(todayDateStr);
    setCategory(categoryFilter === 'all' ? 'note' : categoryFilter);
    setNoteTag(tagFilter === 'all' ? 'general' : tagFilter);
    setTitle('');
    setContent('');
    setFormError(null);
    setActionError(null);
    setFormOpen(true);
  }

  function openEditForm(note: PersonalNoteRow) {
    setEditingNote(note);
    setNoteDate(note.note_date);
    setCategory(note.category);
    setNoteTag(note.note_tag ?? 'general');
    setTitle(note.title);
    setContent(note.content ?? '');
    setFormError(null);
    setActionError(null);
    setFormOpen(true);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    setActionError(null);

    const parsed = personalNoteSchema.safeParse({
      note_date: noteDate,
      category,
      note_tag: noteTag,
      title,
      content: content.trim() ? content : null,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del apunte.');
      return;
    }

    if (editingNote) {
      const parsedId = personalNoteIdSchema.safeParse(editingNote.id);
      if (!parsedId.success) {
        setFormError('No se pudo validar el apunte seleccionado.');
        return;
      }
    }

    setSaving(true);

    const queueOfflineNoteDraft = async () => {
      const resolvedTag = resolvePersonalNoteTag(parsed.data.note_tag);
      const queued = await enqueueOfflinePersonalNote({
        userId,
        note_date: parsed.data.note_date,
        category: parsed.data.category,
        note_tag: resolvedTag,
        title: parsed.data.title,
        content: parsed.data.content,
      });
      if (!queued.ok) {
        return { ok: false as const, error: queued.error };
      }
      const optimistic: PersonalNoteRow = {
        id: `offline-pending:${queued.item.id}`,
        user_id: userId,
        note_date: parsed.data.note_date,
        category: parsed.data.category,
        note_tag: resolvedTag,
        title: parsed.data.title,
        content: parsed.data.content ?? null,
        created_at: queued.item.queuedAt,
        updated_at: queued.item.queuedAt,
      };
      setNotes((prev) =>
        [optimistic, ...prev].sort((a, b) => b.note_date.localeCompare(a.note_date)),
      );
      setFormOpen(false);
      setEditingNote(null);
      return { ok: true as const };
    };

    try {
      const supabase = createClient();

      if (editingNote) {
        const parsedId = personalNoteIdSchema.parse(editingNote.id);
        const resolvedTag = resolvePersonalNoteTag(parsed.data.note_tag);
        const updatePayload = {
          note_date: parsed.data.note_date,
          category: parsed.data.category,
          note_tag: resolvedTag,
          title: parsed.data.title,
          content: parsed.data.content,
        };

        let { data: updated, error } = await supabase
          .from('personal_notes')
          .update(updatePayload)
          .eq('id', parsedId)
          .eq('user_id', userId)
          .select('id, user_id, note_date, category, note_tag, title, content, created_at, updated_at')
          .single();

        if (error && isMissingSchemaError(error)) {
          const fallbackPayload = {
            note_date: parsed.data.note_date,
            category: parsed.data.category,
            title: parsed.data.title,
            content: parsed.data.content,
          };
          const retry = await supabase
            .from('personal_notes')
            .update(fallbackPayload)
            .eq('id', parsedId)
            .eq('user_id', userId)
            .select('id, user_id, note_date, category, title, content, created_at, updated_at')
            .single();

          error = retry.error;
          updated = retry.data
            ? {
                ...(retry.data as Omit<PersonalNoteRow, 'note_tag'>),
                note_tag: 'general' as const,
              }
            : null;
          if (!error && updated) {
            setTagSchemaWarning(true);
          }
        }

        if (error || !updated) {
          setFormError('No se pudo guardar el apunte. Inténtalo de nuevo.');
          return;
        }

        setNotes((prev) =>
          prev
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => b.note_date.localeCompare(a.note_date)),
        );
      } else {
        const resolvedTag = resolvePersonalNoteTag(parsed.data.note_tag);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const queued = await queueOfflineNoteDraft();
          if (queued.ok) {
            return;
          }
          setFormError(queued.error);
          return;
        }

        const insertPayload = {
          user_id: userId,
          note_date: parsed.data.note_date,
          category: parsed.data.category,
          note_tag: resolvedTag,
          title: parsed.data.title,
          content: parsed.data.content,
        };

        let { data: inserted, error } = await supabase
          .from('personal_notes')
          .insert(insertPayload)
          .select('id, user_id, note_date, category, note_tag, title, content, created_at, updated_at')
          .single();

        if (error && isMissingSchemaError(error)) {
          const fallbackPayload = {
            user_id: userId,
            note_date: parsed.data.note_date,
            category: parsed.data.category,
            title: parsed.data.title,
            content: parsed.data.content,
          };
          const retry = await supabase
            .from('personal_notes')
            .insert(fallbackPayload)
            .select('id, user_id, note_date, category, title, content, created_at, updated_at')
            .single();

          error = retry.error;
          inserted = retry.data
            ? {
                ...(retry.data as Omit<PersonalNoteRow, 'note_tag'>),
                note_tag: 'general' as const,
              }
            : null;
          if (!error && inserted) {
            setTagSchemaWarning(true);
          }
        }

        if (error || !inserted) {
          if (error && isOfflineNetworkError(error)) {
            const queued = await queueOfflineNoteDraft();
            if (queued.ok) {
              return;
            }
          }
          setFormError('No se pudo guardar el apunte. Inténtalo de nuevo.');
          return;
        }

        setNotes((prev) =>
          [inserted, ...prev].sort((a, b) => b.note_date.localeCompare(a.note_date)),
        );
      }

      setFormOpen(false);
      setEditingNote(null);
      if (refreshOnMutate) router.refresh();
    } catch (caught) {
      if (!editingNote && isOfflineNetworkError(caught)) {
        const queued = await queueOfflineNoteDraft();
        if (queued.ok) {
          return;
        }
        setFormError(queued.error);
        return;
      }
      setFormError('Error de conexión al guardar el apunte.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(note: PersonalNoteRow) {
    setActionError(null);
    const parsedId = personalNoteIdSchema.safeParse(note.id);
    if (!parsedId.success) {
      setActionError('No se pudo validar el apunte seleccionado.');
      return;
    }

    setDeletingId(note.id);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('personal_notes')
        .delete()
        .eq('id', parsedId.data)
        .eq('user_id', userId);

      if (error) {
        setActionError('No se pudo eliminar el apunte. Inténtalo de nuevo.');
        return;
      }

      setNotes((prev) => prev.filter((item) => item.id !== parsedId.data));
      if (editingNote?.id === parsedId.data) {
        setFormOpen(false);
        setEditingNote(null);
      }
      clearUndoNote();
      setUndoDeletedNote(note);
      undoTimerRef.current = setTimeout(() => {
        setUndoDeletedNote(null);
        undoTimerRef.current = null;
      }, 5000);
      if (refreshOnMutate) router.refresh();
    } catch {
      setActionError('Error de conexión al eliminar el apunte.');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleUndoDeleteNote() {
    if (!undoDeletedNote || undoBusy) return;
    setUndoBusy(true);
    setActionError(null);
    try {
      const supabase = createClient();
      const basePayload = {
        user_id: userId,
        note_date: undoDeletedNote.note_date,
        category: undoDeletedNote.category,
        title: undoDeletedNote.title,
        content: undoDeletedNote.content,
      };
      const withTag = await supabase
        .from('personal_notes')
        .insert({ ...basePayload, note_tag: undoDeletedNote.note_tag ?? null })
        .select('*')
        .single();

      let restored = withTag.data as PersonalNoteRow | null;
      if (withTag.error && isMissingSchemaError(withTag.error)) {
        const fallback = await supabase
          .from('personal_notes')
          .insert(basePayload)
          .select('*')
          .single();
        if (fallback.error) {
          setActionError('No se pudo restaurar el apunte.');
          return;
        }
        restored = fallback.data as PersonalNoteRow | null;
      } else if (withTag.error) {
        setActionError('No se pudo restaurar el apunte.');
        return;
      }

      if (restored) {
        setNotes((prev) => [restored, ...prev]);
      }
      clearUndoNote();
      if (refreshOnMutate) router.refresh();
    } catch {
      setActionError('Error de conexión al restaurar el apunte.');
    } finally {
      setUndoBusy(false);
    }
  }

  async function handleExportMedicalPdf() {
    if (filteredNotes.length === 0 && (adherenceSummary?.items.length ?? 0) === 0) return;
    setActionError(null);
    setExportingPdf(true);
    try {
      const filterParts: string[] = [];
      if (categoryFilter !== 'all') {
        filterParts.push(PERSONAL_NOTE_CATEGORY_LABELS[categoryFilter]);
      }
      if (tagFilter !== 'all') {
        filterParts.push(`Etiqueta: ${PERSONAL_NOTE_TAG_LABELS[tagFilter]}`);
      }
      if (upcomingOnly) {
        filterParts.push('Solo próximas');
      }
      if (searchQuery.trim()) {
        filterParts.push(`Búsqueda: "${searchQuery.trim()}"`);
      }

      await exportPersonalNotesPdf({
        notes: filteredNotes.map((item) => ({
          note_date: item.note_date,
          category: item.category,
          note_tag: item.note_tag ?? 'general',
          title: item.title,
          content: item.content,
        })),
        fileName: `bitacora-privada-${todayDateStr}.pdf`,
        adherenceSummary,
        filterSummaryLabel: filterParts.length > 0 ? filterParts.join(' · ') : undefined,
      });
    } catch {
      setActionError('No se pudo generar el PDF en este momento.');
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <section
      id="personal-notes"
      className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200/80">
            <Lock className="h-3 w-3" />
            Bitácora privada · Solo tú puedes verla
          </div>
          <h2 className="text-lg font-bold tracking-tight text-ink">
            Bitácora de salud, citas y notas del día
          </h2>
          <p className="text-xs text-ink-subtle">
            Apunta citas médicas, síntomas, recordatorios personales o notas del día.
          </p>
        </div>

        {!schemaPending && !loadError ? (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <button
              type="button"
              onClick={openNewForm}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E3A8A]"
            >
              <Plus className="h-3.5 w-3.5" />
              Nuevo apunte
            </button>
            <button
              type="button"
              disabled={exportingPdf || (filteredNotes.length === 0 && (adherenceSummary?.items.length ?? 0) === 0)}
              onClick={handleExportMedicalPdf}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink shadow-xs transition hover:bg-surface-muted disabled:opacity-50"
            >
              {exportingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" />
              ) : (
                <FileText className="h-3.5 w-3.5 text-brand-primary" />
              )}
              Exportar PDF médico
            </button>
          </div>
        ) : null}
      </div>

      {schemaPending ? (
        <div
          role="status"
          className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div className="space-y-1">
            <p className="font-semibold">Bitácora pendiente de activar en la base de datos</p>
            <p className="text-amber-800">
              Aplica la migración 018 para habilitar tus notas privadas de salud y citas médicas.
            </p>
          </div>
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <p className="font-medium">{loadError}</p>
        </div>
      ) : (
        <>
          {/* Filtros por categoría y búsqueda */}
          <div className="mt-4 space-y-2.5">
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-semibold transition ${
                  categoryFilter === 'all'
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-border-subtle bg-surface-muted text-ink-muted hover:bg-slate-100'
                }`}
              >
                Todas ({notes.length})
              </button>
              {CATEGORY_ORDER.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-semibold transition ${
                    categoryFilter === cat
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-border-subtle bg-surface-muted text-ink-muted hover:bg-slate-100'
                  }`}
                >
                  {PERSONAL_NOTE_CATEGORY_LABELS[cat]}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setUpcomingOnly((prev) => !prev)}
                className={`min-h-9 shrink-0 rounded-full border px-3 text-xs font-semibold transition ${
                  upcomingOnly
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-border-subtle bg-surface-muted text-ink-muted hover:bg-slate-100'
                }`}
              >
                Próximas
              </button>
            </div>

            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setTagFilter('all')}
                className={`min-h-8 shrink-0 rounded-full border px-2.5 text-[11px] font-semibold transition ${
                  tagFilter === 'all'
                    ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                    : 'border-border-subtle bg-surface-card text-ink-muted hover:bg-surface-muted'
                }`}
              >
                Todas las etiquetas
              </button>
              {TAG_ORDER.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(tag)}
                  className={`min-h-8 shrink-0 rounded-full border px-2.5 text-[11px] font-semibold transition ${
                    tagFilter === tag
                      ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                      : 'border-border-subtle bg-surface-card text-ink-muted hover:bg-surface-muted'
                  }`}
                >
                  {PERSONAL_NOTE_TAG_LABELS[tag]}
                </button>
              ))}
            </div>

            {tagSchemaWarning ? (
              <p className="text-[11px] text-amber-700">
                Las etiquetas rápidas requieren aplicar la migración 025; mientras tanto se guardan
                como &ldquo;General&rdquo;.
              </p>
            ) : null}

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar en títulos y detalles..."
                aria-label="Buscar apuntes personales"
                className="min-h-10 w-full rounded-xl border border-border-subtle bg-surface-muted pr-9 pl-9 text-xs text-ink outline-none focus:border-[#0F172A] focus:bg-surface-card"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          {/* Formulario crear / editar */}
          {formOpen ? (
            <form
              onSubmit={handleSubmit}
              className="mt-4 space-y-3 rounded-2xl border border-border-subtle bg-surface-muted p-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-ink">
                  {editingNote ? 'Editar apunte privado' : 'Nuevo apunte privado'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingNote(null);
                  }}
                  aria-label="Cerrar formulario de apunte"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="pn-date"
                    className="mb-1 block text-xs font-semibold text-stone-700"
                  >
                    Fecha
                  </label>
                  <input
                    id="pn-date"
                    type="date"
                    required
                    value={noteDate}
                    onChange={(e) => setNoteDate(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-card px-3 text-base tabular-nums text-ink outline-none focus:border-[#2D6A4F]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="pn-category"
                    className="mb-1 block text-xs font-semibold text-stone-700"
                  >
                    Tipo
                  </label>
                  <select
                    id="pn-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as PersonalNoteCategory)}
                    className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-card px-3 text-base text-ink outline-none focus:border-[#2D6A4F]"
                  >
                    {CATEGORY_ORDER.map((cat) => (
                      <option key={cat} value={cat}>
                        {PERSONAL_NOTE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-stone-700">
                  Etiqueta rápida
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {TAG_ORDER.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setNoteTag(tag)}
                      aria-pressed={noteTag === tag}
                      className={`min-h-9 rounded-full border px-3 text-xs font-semibold transition ${
                        noteTag === tag
                          ? 'border-[#0F172A] bg-[#0F172A] text-white'
                          : 'border-border-subtle bg-surface-card text-stone-700 hover:bg-stone-100'
                      }`}
                    >
                      {PERSONAL_NOTE_TAG_LABELS[tag]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="pn-title"
                  className="mb-1 block text-xs font-semibold text-stone-700"
                >
                  Título
                </label>
                <input
                  id="pn-title"
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ej: Revisión traumatología 10:30"
                  className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-card px-3 text-base text-ink outline-none focus:border-[#2D6A4F]"
                />
              </div>

              <div>
                <label
                  htmlFor="pn-content"
                  className="mb-1 block text-xs font-semibold text-stone-700"
                >
                  Detalle (opcional)
                </label>
                <textarea
                  id="pn-content"
                  rows={3}
                  maxLength={1000}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Indicaciones, síntomas observados o notas para la consulta..."
                  className="w-full rounded-xl border border-border-subtle bg-surface-card p-3 text-base text-ink outline-none focus:border-[#2D6A4F]"
                />
              </div>

              {formError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                >
                  {formError}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingNote(null);
                  }}
                  className="inline-flex min-h-10 items-center rounded-lg border border-border-subtle bg-surface-card px-3.5 text-xs font-semibold text-ink-muted hover:bg-surface-muted"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white transition hover:bg-[#1E3A8A] disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {editingNote ? 'Guardar cambios' : 'Guardar apunte'}
                </button>
              </div>
            </form>
          ) : null}

          {actionError ? (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {actionError}
            </div>
          ) : null}

          {/* Listado */}
          {filteredNotes.length === 0 ? (
            <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-border-subtle bg-surface-muted px-4 py-8 text-center">
              <CalendarHeart className="mb-2 h-7 w-7 text-slate-300" />
              <p className="text-sm font-medium text-ink">
                {notes.length === 0
                  ? 'Aún no tienes apuntes en tu bitácora'
                  : 'No hay apuntes en esta categoría'}
              </p>
              <p className="mt-1 text-xs text-ink-subtle">
                Usa &ldquo;Nuevo apunte&rdquo; para guardar citas médicas, síntomas o notas del
                día.
              </p>
              <button
                type="button"
                onClick={() => {
                  if (notes.length === 0) {
                    openNewForm();
                  } else {
                    setCategoryFilter('all');
                    setTagFilter('all');
                    setUpcomingOnly(false);
                    setSearchQuery('');
                  }
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                {notes.length === 0 ? '+ Nuevo apunte' : 'Limpiar filtros'}
              </button>
            </div>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {filteredNotes.map((note) => (
                <li
                  key={note.id}
                  className="rounded-xl border border-border-subtle bg-surface-muted/60 p-3.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            CATEGORY_BADGE_CLASS[note.category]
                          }`}
                        >
                          <NotebookPen className="h-3 w-3" />
                          {PERSONAL_NOTE_CATEGORY_LABELS[note.category]}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            TAG_BADGE_CLASS[note.note_tag ?? 'general']
                          }`}
                        >
                          {PERSONAL_NOTE_TAG_LABELS[note.note_tag ?? 'general']}
                        </span>
                        <span className="text-xs font-medium tabular-nums text-ink-subtle">
                          {formatShortDateEs(note.note_date)}
                        </span>
                        {note.note_date === todayDateStr ? (
                          <span className="inline-flex items-center rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Hoy
                          </span>
                        ) : null}
                        {note.id.startsWith('offline-pending:') ? (
                          <span className="inline-flex items-center rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Pendiente de sincronizar
                          </span>
                        ) : null}
                      </div>
                      <p className="text-sm font-semibold text-ink break-words">
                        {note.title}
                      </p>
                      {note.content ? (
                        <p className="whitespace-pre-wrap break-words text-xs text-ink-muted">
                          {note.content}
                        </p>
                      ) : null}
                      {note.category === 'appointment' ? (
                        <div className="pt-1">
                          <Link
                            href="/calendar?scope=personal&new=true"
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 transition hover:bg-blue-100"
                          >
                            <CalendarPlus className="h-3 w-3" />
                            Añadir al calendario
                          </Link>
                        </div>
                      ) : null}
                    </div>

                    {!note.id.startsWith('offline-pending:') ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(note)}
                          aria-label={`Editar apunte ${note.title}`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition hover:bg-surface-card hover:text-ink"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === note.id}
                          onClick={() => handleDelete(note)}
                          aria-label={`Borrar apunte ${note.title}`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                        >
                          {deletingId === note.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Trash2 className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {undoDeletedNote ? (
        <UndoToast
          message="Apunte eliminado"
          onUndo={handleUndoDeleteNote}
          onDismiss={clearUndoNote}
          busy={undoBusy}
        />
      ) : null}
    </section>
  );
}
