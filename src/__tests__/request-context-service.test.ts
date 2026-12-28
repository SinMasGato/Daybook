import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  requestCacheStore,
  mockCreateClient,
  mockRedirect,
  RedirectSignal,
} = vi.hoisted(() => {
  class RedirectSignalError extends Error {
    constructor(public readonly url: string) {
      super(`REDIRECT:${url}`);
    }
  }

  return {
    requestCacheStore: new Map<(...args: unknown[]) => unknown, Map<string, unknown>>(),
    mockCreateClient: vi.fn(),
    mockRedirect: vi.fn((url: string): never => {
      throw new RedirectSignalError(url);
    }),
    RedirectSignal: RedirectSignalError,
  };
});

vi.mock('react', () => ({
  cache: <T extends (...args: unknown[]) => unknown>(fn: T): T => {
    const wrapped = ((...args: unknown[]) => {
      let fnCache = requestCacheStore.get(fn);
      if (!fnCache) {
        fnCache = new Map<string, unknown>();
        requestCacheStore.set(fn, fnCache);
      }
      const key = JSON.stringify(args);
      if (fnCache.has(key)) {
        return fnCache.get(key);
      }
      const result = fn(...args);
      fnCache.set(key, result);
      return result;
    }) as T;
    return wrapped;
  },
}));

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: mockCreateClient,
}));

