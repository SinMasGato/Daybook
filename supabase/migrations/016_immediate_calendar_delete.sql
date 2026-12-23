-- Migración 016: Eliminación inmediata de calendarios (sin papelera) y FK segura en time_clock_entries.
-- Script idempotente y retrocompatible (mantiene calendars.deleted_at para zero-downtime).

-- 1. Permitir DELETE físico en calendarios personales, de empresa (managers) y coworker_group (miembros)
DROP POLICY IF EXISTS "calendars_delete_personal_or_org" ON public.calendars;
CREATE POLICY "calendars_delete_personal_or_org"
  ON public.calendars
  FOR DELETE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
    )
  );

-- 2. Garantizar que time_clock_entries.shift_id apunte a public.events(id) con ON DELETE SET NULL
DO $$
DECLARE
  v_conname text;
  v_confdeltype "char";
  v_target regclass;
BEGIN
  IF to_regclass('public.time_clock_entries') IS NOT NULL THEN
    FOR v_conname, v_confdeltype, v_target IN
      SELECT c.conname, c.confdeltype, c.confrelid
      FROM pg_constraint c
      JOIN pg_attribute a
        ON a.attrelid = c.conrelid
       AND a.attnum = ANY(c.conkey)
      WHERE c.conrelid = 'public.time_clock_entries'::regclass
        AND c.contype = 'f'
        AND a.attname = 'shift_id'
    LOOP
      IF v_target = 'public.calendars'::regclass
         OR (v_target = 'public.events'::regclass AND v_confdeltype <> 'n') THEN
        EXECUTE format('ALTER TABLE public.time_clock_entries DROP CONSTRAINT IF EXISTS %I', v_conname);
      END IF;
    END LOOP;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_attribute a
        ON a.attrelid = c.conrelid
       AND a.attnum = ANY(c.conkey)
      WHERE c.conrelid = 'public.time_clock_entries'::regclass
        AND c.contype = 'f'
        AND a.attname = 'shift_id'
        AND c.confrelid = 'public.events'::regclass
        AND c.confdeltype = 'n'
    ) THEN
      ALTER TABLE public.time_clock_entries
        ADD CONSTRAINT time_clock_entries_shift_id_fkey
        FOREIGN KEY (shift_id) REFERENCES public.events(id) ON DELETE SET NULL;
    END IF;
  END IF;
END
$$;
