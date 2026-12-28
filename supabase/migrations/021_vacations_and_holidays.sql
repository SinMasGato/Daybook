-- Migración 021: Saldo anual de vacaciones y registro privado de festivos trabajados/compensados.
-- Script idempotente con RLS estricto por usuario y endurecimiento MFA (aal2) opcional.

CREATE TABLE IF NOT EXISTS public.annual_leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  annual_allowance_days numeric(5,1) NOT NULL DEFAULT 22.0
    CHECK (annual_allowance_days >= 0 AND annual_allowance_days <= 365),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_annual_leave_balances_user_year UNIQUE (user_id, year)
);

CREATE TABLE IF NOT EXISTS public.leave_and_holiday_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry_date date NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('vacation', 'worked_holiday', 'compensated_holiday')),
  days numeric(3,1) NOT NULL DEFAULT 1.0 CHECK (days IN (0.5, 1.0)),
  label text CHECK (label IS NULL OR char_length(btrim(label)) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_leave_holiday_entries_user_date_type UNIQUE (user_id, entry_date, entry_type)
);

CREATE INDEX IF NOT EXISTS idx_annual_leave_balances_user_year
  ON public.annual_leave_balances (user_id, year DESC);

CREATE INDEX IF NOT EXISTS idx_leave_holiday_entries_user_date
  ON public.leave_and_holiday_entries (user_id, entry_date DESC, created_at DESC);

CREATE OR REPLACE FUNCTION public.touch_leave_holiday_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_annual_leave_balances_updated_at ON public.annual_leave_balances;
CREATE TRIGGER trg_annual_leave_balances_updated_at
  BEFORE UPDATE ON public.annual_leave_balances
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_leave_holiday_updated_at();

DROP TRIGGER IF EXISTS trg_leave_holiday_entries_updated_at ON public.leave_and_holiday_entries;
CREATE TRIGGER trg_leave_holiday_entries_updated_at
  BEFORE UPDATE ON public.leave_and_holiday_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_leave_holiday_updated_at();

ALTER TABLE public.annual_leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_and_holiday_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.annual_leave_balances FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.annual_leave_balances TO authenticated;

REVOKE ALL ON public.leave_and_holiday_entries FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_and_holiday_entries TO authenticated;

DROP POLICY IF EXISTS "annual_leave_balances_select_own" ON public.annual_leave_balances;
CREATE POLICY "annual_leave_balances_select_own"
  ON public.annual_leave_balances FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "annual_leave_balances_insert_own" ON public.annual_leave_balances;
CREATE POLICY "annual_leave_balances_insert_own"
  ON public.annual_leave_balances FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "annual_leave_balances_update_own" ON public.annual_leave_balances;
CREATE POLICY "annual_leave_balances_update_own"
  ON public.annual_leave_balances FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "annual_leave_balances_delete_own" ON public.annual_leave_balances;
CREATE POLICY "annual_leave_balances_delete_own"
  ON public.annual_leave_balances FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "leave_holiday_entries_select_own" ON public.leave_and_holiday_entries;
CREATE POLICY "leave_holiday_entries_select_own"
  ON public.leave_and_holiday_entries FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "leave_holiday_entries_insert_own" ON public.leave_and_holiday_entries;
CREATE POLICY "leave_holiday_entries_insert_own"
  ON public.leave_and_holiday_entries FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "leave_holiday_entries_update_own" ON public.leave_and_holiday_entries;
CREATE POLICY "leave_holiday_entries_update_own"
  ON public.leave_and_holiday_entries FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "leave_holiday_entries_delete_own" ON public.leave_and_holiday_entries;
CREATE POLICY "leave_holiday_entries_delete_own"
  ON public.leave_and_holiday_entries FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DO $$
BEGIN
  IF to_regprocedure('public.check_mfa_aal()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.annual_leave_balances;
    CREATE POLICY "require_mfa_aal2"
      ON public.annual_leave_balances
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());

    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.leave_and_holiday_entries;
    CREATE POLICY "require_mfa_aal2"
      ON public.leave_and_holiday_entries
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;
END
$$;
