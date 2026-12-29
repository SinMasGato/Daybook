-- Migración 029: Pausa de comida (break_minutes) en plantillas de turno y eventos.
-- Expand & Contract: columna anulable/con DEFAULT 0 para despliegue sin caídas.

ALTER TABLE public.shift_templates
  ADD COLUMN IF NOT EXISTS break_minutes integer NOT NULL DEFAULT 0;

ALTER TABLE public.shift_templates
  DROP CONSTRAINT IF EXISTS shift_templates_break_minutes_check;

ALTER TABLE public.shift_templates
  ADD CONSTRAINT shift_templates_break_minutes_check
  CHECK (break_minutes >= 0 AND break_minutes <= 240);

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS break_minutes integer NOT NULL DEFAULT 0;

ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_break_minutes_check;

ALTER TABLE public.events
  ADD CONSTRAINT events_break_minutes_check
  CHECK (break_minutes >= 0 AND break_minutes <= 240);
