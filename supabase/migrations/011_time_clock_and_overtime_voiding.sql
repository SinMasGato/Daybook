-- Migración 011: Fichaje Planificado vs. Real (time_clock_entries) y anulación auditable en overtime_entries.
-- Script idempotente y retrocompatible con migraciones 001..010.

-- ============================================================================
-- 1. Borrado lógico auditable en public.overtime_entries
-- ============================================================================

ALTER TABLE public.overtime_entries
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_overtime_active_entries
  ON public.overtime_entries (organization_id, user_id, entry_date DESC)
  WHERE voided_at IS NULL;

-- Prohibir modificar/aprobar filas ya anuladas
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
        AND NOT public.is_org_advisor(organization_id)
        AND (
          public.can_manage_member_target(organization_id, user_id)
          OR ((SELECT auth.uid()) = user_id AND status = 'pending')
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
  );

-- En empresa, solo permitir DELETE físico de solicitudes pendientes y no anuladas
DROP POLICY IF EXISTS "overtime_delete_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_delete_personal_or_org"
  ON public.overtime_entries
  FOR DELETE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND status = 'pending'
      AND voided_at IS NULL
      AND public.is_org_member(organization_id)
      AND NOT public.is_org_advisor(organization_id)
      AND (
        public.can_manage_member_target(organization_id, user_id)
        OR (SELECT auth.uid()) = user_id
      )
    )
  );

-- RPC: anular una entrada de horas extras dejando motivo obligatorio y auditoría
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
-- 2. Tabla public.time_clock_entries (Planificado vs. Real)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.time_clock_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  shift_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  clock_in timestamptz NOT NULL DEFAULT now(),
  clock_out timestamptz,
  planned_start timestamptz,
  planned_end timestamptz,
  worked_minutes integer CHECK (worked_minutes IS NULL OR worked_minutes >= 0),
  overtime_generated_minutes integer NOT NULL DEFAULT 0 CHECK (overtime_generated_minutes >= 0),
  generated_overtime_id uuid REFERENCES public.overtime_entries(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'clocked_in' CHECK (status IN ('clocked_in', 'clocked_out', 'adjusted')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT valid_clock_range CHECK (clock_out IS NULL OR clock_out > clock_in)
);

-- Candado único anti-doble clic: un usuario solo puede tener un fichaje abierto
CREATE UNIQUE INDEX IF NOT EXISTS uq_time_clock_one_open_per_user
  ON public.time_clock_entries (user_id)
  WHERE clock_out IS NULL;

CREATE INDEX IF NOT EXISTS idx_time_clock_org_clock_in
  ON public.time_clock_entries (organization_id, clock_in DESC);

CREATE INDEX IF NOT EXISTS idx_time_clock_user_clock_in
  ON public.time_clock_entries (user_id, clock_in DESC);

ALTER TABLE public.time_clock_entries ENABLE ROW LEVEL SECURITY;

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
        OR public.can_manage_member_target(organization_id, user_id)
      )
    )
  );

