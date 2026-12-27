-- Migración 017: Endurecimiento MFA (aal2) para medicación privada y ajustes de usuario.
-- Idempotente y compatible con entornos donde 007 aún no se haya aplicado.
-- No afecta a usuarios sin 2FA activo; si el usuario tiene 2FA verificado, exige aal2.

DO $$
BEGIN
  IF to_regprocedure('public.check_mfa_aal()') IS NULL THEN
    RETURN;
  END IF;

  IF to_regclass('public.medications') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.medications;
    CREATE POLICY "require_mfa_aal2"
      ON public.medications
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;

  IF to_regclass('public.medication_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.medication_logs;
    CREATE POLICY "require_mfa_aal2"
      ON public.medication_logs
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;

  IF to_regclass('public.user_settings') IS NOT NULL THEN
    DROP POLICY IF EXISTS "require_mfa_aal2" ON public.user_settings;
    CREATE POLICY "require_mfa_aal2"
      ON public.user_settings
      AS RESTRICTIVE
      FOR ALL
      TO authenticated
      USING (public.check_mfa_aal())
      WITH CHECK (public.check_mfa_aal());
  END IF;
END
$$;
