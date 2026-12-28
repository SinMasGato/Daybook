-- Migración 020: Pauta semanal por días de la semana en medicación privada.
-- Convención ISO: 1 = Lunes .. 7 = Domingo. NULL = todos los días (retrocompatible).

ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS days_of_week smallint[] NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'medications_days_of_week_check'
      AND conrelid = 'public.medications'::regclass
  ) THEN
    ALTER TABLE public.medications
      ADD CONSTRAINT medications_days_of_week_check
      CHECK (
        days_of_week IS NULL
        OR (
          days_of_week <@ ARRAY[1,2,3,4,5,6,7]::smallint[]
          AND cardinality(days_of_week) >= 1
        )
      );
  END IF;
END
$$;
