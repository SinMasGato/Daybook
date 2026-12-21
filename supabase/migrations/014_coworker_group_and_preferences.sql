-- Migración 014: Modo "Grupo de compañeras" (coworker_group), preferencias de cuadrante/medicación
-- y privacidad estricta de horas extras y fichajes.
-- Script idempotente y retrocompatible con migraciones 001..013.

-- ============================================================================
-- 1. Nuevas columnas en organizations y user_settings
-- ============================================================================

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'company'
  CHECK (mode IN ('company', 'coworker_group'));

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS roster_name text
  CHECK (roster_name IS NULL OR char_length(trim(roster_name)) BETWEEN 1 AND 80),
  ADD COLUMN IF NOT EXISTS show_medications boolean NOT NULL DEFAULT true;

-- ============================================================================
-- 2. Helper SECURITY DEFINER: public.is_coworker_group(org_id)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_coworker_group(org_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organizations o
    WHERE o.id = org_id
      AND o.mode = 'coworker_group'
  );
$$;

REVOKE ALL ON FUNCTION public.is_coworker_group(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_coworker_group(uuid) TO authenticated;

-- ============================================================================
-- 3. Actualizar create_organization para aceptar org_mode opcional
-- ============================================================================

DROP FUNCTION IF EXISTS public.create_organization(text, text);

CREATE OR REPLACE FUNCTION public.create_organization(
  org_name text,
  org_slug text,
  org_mode text DEFAULT 'company'
)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  v_mode text := coalesce(nullif(trim(org_mode), ''), 'company');
  new_org public.organizations;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado'
      USING ERRCODE = '28000';
  END IF;

  IF v_mode NOT IN ('company', 'coworker_group') THEN
    RAISE EXCEPTION 'Modo de organización no válido.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.organizations (name, slug, created_by, mode)
  VALUES (trim(org_name), lower(trim(org_slug)), current_user_id, v_mode)
  RETURNING * INTO new_org;

  INSERT INTO public.memberships (organization_id, user_id, role)
  VALUES (new_org.id, current_user_id, 'owner');

  RETURN new_org;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_organization(text, text, text) TO authenticated;

-- ============================================================================
-- 4. Privacidad estricta de overtime_entries en coworker_group
-- ============================================================================

DROP POLICY IF EXISTS "overtime_select_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_select_personal_or_org"
  ON public.overtime_entries
  FOR SELECT
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND public.is_org_member(organization_id)
      AND (
        (
          public.is_coworker_group(organization_id)
          AND (SELECT auth.uid()) = user_id
        )
        OR (
          NOT public.is_coworker_group(organization_id)
          AND (
            (SELECT auth.uid()) = user_id
            OR public.is_org_owner(organization_id)
            OR public.is_org_advisor(organization_id)
            OR public.can_manage_member_target(organization_id, user_id)
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS "overtime_insert_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_insert_personal_or_org"
  ON public.overtime_entries
  FOR INSERT
  WITH CHECK (
    (
      organization_id IS NULL
      AND (SELECT auth.uid()) = user_id
      AND (
        event_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.events e
          WHERE e.id = overtime_entries.event_id
            AND e.organization_id IS NULL
            AND e.user_id = (SELECT auth.uid())
        )
      )
    )
    OR (
      organization_id IS NOT NULL
      AND (SELECT auth.uid()) = user_id
      AND public.is_org_member(organization_id)
      AND (
        (
          public.is_coworker_group(organization_id)
          AND (
            event_id IS NULL
            OR EXISTS (
              SELECT 1 FROM public.events e
              WHERE e.id = overtime_entries.event_id
                AND e.organization_id = overtime_entries.organization_id
            )
          )
        )
        OR (
          NOT public.is_coworker_group(organization_id)
          AND NOT public.is_org_advisor(organization_id)
          AND (
            status = 'pending'
            OR public.is_org_owner(organization_id)
            OR public.can_manage_member_target(organization_id, user_id)
          )
          AND (
            event_id IS NULL
            OR EXISTS (
              SELECT 1 FROM public.events e
              WHERE e.id = overtime_entries.event_id
                AND e.organization_id = overtime_entries.organization_id
            )
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS "overtime_update_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_update_personal_or_org"
  ON public.overtime_entries
  FOR UPDATE
  USING (
    voided_at IS NULL
    AND (
      (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
      OR (
        organization_id IS NOT NULL
        AND public.is_org_member(organization_id)
        AND (
          (
            public.is_coworker_group(organization_id)
            AND (SELECT auth.uid()) = user_id
          )
          OR (
            NOT public.is_coworker_group(organization_id)
            AND NOT public.is_org_advisor(organization_id)
            AND (
              public.can_manage_member_target(organization_id, user_id)
              OR ((SELECT auth.uid()) = user_id AND status = 'pending')
            )
          )
        )
      )
    )
  )
  WITH CHECK (
    (
      organization_id IS NULL
      AND (SELECT auth.uid()) = user_id
      AND (
        event_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.events e
          WHERE e.id = overtime_entries.event_id
            AND e.organization_id IS NULL
            AND e.user_id = (SELECT auth.uid())
        )
      )
    )
    OR (
      organization_id IS NOT NULL
      AND public.is_org_member(organization_id)
      AND (
        (
          public.is_coworker_group(organization_id)
          AND (SELECT auth.uid()) = user_id
          AND (
            event_id IS NULL
            OR EXISTS (
              SELECT 1 FROM public.events e
              WHERE e.id = overtime_entries.event_id
                AND e.organization_id = overtime_entries.organization_id
            )
          )
        )
        OR (
          NOT public.is_coworker_group(organization_id)
          AND NOT public.is_org_advisor(organization_id)
          AND (
            public.can_manage_member_target(organization_id, user_id)
            OR ((SELECT auth.uid()) = user_id AND status = 'pending')
          )
          AND (
            event_id IS NULL
            OR EXISTS (
              SELECT 1 FROM public.events e
              WHERE e.id = overtime_entries.event_id
                AND e.organization_id = overtime_entries.organization_id
            )
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS "overtime_delete_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_delete_personal_or_org"
  ON public.overtime_entries
  FOR DELETE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND public.is_org_member(organization_id)
      AND (
        (
          public.is_coworker_group(organization_id)
          AND (SELECT auth.uid()) = user_id
        )
        OR (
          NOT public.is_coworker_group(organization_id)
          AND status = 'pending'
          AND voided_at IS NULL
          AND NOT public.is_org_advisor(organization_id)
          AND (
            public.can_manage_member_target(organization_id, user_id)
            OR (SELECT auth.uid()) = user_id
          )
        )
      )
    )
  );

-- Actualizar void_overtime_entry para aislar anulaciones en coworker_group al propio autor
CREATE OR REPLACE FUNCTION public.void_overtime_entry(
  p_entry_id uuid,
  p_reason text
)
RETURNS public.overtime_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := trim(coalesce(p_reason, ''));
  v_entry public.overtime_entries;
  v_updated public.overtime_entries;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para anular un registro.'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación en dos pasos (2FA) para completar esta acción.'
      USING ERRCODE = '42501';
  END IF;

  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'El motivo de anulación debe tener entre 3 y 300 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_entry
    FROM public.overtime_entries
   WHERE id = p_entry_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registro de horas extras no encontrado.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_entry.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Este registro ya fue anulado anteriormente.'
      USING ERRCODE = '22000';
  END IF;

  IF v_entry.organization_id IS NULL THEN
    IF v_entry.user_id <> v_uid THEN
      RAISE EXCEPTION 'No tienes permiso para anular este registro personal.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF public.is_coworker_group(v_entry.organization_id) THEN
    IF NOT public.is_org_member(v_entry.organization_id) OR v_entry.user_id <> v_uid THEN
      RAISE EXCEPTION 'En un grupo de compañeras solo puedes anular tus propios registros.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NOT public.is_org_member(v_entry.organization_id)
       OR public.is_org_advisor(v_entry.organization_id) THEN
      RAISE EXCEPTION 'No tienes permiso para anular registros en esta organización.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT (
      public.is_org_owner(v_entry.organization_id)
      OR public.can_manage_member_target(v_entry.organization_id, v_entry.user_id)
      OR (v_entry.user_id = v_uid AND v_entry.status = 'pending')
    ) THEN
      RAISE EXCEPTION 'No tienes permiso para anular este registro de horas extras.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.overtime_entries
     SET voided_at = now(),
         voided_by = v_uid,
         void_reason = v_reason
   WHERE id = p_entry_id
   RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (
    organization_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    target_type,
    target_id,
    metadata
  )
  VALUES (
    v_entry.organization_id,
    v_uid,
    'overtime_voided',
    'overtime_entry',
    p_entry_id,
    'overtime_entry',
    p_entry_id,
    jsonb_build_object(
      'reason', v_reason,
      'previous_status', v_entry.status,
      'minutes', v_entry.minutes
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.void_overtime_entry(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.void_overtime_entry(uuid, text) TO authenticated;

-- ============================================================================
-- 5. Privacidad estricta de time_clock_entries en coworker_group
-- ============================================================================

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
        (
          public.is_coworker_group(organization_id)
          AND (SELECT auth.uid()) = user_id
        )
        OR (
          NOT public.is_coworker_group(organization_id)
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
      )
    )
  );

-- ============================================================================
-- 6. Cuadrante compartido en coworker_group (calendars, employees, events)
-- ============================================================================

DROP POLICY IF EXISTS "calendars_insert_personal_or_org" ON public.calendars;
CREATE POLICY "calendars_insert_personal_or_org"
  ON public.calendars
  FOR INSERT
  WITH CHECK (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND (SELECT auth.uid()) = user_id
      AND (
        public.is_org_manager(organization_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
    )
  );

DROP POLICY IF EXISTS "calendars_update_personal_or_org" ON public.calendars;
CREATE POLICY "calendars_update_personal_or_org"
  ON public.calendars
  FOR UPDATE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
    )
  )
  WITH CHECK (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
    )
  );

DROP POLICY IF EXISTS "employees_insert_manager" ON public.employees;
CREATE POLICY "employees_insert_manager"
  ON public.employees
  FOR INSERT
  WITH CHECK (
    (
      public.can_manage_department(organization_id, department_id)
      OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
    )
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
  USING (
    public.can_manage_department(organization_id, department_id)
    OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
  )
  WITH CHECK (
    (
      public.can_manage_department(organization_id, department_id)
      OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
    )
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
      AND (
        public.can_manage_department(organization_id, department_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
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
    OR (
      organization_id IS NOT NULL
      AND (
        public.can_manage_department(organization_id, department_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
    )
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
      AND (
        public.can_manage_department(organization_id, department_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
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

DROP POLICY IF EXISTS "events_delete_personal_or_org" ON public.events;
CREATE POLICY "events_delete_personal_or_org"
  ON public.events
  FOR DELETE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.can_manage_department(organization_id, department_id)
        OR (public.is_coworker_group(organization_id) AND public.is_org_member(organization_id))
      )
    )
  );
