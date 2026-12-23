import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateDiagnosticChecks,
  isValidIanaTimezone,
  type LocalPushCapabilities,
  type PushDiagnosticResponse,
} from '../lib/push/diagnostic';

const USER_UUID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_UUID = '22222222-2222-4222-8222-222222222222';
const ORG_UUID = '33333333-3333-4333-8333-333333333333';
const CAL_WORK_UUID = '44444444-4444-4444-8444-444444444444';
const CAL_ORG_UUID = '55555555-5555-4555-8555-555555555555';
const OTHER_EMP_UUID = '66666666-6666-4666-8666-666666666666';
const EVENT_OTHER_EMP_UUID = '77777777-7777-4777-8777-777777777777';
const EVENT_SUBSTRING_UUID = '88888888-8888-4888-8888-888888888888';
const EVENT_PAST_UUID = '99999999-9999-4999-8999-999999999999';
const EVENT_FAR_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EVENT_VALID_NEAR_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const EVENT_VALID_LATER_UUID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const SECRET_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/secret-device-token-1';
const SECRET_P256DH = 'secret-p256dh-key-value';
const SECRET_AUTH = 'secret-auth-key-value';
const SECRET_ICAL_TOKEN = 'secret-ical-token-abcdef';
const SECRET_VAPID_PRIVATE = 'secret-vapid-private-key-xyz';

interface MockDbConfig {
  user?: { id: string; email?: string } | null;
  authError?: unknown;
  rateLimitResult?: { data: unknown; error: unknown } | 'throw';
  subscriptions?: Array<Record<string, unknown>>;
  userSettings?: Record<string, unknown> | null;
  missingShiftColumnsErrorCode?: '42703' | 'PGRST204' | null;
  missingRosterColumnErrorCode?: '42703' | 'PGRST204' | null;
  calendars?: Array<Record<string, unknown>>;
  memberships?: Array<Record<string, unknown>>;
  employees?: Array<Record<string, unknown>>;
  events?: Array<Record<string, unknown>>;
}

