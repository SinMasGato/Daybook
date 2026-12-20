-- Migración 005: Auditoría inmutable (audit_logs) y papelera lógica (calendars.deleted_at).
-- Retrocompatible: la app funciona aunque esta migración aún no se haya aplicado.

-- 1. Borrado lógico (papelera) en calendarios
ALTER TABLE public.calendars
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_calendars_deleted_at
  ON public.calendars (deleted_at)
  WHERE deleted_at IS NULL;

-- 2. Tabla inmutable de auditoría
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON public.audit_logs (actor_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org
  ON public.audit_logs (organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_insert_own" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_own"
  ON public.audit_logs
  FOR INSERT
  WITH CHECK (actor_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "audit_logs_select_own_or_org_manager" ON public.audit_logs;
CREATE POLICY "audit_logs_select_own_or_org_manager"
  ON public.audit_logs
  FOR SELECT
  USING (
    actor_id = (SELECT auth.uid())
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );
-- Sin políticas UPDATE ni DELETE: tabla estrictamente inmutable.
