-- Migración 009: Departamentos, empleados B2B, turnos partidos/nocturnos y RLS anti-IDOR con MFA AAL2.
-- Script idempotente y retrocompatible con modo personal.

-- 1. Tabla de departamentos por organización
CREATE TABLE IF NOT EXISTS public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  color text NOT NULL DEFAULT '#3B82F6',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_departments_org_name_lower
  ON public.departments (organization_id, lower(trim(name)));

CREATE INDEX IF NOT EXISTS idx_departments_org_sort_name
  ON public.departments (organization_id, sort_order, name);

-- 2. Tabla de empleados por organización
CREATE TABLE IF NOT EXISTS public.employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  legacy_calendar_id uuid UNIQUE REFERENCES public.calendars(id) ON DELETE SET NULL,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
  color text NOT NULL DEFAULT '#3B82F6',
  is_active boolean NOT NULL DEFAULT true,
  external_provider text CHECK (external_provider IN ('square')),
  external_id text,
  external_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employees_org_active_name
  ON public.employees (organization_id, is_active, full_name);

CREATE INDEX IF NOT EXISTS idx_employees_department
  ON public.employees (department_id);

CREATE INDEX IF NOT EXISTS idx_employees_user
  ON public.employees (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_external_id
  ON public.employees (organization_id, external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

-- 3. Extender memberships con department_id
ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL;

-- 4. Extender events con campos B2B y de turnos
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS shift_type text NOT NULL DEFAULT 'regular' CHECK (shift_type IN ('regular', 'split', 'night')),
  ADD COLUMN IF NOT EXISTS split_group_id uuid,
  ADD COLUMN IF NOT EXISTS external_shift_id text;

CREATE INDEX IF NOT EXISTS idx_events_org_employee_start
  ON public.events (organization_id, employee_id, start_time);

CREATE INDEX IF NOT EXISTS idx_events_org_department_start
  ON public.events (organization_id, department_id, start_time);

CREATE INDEX IF NOT EXISTS idx_events_split_group
  ON public.events (split_group_id)
  WHERE split_group_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_events_external_shift
  ON public.events (organization_id, external_shift_id)
  WHERE organization_id IS NOT NULL AND external_shift_id IS NOT NULL;

-- 5. Migración retrocompatible de datos + corrección "Pica" -> "Toñin"
UPDATE public.calendars
   SET name = 'Toñin'
 WHERE lower(trim(name)) = 'pica';

UPDATE public.events
   SET title = regexp_replace(title, '\yPica\y', 'Toñin', 'gi')
 WHERE title ~* '\yPica\y';

INSERT INTO public.employees (organization_id, legacy_calendar_id, full_name, color, is_active)
SELECT
  c.organization_id,
  c.id,
  left(trim(c.name), 120),
  coalesce(nullif(trim(c.color), ''), '#3B82F6'),
  true
FROM public.calendars c
WHERE c.organization_id IS NOT NULL
  AND c.deleted_at IS NULL
  AND char_length(trim(c.name)) >= 1
ON CONFLICT (legacy_calendar_id) DO NOTHING;

UPDATE public.events e
   SET employee_id = emp.id
  FROM public.employees emp
 WHERE e.organization_id IS NOT NULL
   AND e.employee_id IS NULL
   AND emp.legacy_calendar_id = e.calendar_id
   AND emp.organization_id = e.organization_id;

-- 6. RLS + Anti-IDOR + MFA AAL2 (AS RESTRICTIVE)
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

-- Políticas departments
DROP POLICY IF EXISTS "departments_select_member" ON public.departments;
CREATE POLICY "departments_select_member"
  ON public.departments
  FOR SELECT
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "departments_insert_manager" ON public.departments;
CREATE POLICY "departments_insert_manager"
  ON public.departments
  FOR INSERT
  WITH CHECK (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "departments_update_manager" ON public.departments;
CREATE POLICY "departments_update_manager"
  ON public.departments
  FOR UPDATE
  USING (public.is_org_manager(organization_id))
  WITH CHECK (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "departments_delete_manager" ON public.departments;
CREATE POLICY "departments_delete_manager"
  ON public.departments
  FOR DELETE
  USING (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.departments;
CREATE POLICY "require_mfa_aal2"
  ON public.departments
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

-- Políticas employees (validando pertenencia a la misma organization_id)
DROP POLICY IF EXISTS "employees_select_member" ON public.employees;
CREATE POLICY "employees_select_member"
  ON public.employees
  FOR SELECT
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "employees_insert_manager" ON public.employees;
CREATE POLICY "employees_insert_manager"
  ON public.employees
  FOR INSERT
  WITH CHECK (
    public.is_org_manager(organization_id)
    AND (
      department_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.departments d
        WHERE d.id = employees.department_id
          AND d.organization_id = employees.organization_id
      )
    )
    AND (
      user_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.user_id = employees.user_id
          AND m.organization_id = employees.organization_id
      )
    )
    AND (
      legacy_calendar_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.calendars c
        WHERE c.id = employees.legacy_calendar_id
          AND c.organization_id = employees.organization_id
      )
    )
  );

DROP POLICY IF EXISTS "employees_update_manager" ON public.employees;
CREATE POLICY "employees_update_manager"
  ON public.employees
  FOR UPDATE
  USING (public.is_org_manager(organization_id))
  WITH CHECK (
    public.is_org_manager(organization_id)
    AND (
      department_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.departments d
        WHERE d.id = employees.department_id
          AND d.organization_id = employees.organization_id
      )
    )
    AND (
      user_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.user_id = employees.user_id
          AND m.organization_id = employees.organization_id
      )
    )
    AND (
      legacy_calendar_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.calendars c
        WHERE c.id = employees.legacy_calendar_id
          AND c.organization_id = employees.organization_id
      )
    )
  );

