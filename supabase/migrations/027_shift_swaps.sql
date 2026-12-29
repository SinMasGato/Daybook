-- Migración 027: Solicitudes de intercambio/cesión de turnos entre compañeras
-- con flujo dual (coworker_group auto-aplicado vs company con aprobación de manager),
-- bloqueo atómico FOR UPDATE, RLS estricto anti-IDOR y candado MFA AAL2.

-- ============================================================================
-- 1. Tabla public.shift_swap_requests
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shift_swap_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  requester_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requester_event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_event_id uuid NULL REFERENCES public.events(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending_peer'
    CHECK (status IN ('pending_peer', 'pending_approval', 'approved', 'rejected', 'cancelled')),
  note text CHECK (note IS NULL OR char_length(btrim(note)) <= 300),
  peer_responded_at timestamptz,
  manager_reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  manager_reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_swap_distinct_users CHECK (requester_user_id <> target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_shift_swap_requests_org_status_created
  ON public.shift_swap_requests (organization_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shift_swap_requests_target_status
  ON public.shift_swap_requests (target_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shift_swap_requests_requester_event
  ON public.shift_swap_requests (requester_event_id, status);

-- ============================================================================
-- 2. Trigger updated_at seguro
-- ============================================================================

CREATE OR REPLACE FUNCTION public.touch_shift_swap_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shift_swap_requests_updated_at ON public.shift_swap_requests;
CREATE TRIGGER trg_shift_swap_requests_updated_at
  BEFORE UPDATE ON public.shift_swap_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_shift_swap_updated_at();

-- ============================================================================
-- 3. RLS + Privilegios mínimos (principio de mínimo privilegio)
-- ============================================================================

ALTER TABLE public.shift_swap_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.shift_swap_requests FROM PUBLIC, anon;
GRANT SELECT, INSERT ON public.shift_swap_requests TO authenticated;
-- Solo permitir UPDATE directo sobre la columna status (para cancelación propia);
-- transiciones de peer/manager pasan exclusivamente por funciones RPC SECURITY DEFINER.
GRANT UPDATE (status) ON public.shift_swap_requests TO authenticated;

DROP POLICY IF EXISTS "shift_swap_select_participant_or_manager" ON public.shift_swap_requests;
CREATE POLICY "shift_swap_select_participant_or_manager"
  ON public.shift_swap_requests
  FOR SELECT
  TO authenticated
  USING (
    public.is_org_member(organization_id)
    AND (
      requester_user_id = (SELECT auth.uid())
      OR target_user_id = (SELECT auth.uid())
      OR public.is_org_manager(organization_id)
    )
  );

DROP POLICY IF EXISTS "shift_swap_insert_own_shift" ON public.shift_swap_requests;
CREATE POLICY "shift_swap_insert_own_shift"
  ON public.shift_swap_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    requester_user_id = (SELECT auth.uid())
    AND public.is_org_member(organization_id)
    AND status = 'pending_peer'
    AND peer_responded_at IS NULL
    AND manager_reviewed_by IS NULL
    AND manager_reviewed_at IS NULL
    AND requester_user_id <> target_user_id
    AND EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.organization_id = shift_swap_requests.organization_id
        AND m.user_id = shift_swap_requests.target_user_id
        AND m.status = 'active'
    )
    AND EXISTS (
      SELECT 1
      FROM public.events e
      JOIN public.employees emp
        ON emp.organization_id = e.organization_id
       AND (
         e.employee_id = emp.id
         OR (e.employee_id IS NULL AND emp.legacy_calendar_id = e.calendar_id)
       )
      WHERE e.id = shift_swap_requests.requester_event_id
        AND e.organization_id = shift_swap_requests.organization_id
        AND emp.is_active = true
        AND emp.user_id = (SELECT auth.uid())
    )
    AND (
      target_event_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.events e2
        JOIN public.employees emp2
          ON emp2.organization_id = e2.organization_id
         AND (
           e2.employee_id = emp2.id
           OR (e2.employee_id IS NULL AND emp2.legacy_calendar_id = e2.calendar_id)
         )
        WHERE e2.id = shift_swap_requests.target_event_id
          AND e2.organization_id = shift_swap_requests.organization_id
          AND emp2.is_active = true
          AND emp2.user_id = shift_swap_requests.target_user_id
      )
    )
  );

DROP POLICY IF EXISTS "shift_swap_update_cancel_own" ON public.shift_swap_requests;
CREATE POLICY "shift_swap_update_cancel_own"
  ON public.shift_swap_requests
  FOR UPDATE
  TO authenticated
  USING (
    requester_user_id = (SELECT auth.uid())
    AND public.is_org_member(organization_id)
    AND status IN ('pending_peer', 'pending_approval')
  )
  WITH CHECK (
    requester_user_id = (SELECT auth.uid())
    AND public.is_org_member(organization_id)
    AND status = 'cancelled'
  );

DO $$
BEGIN
  IF to_regprocedure('public.check_mfa_aal()') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.shift_swap_requests;
    CREATE POLICY "require_mfa_aal2"
      ON public.shift_swap_requests
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;
END
$$;

-- ============================================================================
-- 4. Helper interno privado: aplicación atómica del intercambio/cesión en events
-- ============================================================================

CREATE OR REPLACE FUNCTION public._apply_shift_swap_events(
  p_swap_id uuid,
  p_organization_id uuid,
  p_requester_user_id uuid,
  p_requester_event_id uuid,
  p_target_user_id uuid,
  p_target_event_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req_emp public.employees%ROWTYPE;
  v_tgt_emp public.employees%ROWTYPE;
  v_req_event public.events%ROWTYPE;
  v_tgt_event public.events%ROWTYPE;
  v_req_cal_id uuid;
  v_tgt_cal_id uuid;
  v_lock_id uuid;
BEGIN
  -- Verificar membresías activas de ambos participantes
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = p_requester_user_id
      AND m.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = p_target_user_id
      AND m.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Uno de los participantes ya no es miembro activo de la organización.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Resolver fichas activas de empleado en la organización
  SELECT * INTO v_req_emp
  FROM public.employees emp
  WHERE emp.organization_id = p_organization_id
    AND emp.user_id = p_requester_user_id
    AND emp.is_active = true
  ORDER BY emp.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El solicitante no tiene ficha de empleado activa vinculada.'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_tgt_emp
  FROM public.employees emp
  WHERE emp.organization_id = p_organization_id
    AND emp.user_id = p_target_user_id
    AND emp.is_active = true
  ORDER BY emp.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El compañero destino no tiene ficha de empleado activa vinculada.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Bloqueo FOR UPDATE en orden determinista por UUID para evitar deadlocks
  FOR v_lock_id IN
    SELECT id
    FROM public.events
    WHERE id IN (p_requester_event_id, p_target_event_id)
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    -- Fila bloqueada en orden determinista
  END LOOP;

  SELECT * INTO v_req_event
  FROM public.events
  WHERE id = p_requester_event_id
    AND organization_id = p_organization_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El turno del solicitante ya no existe.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Re-validar propiedad vigente del turno del solicitante
  IF NOT (
    v_req_event.employee_id = v_req_emp.id
    OR (v_req_event.employee_id IS NULL AND v_req_emp.legacy_calendar_id IS NOT NULL AND v_req_event.calendar_id = v_req_emp.legacy_calendar_id)
  ) THEN
    RAISE EXCEPTION 'El turno del solicitante ya fue reasignado y no puede intercambiarse.'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_target_event_id IS NOT NULL THEN
    SELECT * INTO v_tgt_event
    FROM public.events
    WHERE id = p_target_event_id
      AND organization_id = p_organization_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'El turno del compañero ya no existe.'
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT (
      v_tgt_event.employee_id = v_tgt_emp.id
      OR (v_tgt_event.employee_id IS NULL AND v_tgt_emp.legacy_calendar_id IS NOT NULL AND v_tgt_event.calendar_id = v_tgt_emp.legacy_calendar_id)
    ) THEN
      RAISE EXCEPTION 'El turno del compañero ya fue reasignado y no puede intercambiarse.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Resolver calendar_id seguro dentro de la misma organización (manteniendo FK y NOT NULL)
  SELECT c.id INTO v_tgt_cal_id
  FROM public.calendars c
  WHERE c.id = v_tgt_emp.legacy_calendar_id
    AND c.organization_id = p_organization_id
  LIMIT 1;

  SELECT c.id INTO v_req_cal_id
  FROM public.calendars c
  WHERE c.id = v_req_emp.legacy_calendar_id
    AND c.organization_id = p_organization_id
  LIMIT 1;

  -- Aplicar cesión del turno del solicitante al compañero destino
  UPDATE public.events
  SET
    employee_id = v_tgt_emp.id,
    department_id = v_tgt_emp.department_id,
    calendar_id = coalesce(v_tgt_cal_id, v_req_event.calendar_id),
    user_id = CASE
      WHEN v_req_event.user_id = p_requester_user_id THEN p_target_user_id
      ELSE v_req_event.user_id
    END
  WHERE id = v_req_event.id;

  -- Si es intercambio 1x1, aplicar cesión del turno del compañero al solicitante
  IF p_target_event_id IS NOT NULL THEN
    UPDATE public.events
    SET
      employee_id = v_req_emp.id,
      department_id = v_req_emp.department_id,
      calendar_id = coalesce(v_req_cal_id, v_tgt_event.calendar_id),
      user_id = CASE
        WHEN v_tgt_event.user_id = p_target_user_id THEN p_requester_user_id
        ELSE v_tgt_event.user_id
      END
    WHERE id = v_tgt_event.id;
  END IF;

  -- Cancelar otras solicitudes pendientes en conflicto sobre los mismos turnos
  UPDATE public.shift_swap_requests
  SET status = 'cancelled'
  WHERE id <> p_swap_id
    AND organization_id = p_organization_id
    AND status IN ('pending_peer', 'pending_approval')
    AND (
      requester_event_id IN (p_requester_event_id, p_target_event_id)
      OR target_event_id IN (p_requester_event_id, p_target_event_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public._apply_shift_swap_events(uuid, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;

-- ============================================================================
-- 5. RPC pública: public.respond_shift_swap(p_swap_id, p_accept)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.respond_shift_swap(
  p_swap_id uuid,
  p_accept boolean
)
RETURNS public.shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_swap public.shift_swap_requests%ROWTYPE;
  v_org_mode text;
  v_updated public.shift_swap_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado.'
      USING ERRCODE = '28000';
  END IF;

  IF to_regprocedure('public.check_mfa_aal()') IS NOT NULL AND NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA (AAL2) para responder cambios de turno.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_swap
  FROM public.shift_swap_requests
  WHERE id = p_swap_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud de cambio de turno no encontrada.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_swap.target_user_id <> v_uid THEN
    RAISE EXCEPTION 'Solo la persona destinataria puede responder a esta solicitud.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_org_member(v_swap.organization_id) THEN
    RAISE EXCEPTION 'No eres miembro activo de la organización.'
      USING ERRCODE = '42501';
  END IF;

  IF v_swap.status <> 'pending_peer' THEN
    RAISE EXCEPTION 'La solicitud ya fue respondida o cancelada.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT p_accept THEN
    UPDATE public.shift_swap_requests
    SET
      status = 'rejected',
      peer_responded_at = now()
    WHERE id = v_swap.id
    RETURNING * INTO v_updated;

    RETURN v_updated;
  END IF;

  SELECT o.mode INTO v_org_mode
  FROM public.organizations o
  WHERE o.id = v_swap.organization_id;

  IF v_org_mode = 'coworker_group' THEN
    PERFORM public._apply_shift_swap_events(
      v_swap.id,
      v_swap.organization_id,
      v_swap.requester_user_id,
      v_swap.requester_event_id,
      v_swap.target_user_id,
      v_swap.target_event_id
    );

    UPDATE public.shift_swap_requests
    SET
      status = 'approved',
      peer_responded_at = now()
    WHERE id = v_swap.id
    RETURNING * INTO v_updated;

    RETURN v_updated;
  END IF;

  -- Modo company: pasa a aprobación del responsable
  UPDATE public.shift_swap_requests
  SET
    status = 'pending_approval',
    peer_responded_at = now()
  WHERE id = v_swap.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.respond_shift_swap(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_shift_swap(uuid, boolean) TO authenticated;

-- ============================================================================
-- 6. RPC pública: public.resolve_shift_swap_approval(p_swap_id, p_approve)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.resolve_shift_swap_approval(
  p_swap_id uuid,
  p_approve boolean
)
RETURNS public.shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_swap public.shift_swap_requests%ROWTYPE;
  v_org_mode text;
  v_updated public.shift_swap_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado.'
      USING ERRCODE = '28000';
  END IF;

  IF to_regprocedure('public.check_mfa_aal()') IS NOT NULL AND NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA (AAL2) para aprobar cambios de turno.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_swap
  FROM public.shift_swap_requests
  WHERE id = p_swap_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud de cambio de turno no encontrada.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT public.is_org_manager(v_swap.organization_id) THEN
    RAISE EXCEPTION 'Solo un responsable o propietario puede resolver esta aprobación.'
      USING ERRCODE = '42501';
  END IF;

  SELECT o.mode INTO v_org_mode
  FROM public.organizations o
  WHERE o.id = v_swap.organization_id;

  IF v_org_mode <> 'company' THEN
    RAISE EXCEPTION 'Esta organización no requiere aprobación de dirección para cambios de turno.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_swap.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'La solicitud no está pendiente de aprobación.'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT p_approve THEN
    UPDATE public.shift_swap_requests
    SET
      status = 'rejected',
      manager_reviewed_by = v_uid,
      manager_reviewed_at = now()
    WHERE id = v_swap.id
    RETURNING * INTO v_updated;

    RETURN v_updated;
  END IF;

  PERFORM public._apply_shift_swap_events(
    v_swap.id,
    v_swap.organization_id,
    v_swap.requester_user_id,
    v_swap.requester_event_id,
    v_swap.target_user_id,
    v_swap.target_event_id
  );

  UPDATE public.shift_swap_requests
  SET
    status = 'approved',
    manager_reviewed_by = v_uid,
    manager_reviewed_at = now()
  WHERE id = v_swap.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_shift_swap_approval(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_shift_swap_approval(uuid, boolean) TO authenticated;
