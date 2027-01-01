-- 034_employee_public_schedule_tokens.sql
-- Tokens de solo lectura (almacenados exclusivamente como hash SHA-256) para
-- compartir el cuadrante con empleados sin cuenta vinculada mediante enlace o QR.

CREATE TABLE IF NOT EXISTS public.employee_schedule_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at timestamptz NULL,
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emp_sched_tokens_org_emp
  ON public.employee_schedule_tokens (organization_id, employee_id);

CREATE INDEX IF NOT EXISTS idx_emp_sched_tokens_active
  ON public.employee_schedule_tokens (token_hash)
  WHERE revoked_at IS NULL;

ALTER TABLE public.employee_schedule_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.employee_schedule_tokens;
CREATE POLICY "require_mfa_aal2"
  ON public.employee_schedule_tokens
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

DROP POLICY IF EXISTS "emp_sched_tokens_select" ON public.employee_schedule_tokens;
CREATE POLICY "emp_sched_tokens_select"
  ON public.employee_schedule_tokens
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = employee_schedule_tokens.employee_id
        AND e.organization_id = employee_schedule_tokens.organization_id
        AND (
          public.can_manage_department(e.organization_id, e.department_id)
          OR (
            public.is_coworker_group(e.organization_id)
            AND public.is_org_member(e.organization_id)
          )
        )
    )
  );

DROP POLICY IF EXISTS "emp_sched_tokens_insert" ON public.employee_schedule_tokens;
CREATE POLICY "emp_sched_tokens_insert"
  ON public.employee_schedule_tokens
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = employee_schedule_tokens.employee_id
        AND e.organization_id = employee_schedule_tokens.organization_id
        AND e.user_id IS NULL
        AND (
          public.can_manage_department(e.organization_id, e.department_id)
          OR (
            public.is_coworker_group(e.organization_id)
            AND public.is_org_member(e.organization_id)
          )
        )
    )
  );

DROP POLICY IF EXISTS "emp_sched_tokens_update" ON public.employee_schedule_tokens;
CREATE POLICY "emp_sched_tokens_update"
  ON public.employee_schedule_tokens
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = employee_schedule_tokens.employee_id
        AND e.organization_id = employee_schedule_tokens.organization_id
        AND (
          public.can_manage_department(e.organization_id, e.department_id)
          OR (
            public.is_coworker_group(e.organization_id)
            AND public.is_org_member(e.organization_id)
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = employee_schedule_tokens.employee_id
        AND e.organization_id = employee_schedule_tokens.organization_id
        AND (
          public.can_manage_department(e.organization_id, e.department_id)
          OR (
            public.is_coworker_group(e.organization_id)
            AND public.is_org_member(e.organization_id)
          )
        )
    )
  );

DROP POLICY IF EXISTS "emp_sched_tokens_delete" ON public.employee_schedule_tokens;
CREATE POLICY "emp_sched_tokens_delete"
  ON public.employee_schedule_tokens
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = employee_schedule_tokens.employee_id
        AND e.organization_id = employee_schedule_tokens.organization_id
        AND (
          public.can_manage_department(e.organization_id, e.department_id)
          OR (
            public.is_coworker_group(e.organization_id)
            AND public.is_org_member(e.organization_id)
          )
        )
    )
  );

REVOKE ALL ON public.employee_schedule_tokens FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_schedule_tokens TO authenticated;
GRANT ALL ON public.employee_schedule_tokens TO service_role;
