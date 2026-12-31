-- Registra en servidor el último editor y la marca temporal de cada evento
-- sin permitir suplantación desde el cliente.
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.track_event_last_editor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.track_event_last_editor() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_events_track_last_editor ON public.events;
CREATE TRIGGER trg_events_track_last_editor
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.track_event_last_editor();
