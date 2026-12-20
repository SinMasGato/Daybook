-- Migración 002: Multitenancy B2B (organizaciones, roles y separación RGPD Art. 9)
-- El modo personal (organization_id IS NULL) permanece intacto.
-- RGPD Art. 9: medications y medication_logs NO tienen organization_id y siguen siendo 100% privados.

-- 1. Tablas de organizaciones y membresías
CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  slug text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'manager', 'employee')) DEFAULT 'employee',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);

-- 2. Columnas B2B opcionales (nullable) en tablas operativas
ALTER TABLE public.calendars
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE public.overtime_entries
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

-- 3. Índices de rendimiento
CREATE INDEX IF NOT EXISTS idx_calendars_org ON public.calendars(organization_id);
CREATE INDEX IF NOT EXISTS idx_events_org ON public.events(organization_id);
CREATE INDEX IF NOT EXISTS idx_overtime_org ON public.overtime_entries(organization_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON public.memberships(user_id);

-- 4. Funciones SECURITY DEFINER con search_path fijo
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
      AND m.user_id = auth.uid()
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
      AND m.user_id = auth.uid()
      AND m.role IN ('owner', 'manager')
  );
$$;

CREATE OR REPLACE FUNCTION public.create_organization(org_name text, org_slug text)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_user_id uuid := auth.uid();
  new_org public.organizations;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado';
  END IF;

  INSERT INTO public.organizations (name, slug, created_by)
  VALUES (trim(org_name), lower(trim(org_slug)), current_user_id)
  RETURNING * INTO new_org;

  INSERT INTO public.memberships (organization_id, user_id, role)
  VALUES (new_org.id, current_user_id, 'owner');

  RETURN new_org;
END;
$$;

-- 5. RLS en organizations y memberships
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "organizations_select_member" ON public.organizations;
CREATE POLICY "organizations_select_member"
  ON public.organizations FOR SELECT
  USING (public.is_org_member(id));

DROP POLICY IF EXISTS "organizations_insert_authenticated" ON public.organizations;
CREATE POLICY "organizations_insert_authenticated"
  ON public.organizations FOR INSERT
  WITH CHECK (auth.uid() = created_by);

DROP POLICY IF EXISTS "organizations_update_manager" ON public.organizations;
CREATE POLICY "organizations_update_manager"
  ON public.organizations FOR UPDATE
  USING (public.is_org_manager(id))
  WITH CHECK (public.is_org_manager(id));

DROP POLICY IF EXISTS "organizations_delete_owner" ON public.organizations;
CREATE POLICY "organizations_delete_owner"
  ON public.organizations FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.organization_id = id
        AND m.user_id = auth.uid()
        AND m.role = 'owner'
    )
  );

DROP POLICY IF EXISTS "memberships_select_member" ON public.memberships;
CREATE POLICY "memberships_select_member"
  ON public.memberships FOR SELECT
  USING (user_id = auth.uid() OR public.is_org_member(organization_id));

DROP POLICY IF EXISTS "memberships_insert_manager" ON public.memberships;
CREATE POLICY "memberships_insert_manager"
  ON public.memberships FOR INSERT
  WITH CHECK (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "memberships_update_manager" ON public.memberships;
CREATE POLICY "memberships_update_manager"
  ON public.memberships FOR UPDATE
  USING (public.is_org_manager(organization_id))
  WITH CHECK (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "memberships_delete_manager_or_self" ON public.memberships;
CREATE POLICY "memberships_delete_manager_or_self"
  ON public.memberships FOR DELETE
  USING (user_id = auth.uid() OR public.is_org_manager(organization_id));

-- 6. Actualizar RLS en calendars (personal + empresa)
DROP POLICY IF EXISTS "calendars_select_own" ON public.calendars;
DROP POLICY IF EXISTS "calendars_insert_own" ON public.calendars;
DROP POLICY IF EXISTS "calendars_update_own" ON public.calendars;
DROP POLICY IF EXISTS "calendars_delete_own" ON public.calendars;

CREATE POLICY "calendars_select_personal_or_org"
  ON public.calendars FOR SELECT
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

CREATE POLICY "calendars_insert_personal_or_org"
  ON public.calendars FOR INSERT
  WITH CHECK (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id) AND auth.uid() = user_id)
  );

CREATE POLICY "calendars_update_personal_or_org"
  ON public.calendars FOR UPDATE
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  )
  WITH CHECK (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );

CREATE POLICY "calendars_delete_personal_or_org"
  ON public.calendars FOR DELETE
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );

-- 7. Actualizar RLS en events (personal + empresa)
DROP POLICY IF EXISTS "events_select_own" ON public.events;
DROP POLICY IF EXISTS "events_insert_own" ON public.events;
DROP POLICY IF EXISTS "events_update_own" ON public.events;
DROP POLICY IF EXISTS "events_delete_own" ON public.events;

CREATE POLICY "events_select_personal_or_org"
  ON public.events FOR SELECT
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

CREATE POLICY "events_insert_personal_or_org"
  ON public.events FOR INSERT
  WITH CHECK (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id) AND auth.uid() = user_id)
  );

CREATE POLICY "events_update_personal_or_org"
  ON public.events FOR UPDATE
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  )
  WITH CHECK (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );

CREATE POLICY "events_delete_personal_or_org"
  ON public.events FOR DELETE
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (organization_id IS NOT NULL AND public.is_org_manager(organization_id))
  );

-- 8. Actualizar RLS en overtime_entries (personal + empresa con flujo pending)
DROP POLICY IF EXISTS "overtime_entries_select_own" ON public.overtime_entries;
DROP POLICY IF EXISTS "overtime_entries_insert_own" ON public.overtime_entries;
DROP POLICY IF EXISTS "overtime_entries_update_own" ON public.overtime_entries;
DROP POLICY IF EXISTS "overtime_entries_delete_own" ON public.overtime_entries;

CREATE POLICY "overtime_select_personal_or_org"
  ON public.overtime_entries FOR SELECT
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (
      organization_id IS NOT NULL
      AND (auth.uid() = user_id OR public.is_org_manager(organization_id))
    )
  );

CREATE POLICY "overtime_insert_personal_or_org"
  ON public.overtime_entries FOR INSERT
  WITH CHECK (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (
      organization_id IS NOT NULL
      AND auth.uid() = user_id
      AND public.is_org_member(organization_id)
      AND (
        status = 'pending'
        OR public.is_org_manager(organization_id)
      )
    )
  );

CREATE POLICY "overtime_update_personal_or_org"
  ON public.overtime_entries FOR UPDATE
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR (auth.uid() = user_id AND status = 'pending')
      )
    )
  )
  WITH CHECK (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR (auth.uid() = user_id AND status = 'pending')
      )
    )
  );

CREATE POLICY "overtime_delete_personal_or_org"
  ON public.overtime_entries FOR DELETE
  USING (
    (organization_id IS NULL AND auth.uid() = user_id)
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_manager(organization_id)
        OR (auth.uid() = user_id AND status = 'pending')
      )
    )
  );
