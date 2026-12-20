-- Migración 010: Modelo de datos RRHH, RBAC de 4 roles, invitaciones atómicas y auditoría inmutable.
-- Script idempotente y retrocompatible con migraciones 001..009.

-- ============================================================================
-- 1. Tabla public.profiles, trigger updated_at, backfill y handle_new_user()
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
  email text,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Backfill idempotente desde auth.users
INSERT INTO public.profiles (id, full_name, email)
SELECT
  u.id,
  left(
    coalesce(
      nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
      'Usuario'
    ),
    120
  ),
  nullif(trim(u.email), '')
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

-- Actualizar aprovisionamiento para nuevos usuarios (sin crear 'Boxeo'/'Trabajo')
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
BEGIN
  v_full_name := left(
    coalesce(
      nullif(trim(NEW.raw_user_meta_data->>'full_name'), ''),
      nullif(split_part(coalesce(NEW.email, ''), '@', 1), ''),
      'Usuario'
    ),
    120
  );

  INSERT INTO public.profiles (id, full_name, email)
  VALUES (NEW.id, v_full_name, nullif(trim(NEW.email), ''))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_settings (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.calendars (user_id, name, category, color)
  VALUES (NEW.id, 'Personal', 'other', '#1E3A8A');

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. Estructura de empresa (departments.manager_id y políticas en organizations)
-- ============================================================================

ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS min_rest_hours integer NOT NULL DEFAULT 12 CHECK (min_rest_hours BETWEEN 8 AND 24),
  ADD COLUMN IF NOT EXISTS clock_grace_minutes integer NOT NULL DEFAULT 10 CHECK (clock_grace_minutes BETWEEN 0 AND 60),
  ADD COLUMN IF NOT EXISTS overtime_alert_threshold_minutes integer NOT NULL DEFAULT 900 CHECK (overtime_alert_threshold_minutes BETWEEN 60 AND 12000),
  ADD COLUMN IF NOT EXISTS require_manager_2fa boolean NOT NULL DEFAULT true;

-- ============================================================================
-- 3. RBAC de 4 roles y offboarding lógico en public.memberships
-- ============================================================================

DO $$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'memberships'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.memberships DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END;
$$;

ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_role_check
  CHECK (role IN ('owner', 'manager', 'employee', 'advisor'));

ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS weekly_contract_hours numeric(4,1) NOT NULL DEFAULT 40.0 CHECK (weekly_contract_hours BETWEEN 1.0 AND 80.0),
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  ADD COLUMN IF NOT EXISTS deactivated_at timestamptz,
  ADD COLUMN IF NOT EXISTS deactivated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_memberships_org_status
  ON public.memberships (organization_id, status);

CREATE OR REPLACE VIEW public.organization_members
  WITH (security_invoker = true)
AS
  SELECT * FROM public.memberships;

-- Funciones SECURITY DEFINER con search_path fijo y comprobación status = 'active'
CREATE OR REPLACE FUNCTION public.is_org_member(org_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.organization_id = org_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_owner(org_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.organization_id = org_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = 'owner'
      AND m.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_advisor(org_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.organization_id = org_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = 'advisor'
      AND m.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_manager(org_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships m
    WHERE m.organization_id = org_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role IN ('owner', 'manager')
      AND m.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_department(org_id uuid, target_department_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT
    public.is_org_owner(org_id)
    OR EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.organization_id = org_id
        AND m.user_id = (SELECT auth.uid())
        AND m.role = 'manager'
        AND m.status = 'active'
        AND (
          (m.department_id IS NOT NULL AND m.department_id = target_department_id)
          OR (m.department_id IS NULL AND target_department_id IS NULL)
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_member_target(org_id uuid, target_user_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT
    public.is_org_owner(org_id)
    OR EXISTS (
      SELECT 1
      FROM public.memberships actor
      JOIN public.memberships target
        ON target.organization_id = actor.organization_id
       AND target.user_id = target_user_id
      WHERE actor.organization_id = org_id
        AND actor.user_id = (SELECT auth.uid())
        AND actor.role = 'manager'
        AND actor.status = 'active'
        AND actor.department_id IS NOT NULL
        AND target.department_id = actor.department_id
    );
$$;

-- RLS en public.profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_self_or_shared_org" ON public.profiles;
CREATE POLICY "profiles_select_self_or_shared_org"
  ON public.profiles
  FOR SELECT
  USING (
    (SELECT auth.uid()) = id
    OR EXISTS (
      SELECT 1
      FROM public.memberships m
      WHERE m.user_id = profiles.id
        AND public.is_org_member(m.organization_id)
    )
  );

DROP POLICY IF EXISTS "profiles_insert_self" ON public.profiles;
CREATE POLICY "profiles_insert_self"
  ON public.profiles
  FOR INSERT
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "profiles_update_self" ON public.profiles;
CREATE POLICY "profiles_update_self"
  ON public.profiles
  FOR UPDATE
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.profiles;
CREATE POLICY "require_mfa_aal2"
  ON public.profiles
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

-- Endurecer organizations_update_manager para que solo owner pueda editar empresa y políticas
DROP POLICY IF EXISTS "organizations_update_manager" ON public.organizations;
CREATE POLICY "organizations_update_manager"
  ON public.organizations
  FOR UPDATE
  USING (public.is_org_owner(id))
  WITH CHECK (public.is_org_owner(id));

-- Políticas RLS en public.memberships (sin DELETE físico para preservar histórico de 4 años)
DROP POLICY IF EXISTS "memberships_select_member" ON public.memberships;
CREATE POLICY "memberships_select_member"
  ON public.memberships
  FOR SELECT
  USING (
    (user_id = (SELECT auth.uid()) AND status = 'active')
    OR public.is_org_manager(organization_id)
    OR public.is_org_advisor(organization_id)
  );

DROP POLICY IF EXISTS "memberships_insert_manager" ON public.memberships;
CREATE POLICY "memberships_insert_manager"
  ON public.memberships
  FOR INSERT
  WITH CHECK (
    (
      public.is_org_owner(organization_id)
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.departments d
          WHERE d.id = memberships.department_id
            AND d.organization_id = memberships.organization_id
        )
      )
    )
    OR (
      public.is_org_manager(organization_id)
      AND role = 'employee'
      AND public.can_manage_department(organization_id, department_id)
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.departments d
          WHERE d.id = memberships.department_id
            AND d.organization_id = memberships.organization_id
        )
      )
    )
  );

DROP POLICY IF EXISTS "memberships_update_manager" ON public.memberships;
CREATE POLICY "memberships_update_manager"
  ON public.memberships
  FOR UPDATE
  USING (
    public.is_org_owner(organization_id)
    OR (
      public.is_org_manager(organization_id)
      AND role = 'employee'
      AND public.can_manage_department(organization_id, department_id)
    )
  )
  WITH CHECK (
    (
      public.is_org_owner(organization_id)
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.departments d
          WHERE d.id = memberships.department_id
            AND d.organization_id = memberships.organization_id
        )
      )
    )
    OR (
      public.is_org_manager(organization_id)
      AND role = 'employee'
      AND status = 'active'
      AND public.can_manage_department(organization_id, department_id)
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.departments d
          WHERE d.id = memberships.department_id
            AND d.organization_id = memberships.organization_id
        )
      )
    )
  );

