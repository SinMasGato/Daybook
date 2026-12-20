-- Migración 006: Endurecimiento RLS contra BOLA/IDOR en claves foráneas y cuota por organización.
-- Retrocompatible: comprueba existencia de audit_logs antes de actualizar su política.

-- 1. Endurecer RLS en events: impedir vincular eventos al calendar_id de otro usuario u organización
DROP POLICY IF EXISTS "events_insert_personal_or_org" ON public.events;
CREATE POLICY "events_insert_personal_or_org"
  ON public.events FOR INSERT
  WITH CHECK (
    (
      organization_id IS NULL
      AND (SELECT auth.uid()) = user_id
      AND EXISTS (
        SELECT 1
        FROM public.calendars c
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
        SELECT 1
        FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id = events.organization_id
      )
    )
  );

DROP POLICY IF EXISTS "events_update_personal_or_org" ON public.events;
CREATE POLICY "events_update_personal_or_org"
  ON public.events FOR UPDATE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  )
  WITH CHECK (
    (
      organization_id IS NULL
      AND (SELECT auth.uid()) = user_id
      AND EXISTS (
        SELECT 1
        FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id IS NULL
          AND c.user_id = (SELECT auth.uid())
      )
    )
    OR (
      organization_id IS NOT NULL
      AND public.is_org_manager(organization_id)
      AND EXISTS (
        SELECT 1
        FROM public.calendars c
        WHERE c.id = events.calendar_id
          AND c.organization_id = events.organization_id
      )
    )
  );

-- 2. Endurecer RLS en overtime_entries: impedir vincular apuntes al event_id de otro ámbito
DROP POLICY IF EXISTS "overtime_insert_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_insert_personal_or_org"
  ON public.overtime_entries FOR INSERT
  WITH CHECK (
    (
      (
        organization_id IS NULL
        AND (SELECT auth.uid()) = user_id
      )
      OR (
        organization_id IS NOT NULL
        AND (SELECT auth.uid()) = user_id
        AND public.is_org_member(organization_id)
        AND (
          status = 'pending'
          OR public.is_org_manager(organization_id)
        )
      )
    )
    AND (
      event_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.events e
        WHERE e.id = overtime_entries.event_id
          AND (
            (overtime_entries.organization_id IS NULL AND e.organization_id IS NULL AND e.user_id = (SELECT auth.uid()))
            OR (overtime_entries.organization_id IS NOT NULL AND e.organization_id = overtime_entries.organization_id)
          )
      )
    )
  );

DROP POLICY IF EXISTS "overtime_update_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_update_personal_or_org"
  ON public.overtime_entries FOR UPDATE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR ((SELECT auth.uid()) = user_id AND status = 'pending')
      )
    )
  )
  WITH CHECK (
    (
      (
        organization_id IS NULL
        AND (SELECT auth.uid()) = user_id
      )
      OR (
        organization_id IS NOT NULL
        AND (
          public.is_org_manager(organization_id)
          OR ((SELECT auth.uid()) = user_id AND status = 'pending')
        )
      )
    )
    AND (
      event_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.events e
        WHERE e.id = overtime_entries.event_id
          AND (
            (overtime_entries.organization_id IS NULL AND e.organization_id IS NULL AND e.user_id = (SELECT auth.uid()))
            OR (overtime_entries.organization_id IS NOT NULL AND e.organization_id = overtime_entries.organization_id)
          )
      )
    )
  );

-- 3. Endurecer audit_logs (si la migración 005 ya está aplicada): validar membresía en INSERT
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "audit_logs_insert_own" ON public.audit_logs;
    CREATE POLICY "audit_logs_insert_own"
      ON public.audit_logs
      FOR INSERT
      WITH CHECK (
        actor_id = (SELECT auth.uid())
        AND (
          organization_id IS NULL
          OR public.is_org_member(organization_id)
        )
      );
  END IF;
END
$$;

-- 4. Cuota distribuida por organización para limitar abuso de APIs por empresa
CREATE TABLE IF NOT EXISTS public.org_rate_limits (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (organization_id, endpoint, window_start)
);

ALTER TABLE public.org_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_rate_limits_select_managers" ON public.org_rate_limits;
CREATE POLICY "org_rate_limits_select_managers"
  ON public.org_rate_limits FOR SELECT
  USING (public.is_org_manager(organization_id));

CREATE OR REPLACE FUNCTION public.check_org_rate_limit(
  p_organization_id uuid,
  p_endpoint text,
  p_max_requests integer DEFAULT 40,
  p_window_seconds integer DEFAULT 3600
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_window_start timestamptz;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL THEN
    RETURN false;
  END IF;

  IF NOT public.is_org_member(p_organization_id) THEN
    RETURN false;
  END IF;

  IF p_max_requests <= 0 OR p_window_seconds <= 0 THEN
    RETURN false;
  END IF;

  v_window_start := to_timestamp(
    floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds
  );

  INSERT INTO public.org_rate_limits (organization_id, endpoint, window_start, request_count)
  VALUES (p_organization_id, p_endpoint, v_window_start, 1)
  ON CONFLICT (organization_id, endpoint, window_start)
  DO UPDATE SET request_count = public.org_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  RETURN v_count <= p_max_requests;
END;
$$;