function createMockSupabase(config: MockDbConfig) {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    push_subscriptions: config.subscriptions ?? [],
    calendars: config.calendars ?? [],
    memberships: config.memberships ?? [],
    employees: config.employees ?? [],
    events: config.events ?? [],
  };

  return {
    auth: {
      async getUser() {
        return {
          data: { user: config.user ?? null },
          error: config.authError ?? null,
        };
      },
    },
    async rpc(name: string) {
      if (name === 'check_rate_limit') {
        if (config.rateLimitResult === 'throw') {
          throw new Error('RPC unavailable');
        }
        return config.rateLimitResult ?? { data: true, error: null };
      }
      return { data: null, error: null };
    },
    from(table: string) {
      let selectedCols = '*';
      const predicates: Array<(row: Record<string, unknown>) => boolean> = [];

      const applyFilters = () => {
        const rows = tables[table] ?? [];
        return rows.filter((row) => predicates.every((fn) => fn(row)));
      };

      const builder: Record<string, unknown> = {
        select(cols: string) {
          selectedCols = cols;
          return builder;
        },
        eq(col: string, val: unknown) {
          predicates.push((row) => row[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          const allowed = new Set(vals);
          predicates.push((row) => allowed.has(row[col]));
          return builder;
        },
        is(col: string, val: unknown) {
          predicates.push((row) => (row[col] ?? null) === val);
          return builder;
        },
        gte(col: string, val: string) {
          predicates.push((row) => String(row[col] ?? '') >= val);
          return builder;
        },
        lte(col: string, val: string) {
          predicates.push((row) => String(row[col] ?? '') <= val);
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        async maybeSingle() {
          if (table === 'user_settings') {
            if (
              config.missingShiftColumnsErrorCode &&
              selectedCols.includes('shift_reminder_1h_enabled')
            ) {
              return { data: null, error: { code: config.missingShiftColumnsErrorCode } };
            }
            if (config.missingRosterColumnErrorCode && selectedCols.includes('roster_name')) {
              return { data: null, error: { code: config.missingRosterColumnErrorCode } };
            }
            return { data: config.userSettings ?? null, error: null };
          }
          const rows = applyFilters();
          return { data: rows[0] ?? null, error: null };
        },
        then(resolve: (val: { data: Array<Record<string, unknown>>; error: null }) => void) {
          return Promise.resolve({ data: applyFilters(), error: null }).then(resolve);
        },
      };

      return builder;
    },
  };
}

describe('POST /api/push/diagnostic', () => {
  const createClientMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T10:00:00.000Z'));
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'vapid-public-test';
    process.env.VAPID_PRIVATE_KEY = SECRET_VAPID_PRIVATE;
    createClientMock.mockReset();

    vi.doMock('@/lib/supabase/server', () => ({
      createClient: createClientMock,
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('@/lib/supabase/server');
  });

  async function callDiagnostic(body: string | Record<string, unknown>, dbConfig: MockDbConfig) {
    createClientMock.mockResolvedValue(createMockSupabase(dbConfig));
    const { POST } = await import('../app/api/push/diagnostic/route');
    const rawBody = typeof body === 'string' ? body : JSON.stringify(body);
    return POST(
      new Request('http://localhost/api/push/diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: rawBody,
      }),
    );
  }

  it('devuelve 401 si no hay sesión autenticada', async () => {
    const res = await callDiagnostic({}, { user: null });
    expect(res.status).toBe(401);
  });

  it('devuelve 429 cuando el rate limit rechaza la petición y aplica fail-open si la RPC falla', async () => {
    const limitedRes = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        rateLimitResult: { data: false, error: null },
      },
    );
    expect(limitedRes.status).toBe(429);

    const failOpenErrorRes = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        rateLimitResult: { data: null, error: { code: '42883' } },
      },
    );
    expect(failOpenErrorRes.status).toBe(200);

    const failOpenThrowRes = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        rateLimitResult: 'throw',
      },
    );
    expect(failOpenThrowRes.status).toBe(200);
  });

  it('devuelve 400 ante JSON inválido, campo extra userId y endpoints SSRF o >2048 chars', async () => {
    const baseDb: MockDbConfig = { user: { id: USER_UUID } };

    const invalidJsonRes = await callDiagnostic('{invalid-json', baseDb);
    expect(invalidJsonRes.status).toBe(400);

    const extraFieldRes = await callDiagnostic({ userId: OTHER_USER_UUID }, baseDb);
    expect(extraFieldRes.status).toBe(400);

    const ssrfUrls = [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://localhost/push',
      'https://127.0.0.1/push',
      'https://169.254.169.254/latest/meta-data',
      `https://fcm.googleapis.com/${'a'.repeat(2040)}`,
    ];

    for (const badUrl of ssrfUrls) {
      const res = await callDiagnostic({ currentEndpoint: badUrl }, baseDb);
      expect(res.status).toBe(400);
    }
  });

  it('devuelve 200 con {} y { currentEndpoint }, Cache-Control no-store y cero fugas de secretos o UUIDs', async () => {
    const dbConfig: MockDbConfig = {
      user: { id: USER_UUID, email: 'naye@example.com' },
      subscriptions: [
        {
          id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          user_id: USER_UUID,
          endpoint: SECRET_ENDPOINT,
          p256dh: SECRET_P256DH,
          auth: SECRET_AUTH,
        },
      ],
      userSettings: {
        user_id: USER_UUID,
        timezone: 'Europe/Madrid',
        roster_name: 'Ana',
        ical_token: SECRET_ICAL_TOKEN,
        overtime_reminder_enabled: true,
        shift_reminder_1h_enabled: true,
        shift_reminder_30m_enabled: false,
      },
      calendars: [
        {
          id: CAL_WORK_UUID,
          user_id: USER_UUID,
          category: 'work',
          deleted_at: null,
        },
      ],
      memberships: [
        {
          organization_id: ORG_UUID,
          user_id: USER_UUID,
          status: 'active',
        },
      ],
      employees: [
        {
          id: OTHER_EMP_UUID,
          organization_id: ORG_UUID,
          user_id: OTHER_USER_UUID,
          is_active: true,
          full_name: 'Carlos',
        },
      ],
      events: [
        {
          id: EVENT_VALID_NEAR_UUID,
          title: 'Turno Ana · Mañana',
          start_time: '2026-12-24T08:00:00.000Z',
          end_time: '2026-12-24T16:00:00.000Z',
          user_id: OTHER_USER_UUID,
          organization_id: ORG_UUID,
          calendar_id: CAL_ORG_UUID,
          employee_id: null,
        },
      ],
    };

    const resWithoutEndpoint = await callDiagnostic({}, dbConfig);
    expect(resWithoutEndpoint.status).toBe(200);
    expect(resWithoutEndpoint.headers.get('cache-control')).toBe('no-store');
    const jsonWithout = (await resWithoutEndpoint.json()) as PushDiagnosticResponse;
    expect(jsonWithout.device).toEqual({
      currentDeviceRegistered: false,
      totalSubscriptions: 1,
    });

    const resWithEndpoint = await callDiagnostic({ currentEndpoint: SECRET_ENDPOINT }, dbConfig);
    expect(resWithEndpoint.status).toBe(200);
    expect(resWithEndpoint.headers.get('cache-control')).toBe('no-store');
    const jsonWith = (await resWithEndpoint.json()) as PushDiagnosticResponse;

    expect(jsonWith).toEqual({
      vapidConfigured: true,
      device: {
        currentDeviceRegistered: true,
        totalSubscriptions: 1,
      },
      schema: {
        shiftReminderSchemaReady: true,
      },
      preferences: {
        timezone: 'Europe/Madrid',
        timezoneValid: true,
        shift1hEnabled: true,
        shift30mEnabled: false,
        overtimeEnabled: true,
      },
      roster: {
        rosterNameConfigured: true,
        hasLinkedEmployee: false,
        rosterEmployeeMatched: false,
        hasOwnWorkCalendar: true,
        activeOrganizationCount: 1,
      },
      nextShift: {
        title: 'Turno Ana · Mañana',
        startTime: '2026-12-24T08:00:00.000Z',
        endTime: '2026-12-24T16:00:00.000Z',
        localDate: '2026-12-24',
        localStartTime: '09:00',
        localEndTime: '17:00',
      },
    });

    const serialized = JSON.stringify(jsonWith);
    expect(serialized).not.toContain(SECRET_ENDPOINT);
    expect(serialized).not.toContain(SECRET_P256DH);
    expect(serialized).not.toContain(SECRET_AUTH);
    expect(serialized).not.toContain(SECRET_ICAL_TOKEN);
    expect(serialized).not.toContain(SECRET_VAPID_PRIVATE);
    expect(serialized).not.toContain('endpoint');
    expect(serialized).not.toContain('p256dh');
    expect(serialized).not.toContain('ical_token');
    expect(serialized).not.toContain('42703');
    expect(serialized).not.toContain('PGRST204');
    expect(serialized).not.toContain('naye@example.com');
    expect(serialized).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
  });

  it('aplica fallback de esquema (shiftReminderSchemaReady: false) ante 42703 y PGRST204', async () => {
    const res42703 = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        missingShiftColumnsErrorCode: '42703',
        userSettings: {
          timezone: 'Europe/Madrid',
          roster_name: 'Naye',
          overtime_reminder_enabled: false,
        },
      },
    );
    expect(res42703.status).toBe(200);
    const json42703 = (await res42703.json()) as PushDiagnosticResponse;
    expect(json42703.schema.shiftReminderSchemaReady).toBe(false);
    expect(json42703.preferences.shift1hEnabled).toBe(true);
    expect(json42703.preferences.shift30mEnabled).toBe(true);
    expect(json42703.preferences.overtimeEnabled).toBe(false);
    expect(json42703.roster.rosterNameConfigured).toBe(true);
    expect(JSON.stringify(json42703)).not.toContain('42703');

    const resPgrst204 = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        missingShiftColumnsErrorCode: 'PGRST204',
        missingRosterColumnErrorCode: 'PGRST204',
        userSettings: {
          timezone: 'Europe/Madrid',
          overtime_reminder_enabled: true,
        },
      },
    );
    expect(resPgrst204.status).toBe(200);
    const jsonPgrst204 = (await resPgrst204.json()) as PushDiagnosticResponse;
    expect(jsonPgrst204.schema.shiftReminderSchemaReady).toBe(false);
    expect(jsonPgrst204.roster.rosterNameConfigured).toBe(false);
    expect(JSON.stringify(jsonPgrst204)).not.toContain('PGRST204');
  });

  it('marca timezoneValid: false sin fallar si la zona horaria guardada es inválida', async () => {
    const res = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        userSettings: {
          timezone: 'Mars/Olympus',
          roster_name: null,
          overtime_reminder_enabled: true,
          shift_reminder_1h_enabled: true,
          shift_reminder_30m_enabled: true,
        },
        calendars: [{ id: CAL_WORK_UUID, user_id: USER_UUID, category: 'work', deleted_at: null }],
        events: [
          {
            id: EVENT_VALID_NEAR_UUID,
            title: 'Turno propio',
            start_time: '2026-12-23T14:00:00.000Z',
            end_time: '2026-12-23T22:00:00.000Z',
            user_id: USER_UUID,
            organization_id: null,
            calendar_id: CAL_WORK_UUID,
            employee_id: null,
          },
        ],
      },
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as PushDiagnosticResponse;
    expect(json.preferences.timezone).toBe('Mars/Olympus');
    expect(json.preferences.timezoneValid).toBe(false);
    expect(json.nextShift?.title).toBe('Turno propio');
    expect(json.nextShift?.localStartTime).toBe('15:00');
  });

  it('aplica aislamiento anti-IDOR frente a otros empleados, evita falsos positivos de roster_name y respeta ventana [now, now+7d]', async () => {
    const res = await callDiagnostic(
      {},
      {
        user: { id: USER_UUID },
        userSettings: {
          timezone: 'Europe/Madrid',
          roster_name: 'Ana',
          overtime_reminder_enabled: true,
          shift_reminder_1h_enabled: true,
          shift_reminder_30m_enabled: true,
        },
        memberships: [{ organization_id: ORG_UUID, user_id: USER_UUID, status: 'active' }],
        employees: [
          {
            id: OTHER_EMP_UUID,
            organization_id: ORG_UUID,
            user_id: OTHER_USER_UUID,
            is_active: true,
            full_name: 'Ana',
          },
        ],
        events: [
          // Turno de otro empleado en la misma org -> rechazado (anti-IDOR)
          {
            id: EVENT_OTHER_EMP_UUID,
            title: 'Turno Ana',
            start_time: '2026-12-23T11:00:00.000Z',
            end_time: '2026-12-23T19:00:00.000Z',
            user_id: OTHER_USER_UUID,
            organization_id: ORG_UUID,
            calendar_id: CAL_ORG_UUID,
            employee_id: OTHER_EMP_UUID,
          },
          // Subcadena "mañana" con roster_name "Ana" -> rechazado
          {
            id: EVENT_SUBSTRING_UUID,
            title: 'Turno de mañana',
            start_time: '2026-12-23T11:30:00.000Z',
            end_time: '2026-12-23T19:30:00.000Z',
            user_id: OTHER_USER_UUID,
            organization_id: ORG_UUID,
            calendar_id: CAL_ORG_UUID,
            employee_id: null,
          },
          // Turno pasado -> ignorado
          {
            id: EVENT_PAST_UUID,
            title: 'Turno Ana pasado',
            start_time: '2026-12-23T09:00:00.000Z',
            end_time: '2026-12-23T17:00:00.000Z',
            user_id: OTHER_USER_UUID,
            organization_id: ORG_UUID,
            calendar_id: CAL_ORG_UUID,
            employee_id: null,
          },
          // Turno a más de 7 días -> ignorado
          {
            id: EVENT_FAR_UUID,
            title: 'Turno Ana lejano',
            start_time: '2026-12-31T10:00:00.000Z',
            end_time: '2026-12-31T18:00:00.000Z',
            user_id: OTHER_USER_UUID,
            organization_id: ORG_UUID,
            calendar_id: CAL_ORG_UUID,
            employee_id: null,
          },
          // Turno válido más tardío
          {
            id: EVENT_VALID_LATER_UUID,
            title: 'Turno Ana tarde',
            start_time: '2026-12-25T15:00:00.000Z',
            end_time: '2026-12-25T23:00:00.000Z',
            user_id: OTHER_USER_UUID,
            organization_id: ORG_UUID,
            calendar_id: CAL_ORG_UUID,
            employee_id: null,
          },
          // Turno válido más próximo dentro de [now, now + 7d]
          {
            id: EVENT_VALID_NEAR_UUID,
            title: 'Turno Ana · Cierre',
            start_time: '2026-12-24T13:00:00.000Z',
            end_time: '2026-12-24T21:00:00.000Z',
            user_id: OTHER_USER_UUID,
            organization_id: ORG_UUID,
            calendar_id: CAL_ORG_UUID,
            employee_id: null,
          },
        ],
      },
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as PushDiagnosticResponse;
    expect(json.nextShift).toEqual({
      title: 'Turno Ana · Cierre',
      startTime: '2026-12-24T13:00:00.000Z',
      endTime: '2026-12-24T21:00:00.000Z',
      localDate: '2026-12-24',
      localStartTime: '14:00',
      localEndTime: '22:00',
    });
  });
});

