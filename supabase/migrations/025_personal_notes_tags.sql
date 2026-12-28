-- Migración 025: Etiquetas rápidas en bitácora privada (public.personal_notes.note_tag).
-- Script idempotente; RLS y require_mfa_aal2 ya están habilitados en 018_personal_notes.sql.

ALTER TABLE public.personal_notes
  ADD COLUMN IF NOT EXISTS note_tag text NOT NULL DEFAULT 'general'
  CHECK (note_tag IN ('general', 'incident', 'verbal_agreement', 'health', 'schedule_change'));

CREATE INDEX IF NOT EXISTS idx_personal_notes_user_tag_date
  ON public.personal_notes (user_id, note_tag, note_date DESC);