DROP POLICY IF EXISTS "memberships_delete_manager_or_self" ON public.memberships;

-- RPC transaccional de offboarding (baja lógica)
CREATE OR REPLACE FUNCTION public.deactivate_organization_member(
  p_membership_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS public.memberships
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_target public.memberships;
  v_updated public.memberships;
  v_owner_count integer;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado';
  END IF;

  SELECT *
  INTO v_target
  FROM public.memberships
  WHERE id = p_membership_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Miembro no encontrado';
  END IF;

  IF NOT public.is_org_owner(v_target.organization_id) THEN
    RAISE EXCEPTION 'Solo el propietario puede dar de baja miembros';
  END IF;

  IF v_target.user_id = v_actor_id AND v_target.role = 'owner' THEN
    SELECT count(*)
    INTO v_owner_count
    FROM public.memberships
    WHERE organization_id = v_target.organization_id
      AND role = 'owner'
      AND status = 'active';

    IF v_owner_count <= 1 THEN
      RAISE EXCEPTION 'No puedes darte de baja siendo el único propietario activo';
    END IF;
  END IF;

  UPDATE public.memberships
  SET
    status = 'inactive',
    deactivated_at = now(),
    deactivated_by = v_actor_id
  WHERE id = p_membership_id
  RETURNING * INTO v_updated;

  UPDATE public.employees
  SET is_active = false
  WHERE organization_id = v_target.organization_id
    AND user_id = v_target.user_id;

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
    v_target.organization_id,
    v_actor_id,
    'member_deactivated',
    'membership',
    v_target.id,
    'membership',
    v_target.id,
    jsonb_build_object(
      'target_user_id', v_target.user_id,
      'reason', nullif(trim(coalesce(p_reason, '')), '')
    )
  );

  RETURN v_updated;