import {
  getAuthenticatedUser,
  getCurrentUserCalendars,
  getCurrentUserIcalToken,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';

const USER_1_ID = '11111111-1111-4111-8111-111111111111';
const USER_2_ID = '22222222-2222-4222-8222-222222222222';
const ORG_1_ID = '33333333-3333-4333-8333-333333333333';
const CAL_ACTIVE_ID = '44444444-4444-4444-8444-444444444444';
const CAL_TRASHED_ID = '55555555-5555-4555-8555-555555555555';

interface MockScenario {
  user?: { id: string; email?: string } | null;
  settingsRow?: Record<string, unknown> | null;
  missingColsInSettings?: string[];
  settingsErrorCode?: '42703' | 'PGRST204' | null;
  calendarsRows?: Array<Record<string, unknown>>;
  missingDeletedAtInCalendars?: boolean;
  calendarsErrorCode?: '42703' | 'PGRST204' | null;
  memberships?: Array<{ organization_id: string; role: string }>;
  organizations?: Array<Record<string, unknown>>;
}

function createMockSupabase(scenario: MockScenario) {
  const selectCalls: Array<{ table: string; columns: string }> = [];
  const authGetUser = vi.fn(async () => ({
    data: { user: scenario.user ?? null },
    error: null,
  }));

  const client = {
    auth: {
      getUser: authGetUser,
    },
    from(table: string) {
      let selectedCols = '*';
      const filters: Array<{ col: string; val: unknown }> = [];

      const executeQuery = async () => {
        if (table === 'user_settings') {
          const cols = selectedCols.split(',').map((c) => c.trim());
          const missing = scenario.missingColsInSettings ?? [];
          if (cols.some((c) => missing.includes(c))) {
            return {
              data: null,
              error: {
                code: scenario.settingsErrorCode ?? '42703',
                message: 'column does not exist',
              },
            };
          }
          if (!scenario.settingsRow) {
            return { data: null, error: null };
          }
          const projected: Record<string, unknown> = {};
          for (const col of cols) {
            if (col in scenario.settingsRow) {
              projected[col] = scenario.settingsRow[col];
            }
          }
          return { data: projected, error: null };
        }

        if (table === 'calendars') {
          const cols = selectedCols.split(',').map((c) => c.trim());
          if (scenario.missingDeletedAtInCalendars && cols.includes('deleted_at')) {
            return {
              data: null,
              error: {
                code: scenario.calendarsErrorCode ?? 'PGRST204',
                message: 'Could not find the deleted_at column',
              },
            };
          }
          return {
            data: scenario.calendarsRows ?? [],
            error: null,
          };
        }

        if (table === 'memberships') {
          const userFilter = filters.find((f) => f.col === 'user_id')?.val;
          const rows = (scenario.memberships ?? []).map((m) => ({
            ...m,
            user_id: userFilter,
          }));
          return { data: rows, error: null };
        }

        if (table === 'organizations') {
          return { data: scenario.organizations ?? [], error: null };
        }

        return { data: [], error: null };
      };

      const builder = {
        select(cols: string) {
          selectedCols = cols;
          selectCalls.push({ table, columns: cols });
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push({ col, val });
          return builder;
        },
        in(col: string, val: unknown) {
          filters.push({ col, val });
          return builder;
        },
        order() {
          return builder;
        },
        async maybeSingle() {
          return executeQuery();
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?:
            | ((value: Awaited<ReturnType<typeof executeQuery>>) => TResult1 | PromiseLike<TResult1>)
            | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return executeQuery().then(onfulfilled, onrejected);
        },
      };

      return builder;
    },
  };

  return { client, authGetUser, selectCalls };
}

function resetSimulatedRequestCache() {
  requestCacheStore.clear();
}

describe('requestContextService', () => {
  beforeEach(() => {
    resetSimulatedRequestCache();
    mockCreateClient.mockReset();
    mockRedirect.mockClear();
  });

  it('deduplica llamadas dentro de la misma petición mediante React cache', async () => {
    const { client, authGetUser, selectCalls } = createMockSupabase({
      user: { id: USER_1_ID, email: 'ana@daybook.test' },
      settingsRow: {
        user_id: USER_1_ID,
        timezone: 'Europe/Madrid',
        overtime_reminder_enabled: true,
        overtime_reminder_delay_minutes: 15,
        shift_reminder_1h_enabled: true,
        shift_reminder_30m_enabled: true,
        show_medications: true,
        roster_name: 'Ana',
        ical_token: 'secret-ical-token',
        created_at: '2026-01-01T00:00:00.000Z',
      },
      calendarsRows: [
        {
          id: CAL_ACTIVE_ID,
          user_id: USER_1_ID,
          organization_id: null,
          name: 'Personal',
          category: 'other',
          color: '#059669',
          is_visible: true,
          deleted_at: null,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      memberships: [{ organization_id: ORG_1_ID, role: 'owner' }],
      organizations: [{ id: ORG_1_ID, name: 'Bistró', slug: 'bistro', created_by: USER_1_ID, created_at: '2026-01-01T00:00:00.000Z' }],
    });
    mockCreateClient.mockResolvedValue(client);

    await Promise.all([getRequestSupabase(), getRequestSupabase()]);
    await Promise.all([getAuthenticatedUser(), getAuthenticatedUser()]);
    await Promise.all([requireAuthenticatedUser(), requireAuthenticatedUser()]);
    await Promise.all([
      getCurrentUserSettings(USER_1_ID),
      getCurrentUserSettings(USER_1_ID),
    ]);
    await Promise.all([
      getCurrentUserIcalToken(USER_1_ID),
      getCurrentUserIcalToken(USER_1_ID),
    ]);
    await Promise.all([getCurrentUserCalendars(), getCurrentUserCalendars()]);
    await Promise.all([getCurrentUserOrganizations(), getCurrentUserOrganizations()]);

    expect(mockCreateClient).toHaveBeenCalledTimes(1);
    // Una vez en getAuthenticatedUser y una dentro de listUserOrganizations
    expect(authGetUser).toHaveBeenCalledTimes(2);
    expect(selectCalls.filter((c) => c.table === 'user_settings')).toHaveLength(2);
    expect(selectCalls.filter((c) => c.table === 'calendars')).toHaveLength(1);
    expect(selectCalls.filter((c) => c.table === 'memberships')).toHaveLength(1);
  });

  it('aísla datos entre peticiones al limpiar la caché simulada', async () => {
    const req1 = createMockSupabase({
      user: { id: USER_1_ID, email: 'u1@daybook.test' },
      settingsRow: {
        user_id: USER_1_ID,
        timezone: 'Europe/Madrid',
        overtime_reminder_enabled: true,
        overtime_reminder_delay_minutes: 15,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    });
    const req2 = createMockSupabase({
      user: { id: USER_2_ID, email: 'u2@daybook.test' },
      settingsRow: {
        user_id: USER_2_ID,
        timezone: 'Atlantic/Canary',
        overtime_reminder_enabled: false,
        overtime_reminder_delay_minutes: 30,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    });

    mockCreateClient.mockResolvedValueOnce(req1.client).mockResolvedValueOnce(req2.client);

    const user1 = await getAuthenticatedUser();
    const settings1 = await getCurrentUserSettings(USER_1_ID);
    expect(user1?.id).toBe(USER_1_ID);
    expect(settings1?.timezone).toBe('Europe/Madrid');

    resetSimulatedRequestCache();

    const user2 = await getAuthenticatedUser();
    const settings2 = await getCurrentUserSettings(USER_2_ID);
    const crossUserInReq2 = await getCurrentUserSettings(USER_1_ID);

    expect(user2?.id).toBe(USER_2_ID);
    expect(settings2?.timezone).toBe('Atlantic/Canary');
    expect(crossUserInReq2).toBeNull();
    expect(mockCreateClient).toHaveBeenCalledTimes(2);
  });

  it('distingue getAuthenticatedUser (null sin redirección) de requireAuthenticatedUser (redirect /login)', async () => {
    const anonDb = createMockSupabase({ user: null });
    mockCreateClient.mockResolvedValue(anonDb.client);

    const user = await getAuthenticatedUser();
    expect(user).toBeNull();
    expect(mockRedirect).not.toHaveBeenCalled();

    await expect(requireAuthenticatedUser()).rejects.toThrow(RedirectSignal);
    expect(mockRedirect).toHaveBeenCalledWith('/login');

    resetSimulatedRequestCache();
    const authDb = createMockSupabase({ user: { id: USER_1_ID, email: 'ok@daybook.test' } });
    mockCreateClient.mockResolvedValue(authDb.client);
    const requiredUser = await requireAuthenticatedUser();
    expect(requiredUser.id).toBe(USER_1_ID);
  });

  it('excluye estrictamente ical_token en getCurrentUserSettings y lo restringe a getCurrentUserIcalToken', async () => {
    const { client, selectCalls } = createMockSupabase({
      user: { id: USER_1_ID },
      settingsRow: {
        user_id: USER_1_ID,
        timezone: 'Europe/Madrid',
        overtime_reminder_enabled: true,
        overtime_reminder_delay_minutes: 15,
        shift_reminder_1h_enabled: true,
        shift_reminder_30m_enabled: false,
        show_medications: true,
        roster_name: 'Carlos',
        ical_token: 'super-secret-ical-token-xyz',
        created_at: '2026-01-01T00:00:00.000Z',
      },
    });
    mockCreateClient.mockResolvedValue(client);

    const settings = await getCurrentUserSettings(USER_1_ID);
    expect(settings).not.toBeNull();
    expect(settings).not.toHaveProperty('ical_token');
    expect(settings?.roster_name).toBe('Carlos');

    const settingsSelect = selectCalls.find(
      (c) => c.table === 'user_settings' && c.columns.includes('timezone'),
    );
    expect(settingsSelect?.columns).not.toContain('ical_token');

    const token = await getCurrentUserIcalToken(USER_1_ID);
    expect(token).toBe('super-secret-ical-token-xyz');

    const tokenSelect = selectCalls.find(
      (c) => c.table === 'user_settings' && c.columns === 'ical_token',
    );
    expect(tokenSelect).toBeDefined();
  });

  it('aplica fallback progresivo 42703/PGRST204 en settings y calendarios separando papelera', async () => {
    // Escenario A: faltan cols 015 en user_settings (42703) y deleted_at en calendars (PGRST204)
    const dbA = createMockSupabase({
      user: { id: USER_1_ID },
      missingColsInSettings: ['shift_reminder_1h_enabled', 'shift_reminder_30m_enabled'],
      settingsErrorCode: '42703',
      settingsRow: {
        user_id: USER_1_ID,
        timezone: 'Europe/Madrid',
        overtime_reminder_enabled: true,
        overtime_reminder_delay_minutes: 20,
        show_medications: false,
        roster_name: 'Lucía',
        created_at: '2026-01-01T00:00:00.000Z',
      },
      missingDeletedAtInCalendars: true,
      calendarsErrorCode: 'PGRST204',
      calendarsRows: [
        {
          id: CAL_ACTIVE_ID,
          user_id: USER_1_ID,
          organization_id: null,
          name: 'Trabajo',
          category: 'work',
          color: '#1E3A8A',
          is_visible: true,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    mockCreateClient.mockResolvedValueOnce(dbA.client);

    const midSettings = await getCurrentUserSettings(USER_1_ID);
    expect(midSettings?.show_medications).toBe(false);
    expect(midSettings?.roster_name).toBe('Lucía');
    expect(dbA.selectCalls.filter((c) => c.table === 'user_settings')).toHaveLength(4);

    const calFallback = await getCurrentUserCalendars();
    expect(calFallback.calendars).toHaveLength(1);
    expect(calFallback.trashedIds.size).toBe(0);
    expect(dbA.selectCalls.filter((c) => c.table === 'calendars')).toHaveLength(2);

    // Escenario B: faltan cols 014+015 (fallback hasta base) y deleted_at presente con papelera
    resetSimulatedRequestCache();
    const dbB = createMockSupabase({
      user: { id: USER_1_ID },
      missingColsInSettings: [
        'shift_reminder_1h_enabled',
        'shift_reminder_30m_enabled',
        'show_medications',
        'roster_name',
      ],
      settingsErrorCode: 'PGRST204',
      settingsRow: {
        user_id: USER_1_ID,
        timezone: 'Europe/London',
        overtime_reminder_enabled: false,
        overtime_reminder_delay_minutes: 10,
        created_at: '2026-01-01T00:00:00.000Z',
      },
      calendarsRows: [
        {
          id: CAL_ACTIVE_ID,
          user_id: USER_1_ID,
          organization_id: null,
          name: 'Activo',
          category: 'other',
          color: '#059669',
          is_visible: true,
          deleted_at: null,
          created_at: '2026-01-01T00:00:00.000Z',
        },
        {
          id: CAL_TRASHED_ID,
          user_id: USER_1_ID,
          organization_id: ORG_1_ID,
          name: 'Borrado',
          category: 'work',
          color: '#DC2626',
          is_visible: true,
          deleted_at: '2026-02-01T00:00:00.000Z',
          created_at: '2026-01-02T00:00:00.000Z',
        },
      ],
    });
    mockCreateClient.mockResolvedValueOnce(dbB.client);

    const baseSettings = await getCurrentUserSettings(USER_1_ID);
    expect(baseSettings?.timezone).toBe('Europe/London');
    expect(dbB.selectCalls.filter((c) => c.table === 'user_settings')).toHaveLength(5);

    const calSplit = await getCurrentUserCalendars();
    expect(calSplit.calendars.map((c) => c.id)).toEqual([CAL_ACTIVE_ID]);
    expect(calSplit.trashedIds.has(CAL_TRASHED_ID)).toBe(true);
    expect(calSplit.trashedIds.has(CAL_ACTIVE_ID)).toBe(false);
  });

  it('aplica guardia BOLA/IDOR ante UUID inválido o distinto al usuario autenticado', async () => {
    const { client, selectCalls } = createMockSupabase({
      user: { id: USER_1_ID },
      settingsRow: {
        user_id: USER_2_ID,
        timezone: 'Europe/Madrid',
        ical_token: 'other-user-secret',
      },
    });
    mockCreateClient.mockResolvedValue(client);

    expect(await getCurrentUserSettings('not-a-uuid')).toBeNull();
    expect(await getCurrentUserSettings(USER_2_ID)).toBeNull();
    expect(await getCurrentUserIcalToken('not-a-uuid')).toBeNull();
    expect(await getCurrentUserIcalToken(USER_2_ID)).toBeNull();

    // Fail-closed antes de consultar user_settings
    expect(selectCalls.filter((c) => c.table === 'user_settings')).toHaveLength(0);
  });

  it('aplica fallback pre-024 cuando faltan payroll_cutoff_day u overtime_hourly_rate_cents', async () => {
    const { client, selectCalls } = createMockSupabase({
      user: { id: USER_1_ID },
      missingColsInSettings: ['payroll_cutoff_day', 'overtime_hourly_rate_cents'],
      settingsErrorCode: 'PGRST204',
      settingsRow: {
        user_id: USER_1_ID,
        timezone: 'Europe/Madrid',
        overtime_reminder_enabled: true,
        overtime_reminder_delay_minutes: 15,
        shift_reminder_1h_enabled: true,
        shift_reminder_30m_enabled: true,
        push_discrete_mode: false,
        show_medications: true,
        roster_name: 'Elena',
        created_at: '2026-01-01T00:00:00.000Z',
      },
    });
    mockCreateClient.mockResolvedValue(client);

    const settings = await getCurrentUserSettings(USER_1_ID);
    expect(settings?.roster_name).toBe('Elena');
    expect(settings).not.toHaveProperty('ical_token');
    expect(selectCalls.filter((c) => c.table === 'user_settings')).toHaveLength(2);
  });
});
