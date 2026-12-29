-- Migración 031: Pausas en fichaje (start/end break), soporte p_recorded_at para sincronización offline
-- y ajuste de fichajes olvidados con auditoría.

-- 1. Nuevas columnas en public.time_clock_entries
ALTER TABLE public.time_clock_entries
  ADD COLUMN IF NOT EXISTS break_started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS break_minutes_accumulated integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adjusted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS adjusted_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS adjustment_reason text NULL;

-- Constraints idempotentes
ALTER TABLE public.time_clock_entries
  DROP CONSTRAINT IF EXISTS time_clock_valid_break_minutes,
  ADD CONSTRAINT time_clock_valid_break_minutes
    CHECK (break_minutes_accumulated >= 0 AND break_minutes_accumulated <= 480);

ALTER TABLE public.time_clock_entries
  DROP CONSTRAINT IF EXISTS time_clock_valid_adjustment_reason,
  ADD CONSTRAINT time_clock_valid_adjustment_reason
    CHECK (adjustment_reason IS NULL OR char_length(btrim(adjustment_reason)) <= 300);

ALTER TABLE public.time_clock_entries
  DROP CONSTRAINT IF EXISTS time_clock_valid_break_start,
  ADD CONSTRAINT time_clock_valid_break_start
    CHECK (break_started_at IS NULL OR break_started_at >= clock_in);

ALTER TABLE public.time_clock_entries
  DROP CONSTRAINT IF EXISTS time_clock_no_open_break_when_closed,
  ADD CONSTRAINT time_clock_no_open_break_when_closed
    CHECK (clock_out IS NULL OR break_started_at IS NULL);