END;
$$;

-- ============================================================================
-- 4. Invitaciones con pre-alta y caducidad (organization_invitations)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.organization_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  invited_name text NOT NULL CHECK (char_length(trim(invited_name)) BETWEEN 1 AND 120),
  invited_email text,
  role text NOT NULL DEFAULT 'employee' CHECK (role IN ('owner', 'manager', 'employee', 'advisor')),
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  job_title text,
  weekly_contract_hours numeric(4,1) NOT NULL DEFAULT 40.0 CHECK (weekly_contract_hours BETWEEN 1.0 AND 80.0),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '48 hours'),
  used_at timestamptz,
  used_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_org_invitations_org_status
  ON public.organization_invitations (organization_id, used_at, revoked_at, expires_at);

-- Migrar filas pendientes de organization_invites si la tabla existe
DO $$
BEGIN
  IF to_regclass('public.organization_invites') IS NOT NULL THEN
    INSERT INTO public.organization_invitations (
      organization_id,
      code,
      invited_name,
      invited_email,
      role,
      expires_at,
      used_at,
      used_by,
      created_by,
      created_at
    )
    SELECT
      oi.organization_id,
      oi.invite_code,
      left(
        coalesce(
          nullif(split_part(coalesce(oi.invited_email, ''), '@', 1), ''),
          'Empleado invitado'
        ),
        120
      ),
      nullif(trim(oi.invited_email), ''),
      oi.role,
      oi.created_at + interval '7 days',
      oi.used_at,
      oi.used_by,
      oi.created_by,
      oi.created_at
    FROM public.organization_invites oi
    WHERE oi.used_at IS NULL
    ON CONFLICT (code) DO NOTHING;
  END IF;
END;
$$;

ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_invitations_select_manager_or_advisor" ON public.organization_invitations;
CREATE POLICY "org_invitations_select_manager_or_advisor"
  ON public.organization_invitations
  FOR SELECT
  USING (
    public.is_org_manager(organization_id)
    OR public.is_org_advisor(organization_id)
  );

DROP POLICY IF EXISTS "org_invitations_insert_owner_or_scoped_manager" ON public.organization_invitations;
CREATE POLICY "org_invitations_insert_owner_or_scoped_manager"
  ON public.organization_invitations
  FOR INSERT
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND (
      department_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.departments d
        WHERE d.id = organization_invitations.department_id
          AND d.organization_id = organization_invitations.organization_id
      )
    )
    AND (
      public.is_org_owner(organization_id)
      OR (
        public.is_org_manager(organization_id)
        AND role = 'employee'
        AND public.can_manage_department(organization_id, department_id)
      )
    )
  );

DROP POLICY IF EXISTS "org_invitations_update_owner_or_scoped_manager" ON public.organization_invitations;
CREATE POLICY "org_invitations_update_owner_or_scoped_manager"
  ON public.organization_invitations
  FOR UPDATE
  USING (
    public.is_org_owner(organization_id)
    OR (
      public.is_org_manager(organization_id)
      AND role = 'employee'
      AND public.can_manage_department(organization_id, department_id)
    )
  )
  WITH CHECK (
    public.is_org_owner(organization_id)
    OR (
      public.is_org_manager(organization_id)
      AND role = 'employee'
      AND public.can_manage_department(organization_id, department_id)
    )
  );

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.organization_invitations;
CREATE POLICY "require_mfa_aal2"
  ON public.organization_invitations
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

