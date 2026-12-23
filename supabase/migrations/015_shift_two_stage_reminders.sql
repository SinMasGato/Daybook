-- Migración 015: Avisos previos de turno en dos fases (1h antes y 30m de salida).
-- Idempotente y compatible con migraciones 013 y 014.

ALTER TABLE public.notification_logs
  DROP CONSTRAINT IF EXISTS notification_logs_notification_type_check;

ALTER TABLE public.notification_logs
  ADD CONSTRAINT notification_logs_notification_type_check
  CHECK (notification_type IN (
    'medication',
    'overtime_check',
    'shift_upcoming',
    'shift_upcoming_1h',
    'personal_event'
  ));

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS shift_reminder_1h_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS shift_reminder_30m_enabled boolean NOT NULL DEFAULT true;