describe('isValidIanaTimezone y evaluateDiagnosticChecks', () => {
  const baseLocal: LocalPushCapabilities = {
    isStandalone: true,
    pushSupported: true,
    swActive: true,
    notificationPermission: 'granted',
    pushActive: true,
    vapidKeyMatches: true,
  };

  const baseServer: PushDiagnosticResponse = {
    vapidConfigured: true,
    device: {
      currentDeviceRegistered: true,
      totalSubscriptions: 1,
    },
    schema: {
      shiftReminderSchemaReady: true,
    },
    preferences: {
      timezone: 'Europe/Madrid',
      timezoneValid: true,
      shift1hEnabled: true,
      shift30mEnabled: true,
      overtimeEnabled: true,
    },
    roster: {
      rosterNameConfigured: true,
      hasLinkedEmployee: true,
      rosterEmployeeMatched: false,
      hasOwnWorkCalendar: true,
      activeOrganizationCount: 1,
    },
    nextShift: {
      title: 'Turno Mañana',
      startTime: '2026-12-24T08:00:00.000Z',
      endTime: '2026-12-24T16:00:00.000Z',
      localDate: '2026-12-24',
      localStartTime: '09:00',
      localEndTime: '17:00',
    },
  };

  it('valida zonas horarias IANA correctamente', () => {
    expect(isValidIanaTimezone('Europe/Madrid')).toBe(true);
    expect(isValidIanaTimezone('America/New_York')).toBe(true);
    expect(isValidIanaTimezone('Mars/Olympus')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);
  });

  it('devuelve las 5 comprobaciones en estado Correcto cuando todo está sincronizado', () => {
    const checks = evaluateDiagnosticChecks(baseLocal, baseServer);
    expect(checks).toHaveLength(5);
    expect(checks.every((c) => c.status === 'ok' && c.statusLabel === 'Correcto')).toBe(true);
  });

  it('detecta desincronización local/servidor (dispositivo activo localmente pero ausente en servidor o VAPID distinta)', () => {
    const desyncedChecks = evaluateDiagnosticChecks(baseLocal, {
      ...baseServer,
      device: { currentDeviceRegistered: false, totalSubscriptions: 0 },
    });
    const deviceCheck = desyncedChecks.find((c) => c.id === 'device');
    expect(deviceCheck?.status).toBe('warning');
    expect(deviceCheck?.statusLabel).toBe('Atención');
    expect(deviceCheck?.detail).toContain('no está registrado en el servidor');

    const vapidMismatchChecks = evaluateDiagnosticChecks(
      { ...baseLocal, vapidKeyMatches: false },
      baseServer,
    );
    expect(vapidMismatchChecks.find((c) => c.id === 'vapid')?.status).toBe('warning');
    expect(vapidMismatchChecks.find((c) => c.id === 'device')?.status).toBe('warning');
  });

  it('detecta esquema pendiente de migración 015 con estado Atención', () => {
    const pendingSchemaChecks = evaluateDiagnosticChecks(baseLocal, {
      ...baseServer,
      schema: { shiftReminderSchemaReady: false },
    });
    const schemaCheck = pendingSchemaChecks.find((c) => c.id === 'schema');
    expect(schemaCheck?.status).toBe('warning');
    expect(schemaCheck?.statusLabel).toBe('Atención');
    expect(schemaCheck?.detail).toContain('migración 015');
  });
});