-- 2. RPC: iniciar pausa en un fichaje abierto
CREATE OR REPLACE FUNCTION public.start_time_clock_break(
  p_entry_id uuid DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_entry public.time_clock_entries;
  v_updated public.time_clock_entries;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión no autenticada.' USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA para gestionar pausas.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_entry
  FROM public.time_clock_entries
  WHERE user_id = v_uid
    AND clock_out IS NULL
    AND (p_entry_id IS NULL OR id = p_entry_id)
  ORDER BY clock_in DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No tienes ningún fichaje abierto.' USING ERRCODE = 'P0002';
  END IF;

  IF v_entry.break_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ya tienes una pausa en curso.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.time_clock_entries
  SET break_started_at = GREATEST(now(), v_entry.clock_in)
  WHERE id = v_entry.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.start_time_clock_break(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_time_clock_break(uuid) TO authenticated;

-- 3. RPC: finalizar pausa en curso y acumular minutos
CREATE OR REPLACE FUNCTION public.end_time_clock_break(
  p_entry_id uuid DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_entry public.time_clock_entries;
  v_break_elapsed integer;
  v_updated public.time_clock_entries;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión no autenticada.' USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA para gestionar pausas.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_entry
  FROM public.time_clock_entries
  WHERE user_id = v_uid
    AND clock_out IS NULL
    AND (p_entry_id IS NULL OR id = p_entry_id)
  ORDER BY clock_in DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No tienes ningún fichaje abierto.' USING ERRCODE = 'P0002';
  END IF;

  IF v_entry.break_started_at IS NULL THEN
    RAISE EXCEPTION 'No tienes ninguna pausa abierta.' USING ERRCODE = 'P0002';
  END IF;

  v_break_elapsed := GREATEST(
    0,
    floor(extract(epoch FROM (GREATEST(now(), v_entry.break_started_at) - v_entry.break_started_at)) / 60)::int
  );

  UPDATE public.time_clock_entries
  SET
    break_minutes_accumulated = LEAST(480, coalesce(v_entry.break_minutes_accumulated, 0) + v_break_elapsed),
    break_started_at = NULL
  WHERE id = v_entry.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.end_time_clock_break(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_time_clock_break(uuid) TO authenticated;

-- 4. Actualizar clock_in_shift con soporte p_recorded_at (sin sobrecarga ambigua en PostgREST)
DROP FUNCTION IF EXISTS public.clock_in_shift(uuid, uuid, text);

CREATE OR REPLACE FUNCTION public.clock_in_shift(
  p_organization_id uuid DEFAULT NULL,
  p_shift_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_recorded_at timestamptz DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_employee_id uuid;
  v_planned_start timestamptz;
  v_planned_end timestamptz;
  v_org_id uuid := p_organization_id;
  v_clock_in timestamptz;
  v_entry public.time_clock_entries;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión no autenticada.' USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA para fichar.' USING ERRCODE = '42501';
  END IF;

  IF p_recorded_at IS NOT NULL THEN
    IF p_recorded_at < (now() - interval '24 hours') OR p_recorded_at > (now() + interval '2 minutes') THEN
      RAISE EXCEPTION 'La hora de entrada indicada está fuera de la ventana permitida.' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_clock_in := coalesce(p_recorded_at, now());

  IF EXISTS (
    SELECT 1
    FROM public.time_clock_entries
    WHERE user_id = v_uid
      AND clock_out IS NULL
  ) THEN
    RAISE EXCEPTION 'Ya tienes un fichaje abierto.' USING ERRCODE = '23505';
  END IF;

  IF p_shift_id IS NOT NULL THEN
    SELECT e.organization_id, e.employee_id, e.start_time, e.end_time
    INTO v_org_id, v_employee_id, v_planned_start, v_planned_end
    FROM public.events e
    WHERE e.id = p_shift_id
      AND e.user_id = v_uid;

    IF NOT FOUND THEN
      SELECT e.organization_id, e.employee_id, e.start_time, e.end_time
      INTO v_org_id, v_employee_id, v_planned_start, v_planned_end
      FROM public.events e
      JOIN public.employees emp ON emp.id = e.employee_id
      WHERE e.id = p_shift_id
        AND emp.user_id = v_uid
        AND emp.is_active = true;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'No se encontró un turno válido para fichar.' USING ERRCODE = 'P0002';
    END IF;
  ELSIF v_org_id IS NOT NULL THEN
    IF NOT public.is_org_member(v_org_id) THEN
      RAISE EXCEPTION 'No perteneces a la organización indicada.' USING ERRCODE = '42501';
    END IF;

    SELECT emp.id INTO v_employee_id
    FROM public.employees emp
    WHERE emp.organization_id = v_org_id
      AND emp.user_id = v_uid
      AND emp.is_active = true
    LIMIT 1;
  END IF;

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
    v_org_id,
    v_uid,
    v_employee_id,
    p_shift_id,
    v_clock_in,
    v_planned_start,
    v_planned_end,
    'open',
    nullif(btrim(coalesce(p_notes, '')), '')
  )
  RETURNING * INTO v_entry;

  RETURN v_entry;
END;
$$;

REVOKE ALL ON FUNCTION public.clock_in_shift(uuid, uuid, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clock_in_shift(uuid, uuid, text, timestamptz) TO authenticated;

-- 5. Actualizar clock_out_shift con cierre automático de pausa abierta, descuento de pausas y p_recorded_at
DROP FUNCTION IF EXISTS public.clock_out_shift(uuid, text);

CREATE OR REPLACE FUNCTION public.clock_out_shift(
  p_entry_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_recorded_at timestamptz DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_entry public.time_clock_entries;
  v_now timestamptz;
  v_open_break_minutes integer := 0;
  v_total_break_minutes integer := 0;
  v_planned_break integer := 0;
  v_excess_break integer := 0;
  v_worked_minutes integer;
  v_grace integer := 10;
  v_raw_extra integer := 0;
  v_extra_mins integer := 0;
  v_overtime_id uuid;
  v_updated public.time_clock_entries;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión no autenticada.' USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA para fichar salida.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_entry
  FROM public.time_clock_entries
  WHERE user_id = v_uid
    AND clock_out IS NULL
    AND (p_entry_id IS NULL OR id = p_entry_id)
  ORDER BY clock_in DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No tienes ningún fichaje abierto.' USING ERRCODE = 'P0002';
  END IF;

  IF p_recorded_at IS NOT NULL THEN
    IF p_recorded_at < GREATEST(v_entry.clock_in + interval '1 millisecond', now() - interval '24 hours')
       OR p_recorded_at > (now() + interval '2 minutes') THEN
      RAISE EXCEPTION 'La hora de salida indicada está fuera de la ventana permitida.' USING ERRCODE = '22023';
    END IF;
    v_now := p_recorded_at;
  ELSE
    v_now := GREATEST(now(), v_entry.clock_in + interval '1 millisecond');
  END IF;

  IF v_entry.break_started_at IS NOT NULL THEN
    v_open_break_minutes := GREATEST(
      0,
      floor(extract(epoch FROM (GREATEST(v_now, v_entry.break_started_at) - v_entry.break_started_at)) / 60)::int
    );
  END IF;

  v_total_break_minutes := LEAST(480, coalesce(v_entry.break_minutes_accumulated, 0) + v_open_break_minutes);

  v_worked_minutes := GREATEST(
    0,
    floor(extract(epoch FROM (v_now - v_entry.clock_in)) / 60)::int - v_total_break_minutes
  );

  IF v_entry.shift_id IS NOT NULL THEN
    SELECT coalesce(e.break_minutes, 0) INTO v_planned_break
    FROM public.events e
    WHERE e.id = v_entry.shift_id;
  END IF;

  v_excess_break := GREATEST(0, v_total_break_minutes - coalesce(v_planned_break, 0));

  IF v_entry.planned_end IS NOT NULL AND v_now > v_entry.planned_end THEN
    IF v_entry.organization_id IS NOT NULL THEN
      SELECT coalesce(o.overtime_grace_minutes, 10)
      INTO v_grace
      FROM public.organizations o
      WHERE o.id = v_entry.organization_id;
    END IF;

    v_raw_extra := floor(extract(epoch FROM (v_now - v_entry.planned_end)) / 60)::int - v_excess_break;

    IF v_raw_extra > coalesce(v_grace, 10) AND v_raw_extra >= 1 THEN
      v_extra_mins := LEAST(960, v_raw_extra);

      INSERT INTO public.overtime_entries (
        user_id,
        organization_id,
        entry_type,
        minutes,
        entry_date,
        notes,
        source,
        approval_status
      )
      VALUES (
        v_uid,
        v_entry.organization_id,
        'earned',
        v_extra_mins,
        (v_now AT TIME ZONE 'UTC')::date,
        'Generado automáticamente al fichar salida del turno.',
        'time_clock',
        'pending'
      )
      RETURNING id INTO v_overtime_id;
    END IF;
  END IF;

  UPDATE public.time_clock_entries
  SET
    clock_out = v_now,
    break_started_at = NULL,
    break_minutes_accumulated = v_total_break_minutes,
    worked_minutes = v_worked_minutes,
    overtime_generated_minutes = v_extra_mins,
    generated_overtime_id = v_overtime_id,
    status = 'closed',
    notes = coalesce(nullif(btrim(coalesce(p_notes, '')), ''), v_entry.notes)
  WHERE id = v_entry.id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.clock_out_shift(uuid, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clock_out_shift(uuid, text, timestamptz) TO authenticated;

-- 6. RPC: ajustar un fichaje olvidado sin cerrar
CREATE OR REPLACE FUNCTION public.adjust_forgotten_time_clock_entry(
  p_entry_id uuid,
  p_clock_out timestamptz,
  p_reason text,
  p_break_minutes integer DEFAULT NULL
)
RETURNS public.time_clock_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_reason text;
  v_entry public.time_clock_entries;
  v_total_break integer;
  v_worked_minutes integer;
  v_updated public.time_clock_entries;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión no autenticada.' USING ERRCODE = '28000';
  END IF;

  IF NOT public.check_mfa_aal() THEN
    RAISE EXCEPTION 'Se requiere verificación MFA para ajustar un fichaje.' USING ERRCODE = '42501';
  END IF;

  v_reason := btrim(coalesce(p_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'El motivo del ajuste debe tener entre 3 y 300 caracteres.' USING ERRCODE = '22023';
  END IF;

  IF p_break_minutes IS NOT NULL AND (p_break_minutes < 0 OR p_break_minutes > 480) THEN
    RAISE EXCEPTION 'Los minutos de pausa deben estar entre 0 y 480.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_entry
  FROM public.time_clock_entries
  WHERE id = p_entry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el fichaje indicado.' USING ERRCODE = 'P0002';
  END IF;

  IF v_entry.clock_out IS NOT NULL THEN
    RAISE EXCEPTION 'Este fichaje ya está cerrado.' USING ERRCODE = '22023';
  END IF;

  IF NOT (
    v_entry.user_id = v_uid
    OR (
      v_entry.organization_id IS NOT NULL
      AND public.is_org_manager(v_entry.organization_id)
      AND NOT public.is_coworker_group(v_entry.organization_id)
    )
  ) THEN
    RAISE EXCEPTION 'No tienes permisos para ajustar este fichaje.' USING ERRCODE = '42501';
  END IF;

  IF p_clock_out <= v_entry.clock_in
     OR p_clock_out > (now() + interval '5 minutes')
     OR (p_clock_out - v_entry.clock_in) > interval '24 hours' THEN
    RAISE EXCEPTION 'La hora de salida ajustada no es válida.' USING ERRCODE = '22023';
  END IF;

  v_total_break := coalesce(p_break_minutes, v_entry.break_minutes_accumulated, 0);
  v_worked_minutes := GREATEST(
    0,
    floor(extract(epoch FROM (p_clock_out - v_entry.clock_in)) / 60)::int - v_total_break
  );

  UPDATE public.time_clock_entries
  SET
    clock_out = p_clock_out,
    break_started_at = NULL,
    break_minutes_accumulated = v_total_break,
    worked_minutes = v_worked_minutes,
    status = 'adjusted',
    adjusted_at = now(),
    adjusted_by = v_uid,
    adjustment_reason = v_reason
  WHERE id = v_entry.id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (
    user_id,
    organization_id,
    action,
    entity_type,
    entity_id,
    metadata
  )
  VALUES (
    v_uid,
    v_entry.organization_id,
    'time_clock_forgotten_adjusted',
    'time_clock_entry',
    v_entry.id,
    jsonb_build_object(
      'clock_in', v_entry.clock_in,
      'clock_out', p_clock_out,
      'worked_minutes', v_worked_minutes,
      'break_minutes', v_total_break,
      'reason', v_reason
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_forgotten_time_clock_entry(uuid, timestamptz, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_forgotten_time_clock_entry(uuid, timestamptz, text, integer) TO authenticated;