-- RPC transaccional para canjear invitación con bloqueo FOR UPDATE
CREATE OR REPLACE FUNCTION public.redeem_organization_invitation(p_code text)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_user_email text;
  v_inv public.organization_invitations;
  v_org public.organizations;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado';
  END IF;

  IF p_code IS NULL OR trim(p_code) = '' THEN
    RAISE EXCEPTION 'El código de invitación es obligatorio';
  END IF;

  SELECT *
  INTO v_inv
  FROM public.organization_invitations
  WHERE upper(code) = upper(trim(p_code))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Código de invitación no encontrado';
  END IF;

  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta invitación ha sido revocada';
  END IF;

  IF v_inv.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta invitación ya ha sido utilizada';
  END IF;

  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'Esta invitación ha caducado';
  END IF;

  IF v_inv.invited_email IS NOT NULL AND trim(v_inv.invited_email) <> '' THEN
    SELECT email INTO v_user_email
    FROM auth.users
    WHERE id = v_user_id;

    IF lower(trim(coalesce(v_user_email, ''))) <> lower(trim(v_inv.invited_email)) THEN
      RAISE EXCEPTION 'Esta invitación está reservada para otro correo electrónico';
    END IF;
  END IF;

  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    v_user_id,
    v_inv.invited_name,
    (SELECT nullif(trim(email), '') FROM auth.users WHERE id = v_user_id)
  )
  ON CONFLICT (id) DO UPDATE
    SET full_name = coalesce(nullif(trim(public.profiles.full_name), ''), EXCLUDED.full_name),
        email = coalesce(public.profiles.email, EXCLUDED.email);

  INSERT INTO public.memberships (
    organization_id,
    user_id,
    role,
    department_id,
    job_title,
    weekly_contract_hours,
    status,
    deactivated_at,
    deactivated_by
  )
  VALUES (
    v_inv.organization_id,
    v_user_id,
    v_inv.role,
    v_inv.department_id,
    v_inv.job_title,
    v_inv.weekly_contract_hours,
    'active',
    NULL,
    NULL
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE
    SET role = EXCLUDED.role,
        department_id = EXCLUDED.department_id,
        job_title = EXCLUDED.job_title,
        weekly_contract_hours = EXCLUDED.weekly_contract_hours,
        status = 'active',
        deactivated_at = NULL,
        deactivated_by = NULL;

  IF NOT EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.organization_id = v_inv.organization_id
      AND e.user_id = v_user_id
  ) THEN
    INSERT INTO public.employees (
      organization_id,
      department_id,
      user_id,
      full_name,
      color,
      is_active
    )
    VALUES (
      v_inv.organization_id,
      v_inv.department_id,
      v_user_id,
      v_inv.invited_name,
      '#1E3A8A',
      true
    );
  ELSE
    UPDATE public.employees
    SET is_active = true,
        department_id = coalesce(v_inv.department_id, department_id)
    WHERE organization_id = v_inv.organization_id
      AND user_id = v_user_id;
  END IF;

  UPDATE public.organization_invitations
  SET used_at = now(),
      used_by = v_user_id
  WHERE id = v_inv.id;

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
    v_inv.organization_id,
    v_user_id,
    'invitation_redeemed',
    'organization_invitation',
    v_inv.id,
    'organization_invitation',
    v_inv.id,
    jsonb_build_object(
      'code', v_inv.code,
      'role', v_inv.role,
      'department_id', v_inv.department_id
    )
  );

  SELECT *
  INTO v_org
  FROM public.organizations
  WHERE id = v_inv.organization_id;

  RETURN v_org;
END;
$$;

-- ============================================================================
-- 5. Auditoría inmutable (audit_logs) y RLS acotado por departamento/solo lectura
-- ============================================================================

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS target_type text,
  ADD COLUMN IF NOT EXISTS target_id uuid;

