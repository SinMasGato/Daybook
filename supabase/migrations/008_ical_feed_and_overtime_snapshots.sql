-- Migración 008: Feed iCal (.ics) revocable y preparación de historial de bolsa de horas (Año 2).
-- Retrocompatible (patrón Expand): añade columnas e índices sin modificar contratos actuales.

-- 1. Token secreto revocable para suscripción de solo lectura en Apple / Google Calendar
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS ical_token text UNIQUE;

-- 2. Multiplicador histórico por apunte (evita romper el pasado si cambia la política de horas extras)
ALTER TABLE public.overtime_entries
  ADD COLUMN IF NOT EXISTS multiplier numeric(4,2) NOT NULL DEFAULT 1.00;

-- 3. Cierres periódicos (snapshots) de bolsa de horas
CREATE TABLE IF NOT EXISTS public.overtime_period_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  period_end date NOT NULL,
  net_minutes integer NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_overtime_snapshots_user
  ON public.overtime_period_snapshots (user_id, period_end DESC);

ALTER TABLE public.overtime_period_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "overtime_snapshots_select_own_or_manager" ON public.overtime_period_snapshots;
CREATE POLICY "overtime_snapshots_select_own_or_manager"
  ON public.overtime_period_snapshots
  FOR SELECT
  USING (
    (SELECT auth.uid()) = user_id
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );

DROP POLICY IF EXISTS "overtime_snapshots_insert_own_or_manager" ON public.overtime_period_snapshots;
CREATE POLICY "overtime_snapshots_insert_own_or_manager"
  ON public.overtime_period_snapshots
  FOR INSERT
  WITH CHECK (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.overtime_period_snapshots;
CREATE POLICY "require_mfa_aal2"
  ON public.overtime_period_snapshots
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());
