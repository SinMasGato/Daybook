-- Migración 018: Bitácora privada de salud, citas y notas del día (public.personal_notes).
-- Script idempotente con RLS estricto por usuario y endurecimiento MFA (aal2) opcional.

CREATE TABLE IF NOT EXISTS public.personal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  note_date date NOT NULL,
  category text NOT NULL CHECK (category IN ('appointment', 'symptom', 'reminder', 'note')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  content text CHECK (content IS NULL OR char_length(btrim(content)) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_personal_notes_user_date
  ON public.personal_notes (user_id, note_date DESC, created_at DESC);

CREATE OR REPLACE FUNCTION public.touch_personal_notes_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_personal_notes_updated_at ON public.personal_notes;
CREATE TRIGGER trg_personal_notes_updated_at
  BEFORE UPDATE ON public.personal_notes
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_personal_notes_updated_at();

ALTER TABLE public.personal_notes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.personal_notes FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.personal_notes TO authenticated;

DROP POLICY IF EXISTS "personal_notes_select_own" ON public.personal_notes;
CREATE POLICY "personal_notes_select_own"
  ON public.personal_notes
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "personal_notes_insert_own" ON public.personal_notes;
CREATE POLICY "personal_notes_insert_own"
  ON public.personal_notes
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "personal_notes_update_own" ON public.personal_notes;
CREATE POLICY "personal_notes_update_own"
  ON public.personal_notes
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "personal_notes_delete_own" ON public.personal_notes;
CREATE POLICY "personal_notes_delete_own"
  ON public.personal_notes
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DO $$
BEGIN
  IF to_regprocedure('public.check_mfa_aal()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.personal_notes;
    CREATE POLICY "require_mfa_aal2"
      ON public.personal_notes
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;
END
$$;
