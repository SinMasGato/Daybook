-- Migración 028: Avisos push de cierre mensual de nómina (día de corte).
-- Idempotente y compatible con migración 019.

ALTER TABLE public.notification_logs
  DROP CONSTRAINT IF EXISTS notification_logs_notification_type_check;

ALTER TABLE public.notification_logs
  ADD CONSTRAINT notification_logs_notification_type_check
  CHECK (notification_type IN (
    'medication',
    'overtime_check',
    'shift_upcoming',
    'shift_upcoming_1h',
    'personal_event',
    'personal_note',
    'payroll_cutoff'
  ));