CREATE OR REPLACE FUNCTION public.sync_audit_log_target_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.target_type := coalesce(NEW.target_type, NEW.entity_type);
  NEW.entity_type := coalesce(NEW.entity_type, NEW.target_type);
  NEW.target_id := coalesce(NEW.target_id, NEW.entity_id);
  NEW.entity_id := coalesce(NEW.entity_id, NEW.target_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_sync_targets ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_sync_targets
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_audit_log_target_columns();

DROP POLICY IF EXISTS "audit_logs_select_own_or_org_manager" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_select_owner_or_advisor" ON public.audit_logs;
CREATE POLICY "audit_logs_select_owner_or_advisor"
  ON public.audit_logs
  FOR SELECT
  USING (
    (organization_id IS NULL AND actor_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_owner(organization_id)
        OR public.is_org_advisor(organization_id)
      )
    )
  );

DROP POLICY IF EXISTS "audit_logs_insert_own" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_active_member" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_active_member"
  ON public.audit_logs
  FOR INSERT
  WITH CHECK (
    actor_id = (SELECT auth.uid())
    AND (
      organization_id IS NULL
      OR public.is_org_member(organization_id)
    )
  );
-- Sin políticas de actualización ni borrado: audit_logs permanece estrictamente inmutable.

-- RLS acotado por departamento y solo lectura para advisor en departments
DROP POLICY IF EXISTS "departments_select_member" ON public.departments;
CREATE POLICY "departments_select_member"
  ON public.departments
  FOR SELECT
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "departments_insert_manager" ON public.departments;
CREATE POLICY "departments_insert_manager"
  ON public.departments
  FOR INSERT
  WITH CHECK (
    public.is_org_owner(organization_id)
    AND (
      manager_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = departments.organization_id
          AND m.user_id = departments.manager_id
          AND m.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "departments_update_manager" ON public.departments;
CREATE POLICY "departments_update_manager"
  ON public.departments
  FOR UPDATE
  USING (public.can_manage_department(organization_id, id))
  WITH CHECK (
    public.can_manage_department(organization_id, id)
    AND (
      manager_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.memberships m
        WHERE m.organization_id = departments.organization_id
          AND m.user_id = departments.manager_id
          AND m.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "departments_delete_manager" ON public.departments;
CREATE POLICY "departments_delete_manager"
  ON public.departments
  FOR DELETE
  USING (public.is_org_owner(organization_id));

-- RLS acotado por departamento y solo lectura para advisor en employees
DROP POLICY IF EXISTS "employees_insert_manager" ON public.employees;
CREATE POLICY "employees_insert_manager"
  ON public.employees
  FOR INSERT
  WITH CHECK (
    public.can_manage_department(organization_id, department_id)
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
  USING (public.can_manage_department(organization_id, department_id))
  WITH CHECK (
    public.can_manage_department(organization_id, department_id)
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
  USING (public.is_org_owner(organization_id));

-- RLS acotado por departamento y solo lectura para advisor en events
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
      AND public.can_manage_department(organization_id, department_id)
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
      AND public.can_manage_department(organization_id, department_id)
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
      AND public.can_manage_department(organization_id, department_id)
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
      AND public.can_manage_department(organization_id, department_id)
    )
  );

-- RLS acotado por departamento y solo lectura para advisor en overtime_entries
-- Exige public.is_org_member(organization_id) en todas las ramas de empresa para bloquear status = 'inactive'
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
        (SELECT auth.uid()) = user_id
        OR public.is_org_owner(organization_id)
        OR public.is_org_advisor(organization_id)
        OR public.can_manage_member_target(organization_id, user_id)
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
  );

DROP POLICY IF EXISTS "overtime_update_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_update_personal_or_org"
  ON public.overtime_entries
  FOR UPDATE
  USING (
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

DROP POLICY IF EXISTS "overtime_delete_personal_or_org" ON public.overtime_entries;
CREATE POLICY "overtime_delete_personal_or_org"
  ON public.overtime_entries
  FOR DELETE
  USING (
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
  );
