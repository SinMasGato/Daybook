-- Migración 026: Medicación a demanda (PRN / rescate) y control de stock en public.medications.
-- Idempotente y segura sobre 001_initial_schema.sql, 017_mfa_medications_hardening.sql y 020_medication_days_of_week.sql.

ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS is_prn boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stock_remaining integer NULL,
  ADD COLUMN IF NOT EXISTS low_stock_threshold integer NULL;

DO $$
DECLARE
  r record;
BEGIN
  -- 1. Localizar y eliminar el CHECK previo sobre cardinality(schedule_times) heredado de 001_initial_schema.sql.
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.medications'::regclass
      AND c.contype = 'c'
      AND c.conname <> 'medications_schedule_times_or_prn_check'
      AND pg_get_constraintdef(c.oid) ~* 'cardinality\s*\(\s*schedule_times\s*\)'
  LOOP
    EXECUTE format('ALTER TABLE public.medications DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  -- 2. Añadir constraint combinado: PRN permite schedule_times = '{}', fija exige >= 1 horario.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'medications_schedule_times_or_prn_check'
      AND conrelid = 'public.medications'::regclass
  ) THEN
    ALTER TABLE public.medications
      ADD CONSTRAINT medications_schedule_times_or_prn_check
      CHECK (is_prn = true OR cardinality(schedule_times) > 0);
  END IF;

  -- 3. Rango seguro de stock_remaining: NULL o [0, 10000].
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'medications_stock_remaining_check'
      AND conrelid = 'public.medications'::regclass
  ) THEN
    ALTER TABLE public.medications
      ADD CONSTRAINT medications_stock_remaining_check
      CHECK (stock_remaining IS NULL OR (stock_remaining >= 0 AND stock_remaining <= 10000));
  END IF;

  -- 4. Rango seguro de low_stock_threshold: NULL o [0, 1000].
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'medications_low_stock_threshold_check'
      AND conrelid = 'public.medications'::regclass
  ) THEN
    ALTER TABLE public.medications
      ADD CONSTRAINT medications_low_stock_threshold_check
      CHECK (low_stock_threshold IS NULL OR (low_stock_threshold >= 0 AND low_stock_threshold <= 1000));
  END IF;
END
$$;
