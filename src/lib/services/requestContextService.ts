import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import {
  ACTIVE_ORG_COOKIE_NAME,
  isMissingSchemaError,
  listUserOrganizations,
  resolveActiveOrganization,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import type { Result } from '@/lib/types/result';
import type { Database } from '@/types/database';

export type CalendarRow = Database['public']['Tables']['calendars']['Row'];
export type SafeUserSettings = Omit<
  Database['public']['Tables']['user_settings']['Row'],
  'ical_token'
>;

export interface UserCalendarsContext {
  calendars: ReadonlyArray<CalendarRow>;
  trashedIds: ReadonlySet<string>;
}

const userIdSchema = z.string().uuid();

const SAFE_SETTINGS_FULL_COLUMNS =
  'user_id, timezone, overtime_reminder_enabled, overtime_reminder_delay_minutes, shift_reminder_1h_enabled, shift_reminder_30m_enabled, push_discrete_mode, show_medications, roster_name, payroll_cutoff_day, overtime_hourly_rate_cents, created_at';
const SAFE_SETTINGS_PRE_024_COLUMNS =
  'user_id, timezone, overtime_reminder_enabled, overtime_reminder_delay_minutes, shift_reminder_1h_enabled, shift_reminder_30m_enabled, push_discrete_mode, show_medications, roster_name, created_at';
const SAFE_SETTINGS_PRE_022_COLUMNS =
  'user_id, timezone, overtime_reminder_enabled, overtime_reminder_delay_minutes, shift_reminder_1h_enabled, shift_reminder_30m_enabled, show_medications, roster_name, created_at';
const SAFE_SETTINGS_MID_COLUMNS =
  'user_id, timezone, overtime_reminder_enabled, overtime_reminder_delay_minutes, show_medications, roster_name, created_at';
const SAFE_SETTINGS_BASE_COLUMNS =
  'user_id, timezone, overtime_reminder_enabled, overtime_reminder_delay_minutes, created_at';

const CALENDARS_FULL_COLUMNS =
  'id, user_id, organization_id, name, category, color, is_visible, deleted_at, created_at';
const CALENDARS_BASE_COLUMNS =
  'id, user_id, organization_id, name, category, color, is_visible, created_at';

function sanitizeSafeSettings(row: unknown): SafeUserSettings | null {
  if (!row || typeof row !== 'object') return null;
  if ('ical_token' in row) {
    const copy = { ...(row as Record<string, unknown>) };
    delete copy.ical_token;
    return copy as unknown as SafeUserSettings;
  }
  return row as SafeUserSettings;
}

/**
 * Cliente Supabase memorizado por petición SSR mediante React `cache`.
 */
export const getRequestSupabase = cache(async () => createClient());

/**
 * Devuelve el usuario autenticado de la petición actual o `null` si no hay sesión válida.
 */
export const getAuthenticatedUser = cache(async (): Promise<User | null> => {
  const supabase = await getRequestSupabase();
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
});

/**
 * Exige un usuario autenticado para rutas protegidas; redirige a `/login` en caso contrario.
 */
export const requireAuthenticatedUser = cache(async (): Promise<User> => {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect('/login');
  }
  return user;
});

/**
 * Obtiene la configuración segura del usuario autenticado (excluyendo siempre `ical_token`),
 * con guardia anti-IDOR y fallback progresivo ante columnas de migraciones pendientes.
 */
export const getCurrentUserSettings = cache(
  async (userId: string): Promise<SafeUserSettings | null> => {
    const parsed = userIdSchema.safeParse(userId);
    if (!parsed.success) return null;

    const authUser = await getAuthenticatedUser();
    if (!authUser || authUser.id !== parsed.data) {
      return null;
    }

    const supabase = await getRequestSupabase();
    const projections = [
      SAFE_SETTINGS_FULL_COLUMNS,
      SAFE_SETTINGS_PRE_024_COLUMNS,
      SAFE_SETTINGS_PRE_022_COLUMNS,
      SAFE_SETTINGS_MID_COLUMNS,
      SAFE_SETTINGS_BASE_COLUMNS,
    ];

    for (const columns of projections) {
      const { data, error } = await supabase
        .from('user_settings')
        .select(columns)
        .eq('user_id', parsed.data)
        .maybeSingle();

      if (!error) {
        return sanitizeSafeSettings(data);
      }

      if (!isMissingSchemaError(error)) {
        return null;
      }
    }

    return null;
  },
);

/**
 * Obtiene exclusivamente el `ical_token` del usuario autenticado (uso restringido a Ajustes).
 */
export const getCurrentUserIcalToken = cache(async (userId: string): Promise<string | null> => {
  const parsed = userIdSchema.safeParse(userId);
  if (!parsed.success) return null;

  const authUser = await getAuthenticatedUser();
  if (!authUser || authUser.id !== parsed.data) {
    return null;
  }

  const supabase = await getRequestSupabase();
  const { data, error } = await supabase
    .from('user_settings')
    .select('ical_token')
    .eq('user_id', parsed.data)
    .maybeSingle();

  if (error) {
    return null;
  }

  return data?.ical_token ?? null;
});

/**
 * Lista las organizaciones y roles del usuario autenticado memorizados por petición.
 */
export const getCurrentUserOrganizations = cache(
  async (): Promise<Result<ReadonlyArray<OrganizationWithRole>>> => {
    const supabase = await getRequestSupabase();
    return listUserOrganizations(supabase).catch(() => ({
      ok: false as const,
      error: 'No se pudieron cargar las organizaciones.',
    }));
  },
);

/**
 * Carga los calendarios visibles para el usuario separando los activos de los eliminados (`deleted_at`).
 */
export const getCurrentUserCalendars = cache(async (): Promise<UserCalendarsContext> => {
  const user = await getAuthenticatedUser();
  if (!user) {
    return { calendars: [], trashedIds: new Set<string>() };
  }

  const supabase = await getRequestSupabase();
  let rows: CalendarRow[] = [];

  const fullRes = await supabase
    .from('calendars')
    .select(CALENDARS_FULL_COLUMNS)
    .order('created_at', { ascending: true });

  if (fullRes.error && isMissingSchemaError(fullRes.error)) {
    const baseRes = await supabase
      .from('calendars')
      .select(CALENDARS_BASE_COLUMNS)
      .order('created_at', { ascending: true });

    if (!baseRes.error && baseRes.data) {
      rows = baseRes.data as CalendarRow[];
    }
  } else if (!fullRes.error && fullRes.data) {
    rows = fullRes.data as CalendarRow[];
  }

  const activeCalendars: CalendarRow[] = [];
  const trashedIds = new Set<string>();
  for (const cal of rows) {
    if (cal.deleted_at) {
      trashedIds.add(cal.id);
    } else {
      activeCalendars.push(cal);
    }
  }

  return { calendars: activeCalendars, trashedIds };
});

/**
 * Devuelve la organización activa del usuario autenticado leyendo la cookie HTTP-only
 * `daybook_active_org` con guardia anti-IDOR (cae a la primera membresía si no coincide).
 */
export const getCurrentUserActiveOrganization = cache(
  async (): Promise<OrganizationWithRole | null> => {
    const cookieStore = await cookies();
    const preferredOrgId = cookieStore.get(ACTIVE_ORG_COOKIE_NAME)?.value ?? null;
    const orgsResult = await getCurrentUserOrganizations();
    if (!orgsResult.ok) return null;
    return resolveActiveOrganization(orgsResult.data, preferredOrgId);
  },
);
