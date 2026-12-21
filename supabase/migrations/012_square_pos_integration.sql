-- Migración 012: Integración Square POS (OAuth cifrado, webhooks idempotentes y extensión de time_clock_entries).
-- Script idempotente y retrocompatible con migraciones 001..011.

-- ============================================================================
-- 1. Tabla public.organization_integrations (solo accesible vía Service Role)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.organization_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('square')),
  merchant_id text NOT NULL,
  location_ids text[] NOT NULL DEFAULT '{}'::text[],
  access_token_enc text NOT NULL,
  refresh_token_enc text,
  token_expires_at timestamptz,
  scopes text[] NOT NULL DEFAULT '{}'::text[],
  webhook_subscription_id text,
  connected_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_org_integrations_org_provider UNIQUE (organization_id, provider)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_org_integrations_provider_merchant
  ON public.organization_integrations (provider, merchant_id);

DROP TRIGGER IF EXISTS trg_organization_integrations_updated_at ON public.organization_integrations;
CREATE TRIGGER trg_organization_integrations_updated_at
  BEFORE UPDATE ON public.organization_integrations
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.organization_integrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organization_integrations FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. Tabla public.square_webhook_events (deduplicación e idempotencia)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.square_webhook_events (
  event_id text PRIMARY KEY,
  merchant_id text NOT NULL,
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'processed', 'failed', 'ignored')),
  payload_hash text NOT NULL,
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_square_webhook_events_merchant
  ON public.square_webhook_events (merchant_id, received_at DESC);

ALTER TABLE public.square_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.square_webhook_events FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. Extensión de public.time_clock_entries para empleados sin user_id vinculado
-- ============================================================================

ALTER TABLE public.time_clock_entries
  ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE public.time_clock_entries
  ADD COLUMN IF NOT EXISTS external_provider text CHECK (external_provider IN ('square')),
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS external_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_at timestamptz;

ALTER TABLE public.time_clock_entries
  DROP CONSTRAINT IF EXISTS time_clock_entries_actor_check;
ALTER TABLE public.time_clock_entries
  ADD CONSTRAINT time_clock_entries_actor_check
  CHECK (user_id IS NOT NULL OR (organization_id IS NOT NULL AND employee_id IS NOT NULL));

ALTER TABLE public.time_clock_entries
  DROP CONSTRAINT IF EXISTS time_clock_entries_status_check;
ALTER TABLE public.time_clock_entries
  ADD CONSTRAINT time_clock_entries_status_check
  CHECK (status IN ('clocked_in', 'clocked_out', 'adjusted', 'voided'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_time_clock_external_id
  ON public.time_clock_entries (organization_id, external_provider, external_id)
  WHERE organization_id IS NOT NULL
    AND external_provider IS NOT NULL
    AND external_id IS NOT NULL;

-- Permitir a encargados leer fichajes de empleados de su departamento aunque no tengan user_id vinculado
DROP POLICY IF EXISTS "time_clock_select_personal_or_org" ON public.time_clock_entries;
CREATE POLICY "time_clock_select_personal_or_org"
  ON public.time_clock_entries
  FOR SELECT
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND public.is_org_member(organization_id)
      AND (
        (SELECT auth.uid()) = user_id
        OR public.is_org_owner(organization_id)
        OR public.is_org_advisor(organization_id)
        OR (user_id IS NOT NULL AND public.can_manage_member_target(organization_id, user_id))
        OR (
          employee_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.employees emp
            WHERE emp.id = time_clock_entries.employee_id
              AND emp.organization_id = time_clock_entries.organization_id
              AND public.can_manage_department(time_clock_entries.organization_id, emp.department_id)
          )
        )
      )
    )
  );
