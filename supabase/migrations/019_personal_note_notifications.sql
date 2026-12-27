-- Migración 019: Avisos matutinos de apuntes personales (citas y recordatorios).
-- Idempotente y compatible con migraciones 013, 014 y 015.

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
    'personal_note'
  ));
