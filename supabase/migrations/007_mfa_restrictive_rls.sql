-- Migración 007: Candado RLS AS RESTRICTIVE para exigir nivel MFA (aal2)
-- Siempre que el usuario tenga al menos un factor verificado en auth.mfa_factors,
-- PostgreSQL rechaza cualquier lectura o escritura si el JWT solo tiene nivel aal1.
-- Usa función SECURITY DEFINER para leer auth.mfa_factors sin error 42501 en rol authenticated.

CREATE OR REPLACE FUNCTION public.check_mfa_aal()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
STABLE
AS $$
  SELECT
    CASE
      WHEN auth.uid() IS NULL THEN false
      ELSE array[coalesce((SELECT auth.jwt()->>'aal'), 'aal1')] <@ (
        SELECT CASE
          WHEN count(id) > 0 THEN array['aal2']
          ELSE array['aal1', 'aal2']
        END
        FROM auth.mfa_factors
        WHERE user_id = auth.uid()
          AND status = 'verified'
      )
    END;
$$;

REVOKE ALL ON FUNCTION public.check_mfa_aal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_mfa_aal() TO authenticated;

-- 1. Tablas operativas y multi-tenant
DROP POLICY IF EXISTS "require_mfa_aal2" ON public.overtime_entries;
CREATE POLICY "require_mfa_aal2"
  ON public.overtime_entries
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.events;
CREATE POLICY "require_mfa_aal2"
  ON public.events
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.calendars;
CREATE POLICY "require_mfa_aal2"
  ON public.calendars
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.organizations;
CREATE POLICY "require_mfa_aal2"
  ON public.organizations
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.memberships;
CREATE POLICY "require_mfa_aal2"
  ON public.memberships
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

DROP POLICY IF EXISTS "require_mfa_aal2" ON public.organization_invites;
CREATE POLICY "require_mfa_aal2"
  ON public.organization_invites
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (public.check_mfa_aal())
  WITH CHECK (public.check_mfa_aal());

-- 2. Auditoría (solo si la migración 005 ya está aplicada)
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.audit_logs;
    CREATE POLICY "require_mfa_aal2"
      ON public.audit_logs
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;
END
$$;