DROP POLICY IF EXISTS "time_clock_insert_personal_or_org" ON public.time_clock_entries;
CREATE POLICY "time_clock_insert_personal_or_org"
  ON public.time_clock_entries
  FOR INSERT
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND (
      (
        organization_id IS NULL
        AND (
          shift_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.events e
            WHERE e.id = time_clock_entries.shift_id
              AND e.organization_id IS NULL
              AND e.user_id = (SELECT auth.uid())
          )
        )
        AND employee_id IS NULL
      )
      OR (
        organization_id IS NOT NULL
        AND public.is_org_member(organization_id)
        AND NOT public.is_org_advisor(organization_id)
        AND (
          shift_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.events e
            WHERE e.id = time_clock_entries.shift_id
              AND e.organization_id = time_clock_entries.organization_id
              AND (
                e.employee_id IS NULL
                OR EXISTS (
                  SELECT 1 FROM public.employees emp
                  WHERE emp.id = e.employee_id
                    AND emp.user_id = (SELECT auth.uid())
                )
              )
          )
        )
        AND (
          employee_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.employees emp
            WHERE emp.id = time_clock_entries.employee_id
              AND emp.organization_id = time_clock_entries.organization_id
              AND emp.user_id = (SELECT auth.uid())
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS "time_clock_update_personal_or_org" ON public.time_clock_entries;
CREATE POLICY "time_clock_update_personal_or_org"
  ON public.time_clock_entries
  FOR UPDATE
  USING (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND public.is_org_member(organization_id)
      AND NOT public.is_org_advisor(organization_id)
      AND public.can_manage_member_target(organization_id, user_id)
    )
  )
  WITH CHECK (
    (organization_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      organization_id IS NOT NULL
      AND public.is_org_member(organization_id)
      AND NOT public.is_org_advisor(organization_id)
      AND public.can_manage_member_target(organization_id, user_id)
    )
  );

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.time_clock_entries;
CREATE POLICY "require_mfa_aal2"
  ON public.time_clock_entries
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

-- ============================================================================
-- 3. RPCs de Fichaje: clock_in_shift y clock_out_shift
-- ============================================================================

