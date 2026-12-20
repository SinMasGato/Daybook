-- Migración 004: Invitaciones por código para organizaciones y preferencia de módulo de medicación.
-- Compatible con modo personal (si aún no se ejecuta, la app hace fallback seguro).

-- 1. Tabla de invitaciones a organizaciones
CREATE TABLE IF NOT EXISTS public.organization_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  invite_code text NOT NULL UNIQUE,
  invited_email text,
  role text NOT NULL CHECK (role IN ('manager', 'employee')) DEFAULT 'employee',
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  used_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_organization_invites_org
  ON public.organization_invites (organization_id);

ALTER TABLE public.organization_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_invites_select_managers" ON public.organization_invites;
CREATE POLICY "org_invites_select_managers"
  ON public.organization_invites
  FOR SELECT
  USING (public.is_org_manager(organization_id));

DROP POLICY IF EXISTS "org_invites_insert_managers" ON public.organization_invites;
CREATE POLICY "org_invites_insert_managers"
  ON public.organization_invites
  FOR INSERT
  WITH CHECK (public.is_org_manager(organization_id) AND created_by = auth.uid());

DROP POLICY IF EXISTS "org_invites_delete_managers" ON public.organization_invites;
CREATE POLICY "org_invites_delete_managers"
  ON public.organization_invites
  FOR DELETE
  USING (public.is_org_manager(organization_id));

-- 2. Función segura para unirse a una organización mediante código de invitación
CREATE OR REPLACE FUNCTION public.join_organization_by_code(p_code text)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_invite public.organization_invites%ROWTYPE;
  v_org public.organizations%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para unirte a una organización.';
  END IF;

  SELECT *
    INTO v_invite
    FROM public.organization_invites
   WHERE upper(invite_code) = upper(trim(p_code))
     AND used_at IS NULL
   LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El código de invitación no es válido o ya ha sido utilizado.';
  END IF;

  IF v_invite.invited_email IS NOT NULL AND trim(v_invite.invited_email) <> '' THEN
    SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
    IF lower(coalesce(v_user_email, '')) <> lower(trim(v_invite.invited_email)) THEN
      RAISE EXCEPTION 'Esta invitación está reservada para otro correo electrónico.';
    END IF;
  END IF;

  INSERT INTO public.memberships (organization_id, user_id, role)
  VALUES (v_invite.organization_id, v_user_id, v_invite.role)
  ON CONFLICT (organization_id, user_id) DO NOTHING;

  UPDATE public.organization_invites
     SET used_by = v_user_id,
         used_at = now()
   WHERE id = v_invite.id;

  SELECT * INTO v_org
    FROM public.organizations
   WHERE id = v_invite.organization_id;

  RETURN v_org;
END;
$$;

-- 3. Preferencia para mostrar u ocultar el módulo de Medicación en la barra inferior
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS show_medications boolean NOT NULL DEFAULT true;
