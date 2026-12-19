-- Esquema inicial de Mi Agenda
-- Incluye RLS por usuario, controles anti-IDOR en claves foráneas y aprovisionamiento automático de perfil.

create extension if not exists pgcrypto;

-- 1. Ajustes de usuario
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  timezone text not null default 'Europe/Madrid',
  overtime_reminder_enabled boolean not null default true,
  overtime_reminder_delay_minutes integer not null default 15 check (overtime_reminder_delay_minutes >= 0),
  created_at timestamptz not null default now()
);

-- 2. Calendarios
create table if not exists public.calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  category text not null default 'other' check (category in ('work', 'boxing', 'other')),
  color text not null default '#3B82F6',
  is_visible boolean not null default true,
  created_at timestamptz not null default now()
);

-- 3. Eventos
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  calendar_id uuid not null references public.calendars(id) on delete cascade,
  title text not null,
  notes text,
  start_time timestamptz not null,
  end_time timestamptz not null,
  created_at timestamptz not null default now(),
  constraint valid_event_time_range check (end_time > start_time)
);

-- 4. Horas extras
create table if not exists public.overtime_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid references public.events(id) on delete set null,
  entry_date date not null,
  entry_type text not null check (entry_type in ('earned', 'used')),
  minutes integer not null check (minutes > 0),
  notes text,
  created_at timestamptz not null default now()
);

-- 5. Medicación
create table if not exists public.medications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  dosage text,
  schedule_times text[] not null check (cardinality(schedule_times) > 0),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 6. Registro de tomas de medicación
create table if not exists public.medication_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  medication_id uuid not null references public.medications(id) on delete cascade,
  log_date date not null,
  scheduled_time text not null,
  taken boolean not null default false,
  taken_at timestamptz,
  created_at timestamptz not null default now(),
  constraint unique_med_log_per_slot unique (medication_id, log_date, scheduled_time)
);

-- 7. Suscripciones Web Push
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

-- 8. Registro de notificaciones enviadas (evita duplicados)
create table if not exists public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type in ('medication', 'overtime_check')),
  reference_id uuid not null,
  target_date date not null,
  target_time text not null,
  sent_at timestamptz not null default now(),
  constraint unique_sent_notification unique (user_id, notification_type, reference_id, target_date, target_time)
);

-- Índices
create index if not exists idx_events_user_start on public.events (user_id, start_time);
create index if not exists idx_events_calendar on public.events (calendar_id);
create index if not exists idx_overtime_user_date on public.overtime_entries (user_id, entry_date);
create index if not exists idx_med_logs_user_date on public.medication_logs (user_id, log_date);
create index if not exists idx_push_subs_user on public.push_subscriptions (user_id);

-- RLS habilitado en todas las tablas
alter table public.user_settings enable row level security;
alter table public.calendars enable row level security;
alter table public.events enable row level security;
alter table public.overtime_entries enable row level security;
alter table public.medications enable row level security;
alter table public.medication_logs enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_logs enable row level security;

-- Políticas: user_settings
create policy "user_settings_select_own" on public.user_settings
  for select using ((select auth.uid()) = user_id);
create policy "user_settings_insert_own" on public.user_settings
  for insert with check ((select auth.uid()) = user_id);
create policy "user_settings_update_own" on public.user_settings
  for update using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "user_settings_delete_own" on public.user_settings
  for delete using ((select auth.uid()) = user_id);

-- Políticas: calendars
create policy "calendars_select_own" on public.calendars
  for select using ((select auth.uid()) = user_id);
create policy "calendars_insert_own" on public.calendars
  for insert with check ((select auth.uid()) = user_id);
create policy "calendars_update_own" on public.calendars
  for update using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "calendars_delete_own" on public.calendars
  for delete using ((select auth.uid()) = user_id);

-- Políticas: events (anti-IDOR en calendar_id)
create policy "events_select_own" on public.events
  for select using ((select auth.uid()) = user_id);
create policy "events_insert_own" on public.events
  for insert with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.calendars c
      where c.id = calendar_id
        and c.user_id = (select auth.uid())
    )
  );
create policy "events_update_own" on public.events
  for update using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.calendars c
      where c.id = calendar_id
        and c.user_id = (select auth.uid())
    )
  );
create policy "events_delete_own" on public.events
  for delete using ((select auth.uid()) = user_id);

-- Políticas: overtime_entries (anti-IDOR en event_id opcional)
create policy "overtime_entries_select_own" on public.overtime_entries
  for select using ((select auth.uid()) = user_id);
create policy "overtime_entries_insert_own" on public.overtime_entries
  for insert with check (
    (select auth.uid()) = user_id
    and (
      event_id is null
      or exists (
        select 1
        from public.events e
        where e.id = event_id
          and e.user_id = (select auth.uid())
      )
    )
  );
create policy "overtime_entries_update_own" on public.overtime_entries
  for update using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      event_id is null
      or exists (
        select 1
        from public.events e
        where e.id = event_id
          and e.user_id = (select auth.uid())
      )
    )
  );
create policy "overtime_entries_delete_own" on public.overtime_entries
  for delete using ((select auth.uid()) = user_id);

-- Políticas: medications
create policy "medications_select_own" on public.medications
  for select using ((select auth.uid()) = user_id);
create policy "medications_insert_own" on public.medications
  for insert with check ((select auth.uid()) = user_id);
create policy "medications_update_own" on public.medications
  for update using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "medications_delete_own" on public.medications
  for delete using ((select auth.uid()) = user_id);

-- Políticas: medication_logs (anti-IDOR en medication_id)
create policy "medication_logs_select_own" on public.medication_logs
  for select using ((select auth.uid()) = user_id);
create policy "medication_logs_insert_own" on public.medication_logs
  for insert with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.medications m
      where m.id = medication_id
        and m.user_id = (select auth.uid())
    )
  );
create policy "medication_logs_update_own" on public.medication_logs
  for update using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.medications m
      where m.id = medication_id
        and m.user_id = (select auth.uid())
    )
  );
create policy "medication_logs_delete_own" on public.medication_logs
  for delete using ((select auth.uid()) = user_id);

-- Políticas: push_subscriptions
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select using ((select auth.uid()) = user_id);
create policy "push_subscriptions_insert_own" on public.push_subscriptions
  for insert with check ((select auth.uid()) = user_id);
create policy "push_subscriptions_update_own" on public.push_subscriptions
  for update using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "push_subscriptions_delete_own" on public.push_subscriptions
  for delete using ((select auth.uid()) = user_id);

-- Políticas: notification_logs
create policy "notification_logs_select_own" on public.notification_logs
  for select using ((select auth.uid()) = user_id);
create policy "notification_logs_insert_own" on public.notification_logs
  for insert with check ((select auth.uid()) = user_id);
create policy "notification_logs_update_own" on public.notification_logs
  for update using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "notification_logs_delete_own" on public.notification_logs
  for delete using ((select auth.uid()) = user_id);

-- Trigger de aprovisionamiento para nuevos usuarios
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  insert into public.calendars (user_id, name, category, color)
  values
    (new.id, 'Trabajo', 'work', '#2563EB'),
    (new.id, 'Boxeo', 'boxing', '#DC2626');

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