CREATE OR REPLACE FUNCTION public.clock_in_shift(
  p_organization_id uuid DEFAULT NULL,
  p_shift_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_employee_id uuid := NULL;
  v_planned_start timestamptz := NULL;
  v_planned_end timestamptz := NULL;
  v_shift record;
  v_clean_notes text := nullif(trim(coalesce(p_notes, '')), '');
  v_created public.time_clock_entries;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para fichar entrada.'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación en dos pasos (2FA) para completar esta acción.'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 500 THEN
    RAISE EXCEPTION 'Las notas no pueden superar 500 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  IF p_organization_id IS NOT NULL THEN
    IF NOT public.is_org_member(p_organization_id)
       OR public.is_org_advisor(p_organization_id) THEN
      RAISE EXCEPTION 'No tienes permiso para fichar en esta organización.'
        USING ERRCODE = '42501';
    END IF;

    SELECT emp.id
      INTO v_employee_id
      FROM public.employees emp
     WHERE emp.organization_id = p_organization_id
       AND emp.user_id = v_uid
       AND emp.is_active = true
     LIMIT 1;
  END IF;

  IF p_shift_id IS NOT NULL THEN
    SELECT e.id, e.organization_id, e.user_id, e.employee_id, e.start_time, e.end_time
      INTO v_shift
      FROM public.events e
     WHERE e.id = p_shift_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'El turno seleccionado no existe.'
        USING ERRCODE = 'P0002';
    END IF;

    IF p_organization_id IS NULL THEN
      IF v_shift.organization_id IS NOT NULL OR v_shift.user_id <> v_uid THEN
        RAISE EXCEPTION 'No tienes permiso para fichar en este turno.'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF v_shift.organization_id <> p_organization_id THEN
        RAISE EXCEPTION 'El turno no pertenece a la organización seleccionada.'
          USING ERRCODE = '42501';
      END IF;

      IF v_shift.employee_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
          FROM public.employees emp
         WHERE emp.id = v_shift.employee_id
           AND emp.user_id = v_uid
      ) THEN
        RAISE EXCEPTION 'No tienes permiso para fichar en el turno de otro empleado.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    v_planned_start := v_shift.start_time;
    v_planned_end := v_shift.end_time;
    v_employee_id := coalesce(v_shift.employee_id, v_employee_id);
  END IF;

  BEGIN
    INSERT INTO public.time_clock_entries (
      organization_id,
      user_id,
      employee_id,
      shift_id,
      clock_in,
      planned_start,
      planned_end,
      status,
      notes
    )
    VALUES (
      p_organization_id,
      v_uid,
      v_employee_id,
      p_shift_id,
      now(),
      v_planned_start,
      v_planned_end,
      'clocked_in',
      v_clean_notes
    )
    RETURNING * INTO v_created;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Ya tienes un fichaje abierto actualmente.'
        USING ERRCODE = '23505';
  END;

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.clock_in_shift(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clock_in_shift(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.clock_out_shift(
  p_entry_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_entry public.time_clock_entries;
  v_now timestamptz;
  v_worked_minutes integer;
  v_grace integer := 10;
  v_tz text := 'Europe/Madrid';
  v_extra_mins integer := 0;
  v_entry_date date;
  v_overtime_id uuid := NULL;
  v_clean_notes text := nullif(trim(coalesce(p_notes, '')), '');
  v_next_notes text;
  v_updated public.time_clock_entries;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para fichar salida.'
      USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación en dos pasos (2FA) para completar esta acción.'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 500 THEN
    RAISE EXCEPTION 'Las notas no pueden superar 500 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_entry
    FROM public.time_clock_entries
   WHERE user_id = v_uid
     AND clock_out IS NULL
     AND (p_entry_id IS NULL OR id = p_entry_id)
   ORDER BY clock_in DESC
   LIMIT 1
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No tienes ningún fichaje abierto.'
      USING ERRCODE = 'P0002';
  END IF;

  v_now := GREATEST(now(), v_entry.clock_in + interval '1 millisecond');
  v_worked_minutes := GREATEST(0, floor(extract(epoch from (v_now - v_entry.clock_in)) / 60)::int);

  IF v_entry.organization_id IS NOT NULL THEN
    SELECT coalesce(o.clock_grace_minutes, 10)
      INTO v_grace
      FROM public.organizations o
     WHERE o.id = v_entry.organization_id;
  END IF;

  SELECT coalesce(nullif(trim(us.timezone), ''), 'Europe/Madrid')
    INTO v_tz
    FROM public.user_settings us
   WHERE us.user_id = v_uid;
  IF v_tz IS NULL THEN
    v_tz := 'Europe/Madrid';
  END IF;

  IF v_entry.planned_end IS NOT NULL
     AND v_now > v_entry.planned_end + make_interval(mins => v_grace) THEN
    v_extra_mins := LEAST(960, floor(extract(epoch from (v_now - v_entry.planned_end)) / 60)::int);

    IF v_extra_mins >= 1 THEN
      v_entry_date := (COALESCE(v_entry.planned_end, v_entry.clock_in) AT TIME ZONE v_tz)::date;

      INSERT INTO public.overtime_entries (
        user_id,
        organization_id,
        employee_id,
        event_id,
        entry_date,
        entry_type,
        minutes,
        status,
        notes
      )
      VALUES (
        v_uid,
        v_entry.organization_id,
        v_entry.employee_id,
        v_entry.shift_id,
        v_entry_date,
        'earned',
        v_extra_mins,
        CASE WHEN v_entry.organization_id IS NOT NULL THEN 'pending' ELSE 'approved' END,
        'Generado automáticamente al fichar salida (planificado vs. real).'
      )
      RETURNING id INTO v_overtime_id;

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
        'clock_out_overtime_generated',
        'time_clock_entry',
        v_entry.id,
        'time_clock_entry',
        v_entry.id,
        jsonb_build_object(
          'overtime_entry_id', v_overtime_id,
          'extra_minutes', v_extra_mins,
          'grace_minutes', v_grace
        )
      );
    END IF;
  END IF;

  v_next_notes := CASE
    WHEN v_clean_notes IS NULL THEN v_entry.notes
    WHEN v_entry.notes IS NULL OR trim(v_entry.notes) = '' THEN v_clean_notes
    ELSE v_entry.notes || E'\n' || v_clean_notes
  END;

  UPDATE public.time_clock_entries
     SET clock_out = v_now,
         worked_minutes = v_worked_minutes,
         overtime_generated_minutes = coalesce(v_extra_mins, 0),
         generated_overtime_id = v_overtime_id,
         status = 'clocked_out',
         notes = v_next_notes
   WHERE id = v_entry.id
   RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.clock_out_shift(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clock_out_shift(uuid, text) TO authenticated;