DROP POLICY IF EXISTS "employees_delete_manager" ON public.employees;
CREATE POLICY "employees_delete_manager"
  ON public.employees
  FOR DELETE
  USING (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.employees;
CREATE POLICY "require_mfa_aal2"
  ON public.employees
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

-- Actualizar política de memberships_update_manager con check de department_id
DROP POLICY IF EXISTS "memberships_update_manager" ON public.memberships;
CREATE POLICY "memberships_update_manager"
  ON public.memberships
  FOR UPDATE
  USING (public.is_org_manager(organization_id))
  WITH CHECK (
    public.is_org_manager(organization_id)
    AND (
      department_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.departments d
        WHERE d.id = memberships.department_id
          AND d.organization_id = memberships.organization_id
      )
    )
  );

-- Actualizar políticas de events (rama personal vs rama organización anti-IDOR)
DROP POLICY IF EXISTS "events_insert_personal_or_org" ON public.events;
CREATE POLICY "events_insert_personal_or_org"
  ON public.events
  FOR INSERT
  WITH CHECK (
    (
      organization_id IS NULL
      AND (SELECT auth.uid()) = user_id
      AND employee_id IS NULL
      AND department_id IS NULL
      AND split_group_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id IS NULL
          AND c.user_id = (SELECT auth.uid())
      )
    )
    OR (
      organization_id IS NOT NULL
      AND (SELECT auth.uid()) = user_id
      AND public.is_org_manager(organization_id)
      AND EXISTS (
        SELECT 1 FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id = events.organization_id
      )
      AND (
        employee_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.employees emp
          WHERE emp.id = events.employee_id
            AND emp.organization_id = events.organization_id
        )
      )
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.departments d
          WHERE d.id = events.department_id
            AND d.organization_id = events.organization_id
        )
      )
    )
  );

DROP POLICY IF EXISTS "events_update_personal_or_org" ON public.events;
CREATE POLICY "events_update_personal_or_org"
  ON public.events
  FOR UPDATE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  )
  WITH CHECK (
    (
      organization_id IS NULL
      AND (SELECT auth.uid()) = user_id
      AND employee_id IS NULL
      AND department_id IS NULL
      AND split_group_id IS NULL
      AND EXISTS (
        SELECT 1 FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id IS NULL
          AND c.user_id = (SELECT auth.uid())
      )
    )
    OR (
      organization_id IS NOT NULL
      AND public.is_org_manager(organization_id)
      AND EXISTS (
        SELECT 1 FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id = events.organization_id
      )
      AND (
        employee_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.employees emp
          WHERE emp.id = events.employee_id
            AND emp.organization_id = events.organization_id
        )
      )
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.departments d
          WHERE d.id = events.department_id
            AND d.organization_id = events.organization_id
        )
      )
    )
  );
