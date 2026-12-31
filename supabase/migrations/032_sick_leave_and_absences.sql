-- Migración 032: Bajas laborales/médicas y ausencias justificadas sobre leave_and_holiday_entries
-- Mantiene 100% la privacidad del propietario (RLS existente (SELECT auth.uid()) = user_id + require_mfa_aal2).

ALTER TABLE public.leave_and_holiday_entries
  DROP CONSTRAINT IF EXISTS leave_and_holiday_entries_entry_type_check;

ALTER TABLE public.leave_and_holiday_entries
  ADD CONSTRAINT leave_and_holiday_entries_entry_type_check
  CHECK (entry_type IN (
    'vacation',
    'worked_holiday',
    'compensated_holiday',
    'sick_leave',
    'justified_absence'
  ));

ALTER TABLE public.leave_and_holiday_entries
  ADD COLUMN IF NOT EXISTS absence_hours numeric(5,2) NULL
    CHECK (absence_hours IS NULL OR (absence_hours > 0 AND absence_hours <= 24)),
  ADD COLUMN IF NOT EXISTS range_group_id uuid NULL;

CREATE INDEX IF NOT EXISTS idx_leave_holiday_entries_range_group
  ON public.leave_and_holiday_entries (user_id, range_group_id)
  WHERE range_group_id IS NOT NULL;
