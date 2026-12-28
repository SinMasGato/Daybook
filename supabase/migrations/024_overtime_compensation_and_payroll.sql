-- Migración 024: Modo de compensación en horas extras, verificación en nómina
-- y configuración privada de día de corte / tarifa orientativa en user_settings.
-- Script idempotente; opera solo con ALTER TABLE sobre tablas con RLS habilitado.

ALTER TABLE public.overtime_entries
  ADD COLUMN IF NOT EXISTS compensation_mode text NOT NULL DEFAULT 'time_off'
    CHECK (compensation_mode IN ('time_off', 'paid')),
  ADD COLUMN IF NOT EXISTS payroll_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payroll_verified_at timestamptz;

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS payroll_cutoff_day integer NOT NULL DEFAULT 1
    CHECK (payroll_cutoff_day BETWEEN 1 AND 28),
  ADD COLUMN IF NOT EXISTS overtime_hourly_rate_cents integer
    CHECK (
      overtime_hourly_rate_cents IS NULL
      OR (overtime_hourly_rate_cents >= 0 AND overtime_hourly_rate_cents <= 1000000)
    );
