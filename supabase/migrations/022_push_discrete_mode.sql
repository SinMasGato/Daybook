-- Migración 022: Modo discreto en notificaciones Push para pantalla bloqueada (Zero-PII).
-- Idempotente y compatible con RLS existente en public.user_settings.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS push_discrete_mode boolean NOT NULL DEFAULT false;
