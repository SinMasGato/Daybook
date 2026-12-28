-- Migración 023: Plantillas privadas de turno por trabajador (public.shift_templates).
-- Script idempotente con RLS estricto por usuario y endurecimiento MFA (aal2) opcional.

CREATE TABLE IF NOT EXISTS public.shift_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  start_time text NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text NOT NULL CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  color text NOT NULL DEFAULT '#1E3A8A' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_templates_distinct_times CHECK (start_time <> end_time)
);

CREATE INDEX IF NOT EXISTS idx_shift_templates_user_sort
  ON public.shift_templates (user_id, sort_order ASC, created_at ASC);

CREATE OR REPLACE FUNCTION public.touch_shift_templates_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shift_templates_updated_at ON public.shift_templates;
CREATE TRIGGER trg_shift_templates_updated_at
  BEFORE UPDATE ON public.shift_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_shift_templates_updated_at();

ALTER TABLE public.shift_templates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.shift_templates FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shift_templates TO authenticated;

DROP POLICY IF EXISTS "shift_templates_select_own" ON public.shift_templates;
CREATE POLICY "shift_templates_select_own"
  ON public.shift_templates
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "shift_templates_insert_own" ON public.shift_templates;
CREATE POLICY "shift_templates_insert_own"
  ON public.shift_templates
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "shift_templates_update_own" ON public.shift_templates;
CREATE POLICY "shift_templates_update_own"
  ON public.shift_templates
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "shift_templates_delete_own" ON public.shift_templates;
CREATE POLICY "shift_templates_delete_own"
  ON public.shift_templates
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DO $$
BEGIN
  IF to_regprocedure('public.check_mfa_aal()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.shift_templates;
    CREATE POLICY "require_mfa_aal2"
      ON public.shift_templates
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;
END
$$;
