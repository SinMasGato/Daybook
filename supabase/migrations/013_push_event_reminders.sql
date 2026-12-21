-- Migración 013: Ampliar tipos de notificación push para turnos próximos y eventos personales.
-- Idempotente y segura para re-ejecución.

ALTER TABLE public.notification_logs
  DROP CONSTRAINT IF EXISTS notification_logs_notification_type_check;

ALTER TABLE public.notification_logs
  ADD CONSTRAINT notification_logs_notification_type_check
  CHECK (notification_type IN ('medication', 'overtime_check', 'shift_upcoming', 'personal_event'));
