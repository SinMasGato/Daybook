import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PERSONAL_NOTE_REMINDER_TIME,
  buildPersonalNoteReminderPayload,
  classifyNotificationReserveError,
  classifyPersonalReminderWindow,
  classifyShiftReminderWindow,
  filterWorkEventsForUser,
  formatPersonalNotificationTargetTime,
  getMinutesOfDay,
  isAuthorizedCronHeader,
  isTimeInWindow,
  isUpcomingInWindow,
  matchesRosterWord,
  normalizeRosterKey,
  shouldSendMedicationReminders,
} from '../lib/cron/reminders';
import {
  matchesRosterWord as matchesRosterWordPure,
  normalizeRosterKey as normalizeRosterKeyPure,
  tokenizeNormalized,
} from '../lib/rosterMatching';

describe('isAuthorizedCronHeader', () => {
  it('acepta únicamente el token Bearer exacto', () => {
    expect(isAuthorizedCronHeader('Bearer secreto-123', 'secreto-123')).toBe(true);
    expect(isAuthorizedCronHeader('Bearer otro-token', 'secreto-123')).toBe(false);
    expect(isAuthorizedCronHeader('Basic secreto-123', 'secreto-123')).toBe(false);
    expect(isAuthorizedCronHeader(null, 'secreto-123')).toBe(false);
    expect(isAuthorizedCronHeader('Bearer ', '')).toBe(false);
  });
});

describe('getMinutesOfDay', () => {
  it('convierte HH:MM a minutos desde medianoche', () => {
    expect(getMinutesOfDay('00:00')).toBe(0);
    expect(getMinutesOfDay('08:30')).toBe(510);
    expect(getMinutesOfDay('23:59')).toBe(1439);
  });
});

describe('isTimeInWindow', () => {
  it('comprueba límites 0..10 minutos en el mismo día', () => {
    expect(isTimeInWindow('09:00', '09:00', 10)).toBe(true);
    expect(isTimeInWindow('09:00', '09:10', 10)).toBe(true);
    expect(isTimeInWindow('09:00', '09:11', 10)).toBe(false);
    expect(isTimeInWindow('09:05', '09:00', 10)).toBe(false);
  });

  it('soporta el cruce de medianoche correctamente', () => {
    expect(isTimeInWindow('23:55', '00:03', 10)).toBe(true);
    expect(isTimeInWindow('23:55', '00:05', 10)).toBe(true);
    expect(isTimeInWindow('23:55', '00:06', 10)).toBe(false);
  });
});

describe('isUpcomingInWindow', () => {
  it('acepta eventos dentro de [15, 45] minutos y rechaza fuera de rango o inválidos', () => {
    const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
    const plus14 = new Date(nowMs + 14 * 60_000).toISOString();
    const plus15 = new Date(nowMs + 15 * 60_000).toISOString();
    const plus30 = new Date(nowMs + 30 * 60_000).toISOString();
    const plus45 = new Date(nowMs + 45 * 60_000).toISOString();
    const plus46 = new Date(nowMs + 46 * 60_000).toISOString();
    const minus5 = new Date(nowMs - 5 * 60_000).toISOString();

    expect(isUpcomingInWindow(plus14, nowMs)).toBe(false);
    expect(isUpcomingInWindow(plus15, nowMs)).toBe(true);
    expect(isUpcomingInWindow(plus30, nowMs)).toBe(true);
    expect(isUpcomingInWindow(plus45, nowMs)).toBe(true);
    expect(isUpcomingInWindow(plus46, nowMs)).toBe(false);
    expect(isUpcomingInWindow(minus5, nowMs)).toBe(false);
    expect(isUpcomingInWindow('fecha-invalida', nowMs)).toBe(false);
  });
});

describe('classifyShiftReminderWindow', () => {
  const baseMs = Date.parse('2026-12-23T10:00:00.000Z');
  const atMinutes = (minutesAhead: number) =>
    new Date(baseMs + minutesAhead * 60_000).toISOString();

  it('clasifica límites exactos de las ventanas 1h (46..75) y 30m (15..45)', () => {
    expect(classifyShiftReminderWindow(atMinutes(14), baseMs)).toBeNull();
    expect(classifyShiftReminderWindow(atMinutes(15), baseMs)).toBe('30m');
    expect(classifyShiftReminderWindow(atMinutes(45), baseMs)).toBe('30m');
    expect(classifyShiftReminderWindow(atMinutes(45.5), baseMs)).toBeNull();
    expect(classifyShiftReminderWindow(atMinutes(46), baseMs)).toBe('1h');
    expect(classifyShiftReminderWindow(atMinutes(75), baseMs)).toBe('1h');
    expect(classifyShiftReminderWindow(atMinutes(76), baseMs)).toBeNull();
  });

  it('dispara exactamente una vez cada fase con ejecuciones cada 5 y 15 minutos', () => {
    const shiftStartIso = new Date(baseMs + 90 * 60_000).toISOString();

    for (const step of [5, 15]) {
      const sent = new Set<string>();
      const triggers: string[] = [];

      for (let elapsed = 0; elapsed <= 90; elapsed += step) {
        const nowMs = baseMs + elapsed * 60_000;
        const win = classifyShiftReminderWindow(shiftStartIso, nowMs);
        if (win && !sent.has(win)) {
          sent.add(win);
          triggers.push(win);
        }
      }

      expect(triggers).toEqual(['1h', '30m']);
    }
  });
});

describe('classifyPersonalReminderWindow y formatPersonalNotificationTargetTime', () => {
  const baseMs = Date.parse('2026-12-23T10:00:00.000Z');
  const atMinutes = (minutesAhead: number) =>
    new Date(baseMs + minutesAhead * 60_000).toISOString();

  it('clasifica límites exactos de 24h (1410..1455) y 30m (15..45)', () => {
    expect(classifyPersonalReminderWindow(atMinutes(14), baseMs)).toBeNull();
    expect(classifyPersonalReminderWindow(atMinutes(15), baseMs)).toBe('30m');
    expect(classifyPersonalReminderWindow(atMinutes(45), baseMs)).toBe('30m');
    expect(classifyPersonalReminderWindow(atMinutes(46), baseMs)).toBeNull();
    expect(classifyPersonalReminderWindow(atMinutes(1409), baseMs)).toBeNull();
    expect(classifyPersonalReminderWindow(atMinutes(1410), baseMs)).toBe('24h');
    expect(classifyPersonalReminderWindow(atMinutes(1455), baseMs)).toBe('24h');
    expect(classifyPersonalReminderWindow(atMinutes(1456), baseMs)).toBeNull();
  });

  it('formatea target_time distinto para 24h y 30m', () => {
    expect(formatPersonalNotificationTargetTime('10:30', '24h')).toBe('10:30#24h');
    expect(formatPersonalNotificationTargetTime('10:30', '30m')).toBe('10:30');
  });
});

describe('normalizeRosterKey y matchesRosterWord', () => {
  it('normaliza acentos, mayúsculas y espacios repetidos', () => {
    expect(normalizeRosterKey('  Toñín   Soto  ')).toBe('tonin soto');
    expect(normalizeRosterKey('NÁYÉ')).toBe('naye');
  });

  it('coincide por palabra completa sin falsos positivos por subcadena', () => {
    expect(matchesRosterWord('Turno de mañana', 'Ana')).toBe(false);
    expect(matchesRosterWord('Toñín · 10:00-18:00', 'tonin')).toBe(true);
    expect(matchesRosterWord('Turno Naye', 'naye')).toBe(true);
    expect(matchesRosterWord('Turno Ana Soto', 'ana soto')).toBe(true);
    expect(matchesRosterWord('Turno Soto Ana', 'ana soto')).toBe(false);
    expect(matchesRosterWord('Turno Naye', '')).toBe(false);
    expect(matchesRosterWord('', 'Naye')).toBe(false);
    expect(normalizeRosterKey).toBe(normalizeRosterKeyPure);
    expect(matchesRosterWord).toBe(matchesRosterWordPure);
    expect(tokenizeNormalized('tonin soto 1')).toEqual(['tonin', 'soto', '1']);
  });
});

describe('filterWorkEventsForUser (anti-IDOR)', () => {
  const baseEvent = {
    start_time: '2026-12-23T12:00:00.000Z',
    end_time: '2026-12-23T18:00:00.000Z',
  };

  it('acepta únicamente eventos propios, vinculados activos o del cuadrante activo', () => {
    const filtered = filterWorkEventsForUser({
      userId: 'user-1',
      ownWorkCalendarIds: new Set(['cal-work-1']),
      activeOrgIds: new Set(['org-activa']),
      linkedEmployeeIds: new Set(['emp-user-1']),
      linkedLegacyCalendarIds: new Set(['cal-legado-1']),
      rosterEmployeeIds: new Set(['emp-sin-cuenta-naye']),
      rosterName: 'Naye',
      events: [
        {
          id: 'ok-propio',
          title: 'Mi turno',
          user_id: 'user-1',
          organization_id: null,
          calendar_id: 'cal-work-1',
          employee_id: null,
          ...baseEvent,
        },
        {
          id: 'ok-vinculado',
          title: 'Turno vinculado',
          user_id: 'manager-1',
          organization_id: 'org-activa',
          calendar_id: 'cal-org',
          employee_id: 'emp-user-1',
          ...baseEvent,
        },
        {
          id: 'ok-legado',
          title: 'Turno legado',
          user_id: 'manager-1',
          organization_id: 'org-activa',
          calendar_id: 'cal-legado-1',
          employee_id: null,
          ...baseEvent,
        },
        {
          id: 'ok-roster-emp',
          title: 'Cocina',
          user_id: 'manager-1',
          organization_id: 'org-activa',
          calendar_id: 'cal-org',
          employee_id: 'emp-sin-cuenta-naye',
          ...baseEvent,
        },
        {
          id: 'ok-roster-titulo',
          title: 'Turno Naye · 13:00',
          user_id: 'manager-1',
          organization_id: 'org-activa',
          calendar_id: 'cal-org',
          employee_id: null,
          ...baseEvent,
        },
        // Rechazados (anti-IDOR)
        {
          id: 'rej-personal-otro-usuario',
          title: 'Turno Naye',
          user_id: 'user-2',
          organization_id: null,
          calendar_id: 'cal-work-1',
          employee_id: null,
          ...baseEvent,
        },
        {
          id: 'rej-org-inactiva',
          title: 'Turno Naye',
          user_id: 'manager-2',
          organization_id: 'org-inactiva',
          calendar_id: 'cal-org-2',
          employee_id: 'emp-user-1',
          ...baseEvent,
        },
        {
          id: 'rej-empleado-ajeno',
          title: 'Turno Naye',
          user_id: 'manager-1',
          organization_id: 'org-activa',
          calendar_id: 'cal-org',
          employee_id: 'emp-otro-usuario',
          ...baseEvent,
        },
        {
          id: 'rej-subcadena',
          title: 'Turno de mañana',
          user_id: 'manager-1',
          organization_id: 'org-activa',
          calendar_id: 'cal-org',
          employee_id: null,
          ...baseEvent,
        },
      ],
    });

    expect(filtered.map((ev) => ev.id)).toEqual([
      'ok-propio',
      'ok-vinculado',
      'ok-legado',
      'ok-roster-emp',
      'ok-roster-titulo',
    ]);
  });
});

describe('GET /api/cron/reminders fallback 23514 e idempotencia', () => {
  const sendNotificationMock = vi.fn();
  const createAdminClientMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T10:00:00.000Z'));
    process.env.CRON_SECRET = 'cron-test-secret';
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'vapid-public-test';
    process.env.VAPID_PRIVATE_KEY = 'vapid-private-test';
    sendNotificationMock.mockReset().mockResolvedValue(undefined);
    createAdminClientMock.mockReset();

    vi.doMock('web-push', () => ({
      setVapidDetails: vi.fn(),
      sendNotification: sendNotificationMock,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: createAdminClientMock,
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('web-push');
    vi.doUnmock('@/lib/supabase/admin');
  });

  it('usa target_time#1h ante 23514 y evita duplicados en una segunda pasada', async () => {
    const logs: Array<{
      id: string;
      user_id: string;
      notification_type: string;
      reference_id: string;
      target_date: string;
      target_time: string;
    }> = [];

    const shiftEvent = {
      id: 'ev-shift-1',
      title: 'Cocina',
      start_time: '2026-12-23T11:00:00.000Z',
      end_time: '2026-12-23T17:00:00.000Z',
      user_id: 'user-1',
      organization_id: null,
      calendar_id: 'cal-work-1',
      employee_id: null,
    };

    const makeMockSupabase = () => ({
      from(table: string) {
        if (table === 'notification_logs') {
          return {
            select() {
              const filters: Record<string, string> = {};
              const builder = {
                eq(col: string, val: string) {
                  filters[col] = val;
                  return builder;
                },
                async maybeSingle() {
                  const found = logs.find((l) =>
                    Object.entries(filters).every(([k, v]) => l[k as keyof typeof l] === v),
                  );
                  return { data: found ? { id: found.id } : null, error: null };
                },
              };
              return builder;
            },
            insert(row: Omit<(typeof logs)[number], 'id'>) {
              return {
                select() {
                  return {
                    async single() {
                      if (row.notification_type === 'shift_upcoming_1h') {
                        return { data: null, error: { code: '23514' } };
                      }
                      const duplicate = logs.some(
                        (l) =>
                          l.user_id === row.user_id &&
                          l.notification_type === row.notification_type &&
                          l.reference_id === row.reference_id &&
                          l.target_date === row.target_date &&
                          l.target_time === row.target_time,
                      );
                      if (duplicate) {
                        return { data: null, error: { code: '23505' } };
                      }
                      const inserted = { id: `log-${logs.length + 1}`, ...row };
                      logs.push(inserted);
                      return { data: { id: inserted.id }, error: null };
                    },
                  };
                },
              };
            },
            delete() {
              return {
                async eq() {
                  return { error: null };
                },
              };
            },
          };
        }

        const resultByTable: Record<string, unknown[]> = {
          push_subscriptions: [
            { id: 'sub-1', user_id: 'user-1', endpoint: 'https://fcm.googleapis.com/fcm/1', p256dh: 'p', auth: 'a' },
          ],
          user_settings: [
            {
              user_id: 'user-1',
              timezone: 'Europe/Madrid',
              roster_name: 'Naye',
              overtime_reminder_enabled: false,
              overtime_reminder_delay_minutes: 15,
              shift_reminder_1h_enabled: true,
              shift_reminder_30m_enabled: true,
            },
          ],
          calendars: [{ id: 'cal-work-1', category: 'work' }],
          memberships: [],
          employees: [],
          medications: [],
          events: [shiftEvent],
        };

        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'in', 'eq', 'is', 'gte', 'lte', 'order', 'limit']) {
          chain[method] = () => chain;
        }
        chain.then = (resolve: (val: { data: unknown[]; error: null }) => void) =>
          Promise.resolve({ data: resultByTable[table] ?? [], error: null }).then(resolve);
        return chain;
      },
    });

    createAdminClientMock.mockReturnValue(makeMockSupabase());
    const { GET } = await import('../app/api/cron/reminders/route');

    const req = () =>
      new Request('http://localhost/api/cron/reminders', {
        headers: { Authorization: 'Bearer cron-test-secret' },
      });

    const firstRes = await GET(req());
    const firstJson = (await firstRes.json()) as { sent: number };
    expect(firstRes.status).toBe(200);
    expect(firstJson.sent).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0].notification_type).toBe('shift_upcoming');
    expect(logs[0].target_time).toBe('12:00#1h');

    const secondRes = await GET(req());
    const secondJson = (await secondRes.json()) as { sent: number };
    expect(secondRes.status).toBe(200);
    expect(secondJson.sent).toBe(0);
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
  });

  it('envía avisos de eventos personales a 24h y 30m sin duplicados ni notas en payload', async () => {
    const logs: Array<{
      id: string;
      user_id: string;
      notification_type: string;
      reference_id: string;
      target_date: string;
      target_time: string;
    }> = [];

    const personalEvents = [
      {
        id: 'ev-pers-24h',
        title: 'Dentista',
        notes: 'Secreto médico privado',
        start_time: '2026-12-24T10:00:00.000Z',
        end_time: '2026-12-24T11:00:00.000Z',
        user_id: 'user-1',
        organization_id: null,
        calendar_id: 'cal-personal-1',
        employee_id: null,
      },
      {
        id: 'ev-pers-30m',
        title: 'Recoger paquete',
        notes: 'Código secreto 9999',
        start_time: '2026-12-23T10:30:00.000Z',
        end_time: '2026-12-23T11:00:00.000Z',
        user_id: 'user-1',
        organization_id: null,
        calendar_id: 'cal-personal-1',
        employee_id: null,
      },
    ];

    const makeMockSupabase = () => ({
      from(table: string) {
        if (table === 'notification_logs') {
          return {
            select() {
              const filters: Record<string, string> = {};
              const builder = {
                eq(col: string, val: string) {
                  filters[col] = val;
                  return builder;
                },
                async maybeSingle() {
                  const found = logs.find((l) =>
                    Object.entries(filters).every(([k, v]) => l[k as keyof typeof l] === v),
                  );
                  return { data: found ? { id: found.id } : null, error: null };
                },
              };
              return builder;
            },
            insert(row: Omit<(typeof logs)[number], 'id'>) {
              return {
                select() {
                  return {
                    async single() {
                      const duplicate = logs.some(
                        (l) =>
                          l.user_id === row.user_id &&
                          l.notification_type === row.notification_type &&
                          l.reference_id === row.reference_id &&
                          l.target_date === row.target_date &&
                          l.target_time === row.target_time,
                      );
                      if (duplicate) {
                        return { data: null, error: { code: '23505' } };
                      }
                      const inserted = { id: `log-${logs.length + 1}`, ...row };
                      logs.push(inserted);
                      return { data: { id: inserted.id }, error: null };
                    },
                  };
                },
              };
            },
            delete() {
              return {
                async eq() {
                  return { error: null };
                },
              };
            },
          };
        }

        const resultByTable: Record<string, unknown[]> = {
          push_subscriptions: [
            {
              id: 'sub-1',
              user_id: 'user-1',
              endpoint: 'https://fcm.googleapis.com/fcm/1',
              p256dh: 'p',
              auth: 'a',
            },
          ],
          user_settings: [
            {
              user_id: 'user-1',
              timezone: 'Europe/Madrid',
              roster_name: null,
              overtime_reminder_enabled: false,
              overtime_reminder_delay_minutes: 15,
              shift_reminder_1h_enabled: false,
              shift_reminder_30m_enabled: false,
            },
          ],
          calendars: [{ id: 'cal-personal-1', category: 'other' }],
          memberships: [],
          employees: [],
          medications: [],
          events: personalEvents,
        };

        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'in', 'eq', 'is', 'gte', 'lte', 'order', 'limit']) {
          chain[method] = () => chain;
        }
        chain.then = (resolve: (val: { data: unknown[]; error: null }) => void) =>
          Promise.resolve({ data: resultByTable[table] ?? [], error: null }).then(resolve);
        return chain;
      },
    });

    createAdminClientMock.mockReturnValue(makeMockSupabase());
    const { GET } = await import('../app/api/cron/reminders/route');

    const req = () =>
      new Request('http://localhost/api/cron/reminders', {
        headers: { Authorization: 'Bearer cron-test-secret' },
      });

    const firstRes = await GET(req());
    const firstJson = (await firstRes.json()) as { sent: number };
    expect(firstRes.status).toBe(200);
    expect(firstJson.sent).toBe(2);

    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      notification_type: 'personal_event',
      reference_id: 'ev-pers-24h',
      target_date: '2026-12-24',
      target_time: '11:00#24h',
    });
    expect(logs[1]).toMatchObject({
      notification_type: 'personal_event',
      reference_id: 'ev-pers-30m',
      target_date: '2026-12-23',
      target_time: '11:30',
    });

    const payloads = sendNotificationMock.mock.calls.map((call) => JSON.parse(call[1] as string));
    expect(payloads[0]).toEqual({
      title: 'Recordatorio para mañana',
      body: '"Dentista" es mañana a las 11:00.',
      url: '/calendar?scope=personal',
    });
    expect(payloads[1]).toEqual({
      title: 'Recordatorio personal',
      body: '"Recoger paquete" empieza a las 11:30.',
      url: '/calendar?scope=personal',
    });
    expect(JSON.stringify(payloads)).not.toContain('Secreto');
    expect(JSON.stringify(payloads)).not.toContain('9999');

    const secondRes = await GET(req());
    const secondJson = (await secondRes.json()) as { sent: number };
    expect(secondRes.status).toBe(200);
    expect(secondJson.sent).toBe(0);
    expect(sendNotificationMock).toHaveBeenCalledTimes(2);
  });
});

describe('shouldSendMedicationReminders y classifyNotificationReserveError', () => {
  it('activa recordatorios de medicación por defecto y respeta opt-out explícito', () => {
    expect(shouldSendMedicationReminders(undefined)).toBe(true);
    expect(shouldSendMedicationReminders(null)).toBe(true);
    expect(shouldSendMedicationReminders({})).toBe(true);
    expect(shouldSendMedicationReminders({ show_medications: null })).toBe(true);
    expect(shouldSendMedicationReminders({ show_medications: true })).toBe(true);
    expect(shouldSendMedicationReminders({ show_medications: false })).toBe(false);
  });

  it('clasifica éxito, duplicado 23505, check 23514, otro error y ausencia de fila', () => {
    expect(classifyNotificationReserveError(null, true)).toEqual({ status: 'reserved' });
    expect(classifyNotificationReserveError({ code: '23505' }, false)).toEqual({
      status: 'duplicate',
    });
    expect(classifyNotificationReserveError({ code: '23514' }, false)).toEqual({
      status: 'error',
      errorCode: '23514',
    });
    expect(classifyNotificationReserveError({ code: '42P01' }, false)).toEqual({
      status: 'error',
      errorCode: '42P01',
    });
    expect(classifyNotificationReserveError(null, false)).toEqual({
      status: 'error',
      errorCode: undefined,
    });
  });
});

describe('buildPersonalNoteReminderPayload', () => {
  it('devuelve null con (0, 0) y formatea singular/plural Zero-PII con url fija', () => {
    expect(buildPersonalNoteReminderPayload({ appointments: 0, reminders: 0 })).toBeNull();
    expect(buildPersonalNoteReminderPayload({ appointments: 1, reminders: 0 })).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 1 cita apuntada para hoy.',
      url: '/meds#personal-notes',
    });
    expect(buildPersonalNoteReminderPayload({ appointments: 3, reminders: 0 })).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 3 citas apuntadas para hoy.',
      url: '/meds#personal-notes',
    });
    expect(buildPersonalNoteReminderPayload({ appointments: 0, reminders: 1 })).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 1 recordatorio apuntado para hoy.',
      url: '/meds#personal-notes',
    });
    expect(buildPersonalNoteReminderPayload({ appointments: 0, reminders: 2 })).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 2 recordatorios apuntados para hoy.',
      url: '/meds#personal-notes',
    });
    expect(buildPersonalNoteReminderPayload({ appointments: 1, reminders: 2 })).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 1 cita y 2 recordatorios apuntados para hoy.',
      url: '/meds#personal-notes',
    });
    expect(buildPersonalNoteReminderPayload({ appointments: 2, reminders: 1 })).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 2 citas y 1 recordatorio apuntados para hoy.',
      url: '/meds#personal-notes',
    });
  });
});

describe('GET /api/cron/reminders apuntes personales matutinos', () => {
  const sendNotificationMock = vi.fn();
  const createAdminClientMock = vi.fn();

  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    sendNotificationMock.mockReset();
    sendNotificationMock.mockResolvedValue({});
    createAdminClientMock.mockReset();
    process.env.CRON_SECRET = 'test-secret';
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';
    process.env.VAPID_SUBJECT = 'mailto:test@example.com';

    vi.doMock('web-push', () => ({
      setVapidDetails: vi.fn(),
      sendNotification: sendNotificationMock,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: createAdminClientMock,
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...origEnv };
    vi.doUnmock('web-push');
    vi.doUnmock('@/lib/supabase/admin');
  });

  function makeChain(result: { data: unknown; error?: unknown }) {
    const chain: Record<string, unknown> = {};
    const pass = () => chain;
    for (const m of ['select', 'eq', 'is', 'in', 'gte', 'lte', 'order', 'limit', 'delete']) {
      chain[m] = pass;
    }
    chain.then = (resolve: (v: unknown) => void) => resolve(result);
    return chain;
  }

  function makeClient(opts: {
    notes: Array<{ id: string; category: string; title?: string; content?: string }>;
    notesError?: { code: string; message?: string } | null;
    rejectPersonalNoteCheck?: boolean;
  }) {
    const insertedLogs = new Set<string>();
    const attemptedInserts: Array<Record<string, unknown>> = [];
    let selectedNoteCols: string | null = null;
    let noteQueries = 0;

    const client = {
      from(table: string) {
        if (table === 'push_subscriptions') {
          return makeChain({
            data: [{ id: 'sub-1', user_id: 'user-1', endpoint: 'https://push.test/1', p256dh: 'p', auth: 'a' }],
            error: null,
          });
        }
        if (table === 'user_settings') {
          return makeChain({
            data: [
              {
                user_id: 'user-1',
                timezone: 'Europe/Madrid',
                overtime_reminder_enabled: false,
                overtime_reminder_delay_minutes: 0,
                show_medications: false,
              },
            ],
            error: null,
          });
        }
        if (table === 'personal_notes') {
          noteQueries += 1;
          let inCategories: string[] | null = null;
          const chain: Record<string, unknown> = {
            select(cols: string) {
              selectedNoteCols = cols;
              return chain;
            },
            eq() {
              return chain;
            },
            in(_col: string, vals: string[]) {
              inCategories = vals;
              return chain;
            },
            limit() {
              return chain;
            },
            then(resolve: (v: unknown) => void) {
              if (opts.notesError) {
                resolve({ data: null, error: opts.notesError });
                return;
              }
              const filtered = inCategories
                ? opts.notes.filter((n) => inCategories!.includes(n.category))
                : opts.notes;
              resolve({ data: filtered, error: null });
            },
          };
          return chain;
        }
        if (table === 'notification_logs') {
          return {
            insert(row: Record<string, unknown>) {
              attemptedInserts.push(row);
              return {
                select() {
                  return {
                    async single() {
                      if (opts.rejectPersonalNoteCheck && row.notification_type === 'personal_note') {
                        return { data: null, error: { code: '23514', message: 'check violation' } };
                      }
                      const key = `${row.user_id}|${row.notification_type}|${row.reference_id}|${row.target_date}|${row.target_time}`;
                      if (insertedLogs.has(key)) {
                        return { data: null, error: { code: '23505', message: 'duplicate' } };
                      }
                      insertedLogs.add(key);
                      return { data: { id: `log-${attemptedInserts.length}` }, error: null };
                    },
                  };
                },
              };
            },
            delete() {
              return makeChain({ data: null, error: null });
            },
          };
        }
        return makeChain({ data: [], error: null });
      },
    };

    return {
      client,
      attemptedInserts,
      getSelectedNoteCols: () => selectedNoteCols,
      getNoteQueries: () => noteQueries,
    };
  }

  function makeReq() {
    return new Request('http://127.0.0.1/api/cron/reminders', {
      headers: { authorization: 'Bearer test-secret' },
    });
  }

  it('envía 1 push Zero-PII en ventana 09:05 local y deduplica en segunda llamada (casos 2 y 3)', async () => {
    vi.setSystemTime(new Date('2026-12-21T08:05:00.000Z')); // 09:05 Europe/Madrid
    const mock = makeClient({
      notes: [
        { id: 'n1', category: 'appointment', title: 'Psiquiatra Secreto', content: 'Dosis reservada' },
        { id: 'n2', category: 'reminder', title: 'Llamar clínica', content: 'Teléfono privado' },
        { id: 'n3', category: 'symptom', title: 'Dolor', content: 'Info sensible' },
        { id: 'n4', category: 'note', title: 'Apunte', content: 'Texto libre' },
      ],
    });
    createAdminClientMock.mockReturnValue(mock.client);

    const { GET } = await import('@/app/api/cron/reminders/route');
    const firstRes = await GET(makeReq());
    const firstJson = (await firstRes.json()) as { sent: number };

    expect(firstRes.status).toBe(200);
    expect(firstJson.sent).toBe(1);
    expect(mock.getSelectedNoteCols()).toBe('id, category');
    expect(mock.attemptedInserts[0]).toMatchObject({
      notification_type: 'personal_note',
      reference_id: 'user-1',
      target_date: '2026-12-21',
      target_time: PERSONAL_NOTE_REMINDER_TIME,
    });

    const payloads = sendNotificationMock.mock.calls.map((c) => JSON.parse(String(c[1])));
    expect(payloads[0]).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 1 cita y 1 recordatorio apuntados para hoy.',
      url: '/meds#personal-notes',
    });
    expect(JSON.stringify(payloads)).not.toContain('Psiquiatra');
    expect(JSON.stringify(payloads)).not.toContain('Dosis reservada');
    expect(JSON.stringify(payloads)).not.toContain('Teléfono privado');

    const secondRes = await GET(makeReq());
    const secondJson = (await secondRes.json()) as { sent: number };
    expect(secondRes.status).toBe(200);
    expect(secondJson.sent).toBe(0);
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
  });

  it('usa fallback 23514 con personal_event y target_time 09:00#note (caso 4)', async () => {
    vi.setSystemTime(new Date('2026-12-21T08:05:00.000Z'));
    const mock = makeClient({
      notes: [{ id: 'n1', category: 'appointment' }],
      rejectPersonalNoteCheck: true,
    });
    createAdminClientMock.mockReturnValue(mock.client);

    const { GET } = await import('@/app/api/cron/reminders/route');
    const res = await GET(makeReq());
    const json = (await res.json()) as { sent: number };

    expect(res.status).toBe(200);
    expect(json.sent).toBe(1);
    expect(mock.attemptedInserts).toHaveLength(2);
    expect(mock.attemptedInserts[0]).toMatchObject({
      notification_type: 'personal_note',
      target_time: '09:00',
    });
    expect(mock.attemptedInserts[1]).toMatchObject({
      notification_type: 'personal_event',
      reference_id: 'user-1',
      target_date: '2026-12-21',
      target_time: '09:00#note',
    });
  });

  it('no consulta ni envía aviso fuera de ventana (11:00 local) (caso 5)', async () => {
    vi.setSystemTime(new Date('2026-12-21T10:00:00.000Z')); // 11:00 Europe/Madrid
    const mock = makeClient({
      notes: [{ id: 'n1', category: 'appointment' }],
    });
    createAdminClientMock.mockReturnValue(mock.client);

    const { GET } = await import('@/app/api/cron/reminders/route');
    const res = await GET(makeReq());
    const json = (await res.json()) as { sent: number };

    expect(res.status).toBe(200);
    expect(json.sent).toBe(0);
    expect(mock.getNoteQueries()).toBe(0);
  });

  it('ignora errores 42P01/PGRST205 de personal_notes sin romper el cron (caso 6)', async () => {
    vi.setSystemTime(new Date('2026-12-21T08:05:00.000Z'));
    const mock = makeClient({
      notes: [],
      notesError: { code: 'PGRST205', message: 'table not found' },
    });
    createAdminClientMock.mockReturnValue(mock.client);

    const { GET } = await import('@/app/api/cron/reminders/route');
    const res = await GET(makeReq());
    const json = (await res.json()) as { sent: number };

    expect(res.status).toBe(200);
    expect(json.sent).toBe(0);
  });

  it('ignora notas con categoría symptom o note (caso 7)', async () => {
    vi.setSystemTime(new Date('2026-12-21T08:05:00.000Z'));
    const mock = makeClient({
      notes: [
        { id: 'n1', category: 'symptom' },
        { id: 'n2', category: 'note' },
      ],
    });
    createAdminClientMock.mockReturnValue(mock.client);

    const { GET } = await import('@/app/api/cron/reminders/route');
    const res = await GET(makeReq());
    const json = (await res.json()) as { sent: number };

    expect(res.status).toBe(200);
    expect(json.sent).toBe(0);
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });
});

describe('cierre mensual de nómina (payroll_cutoff)', () => {
  it('isPayrollCutoffDay ajusta meses cortos al último día del mes', async () => {
    const { isPayrollCutoffDay } = await import('@/lib/cron/reminders');
    expect(isPayrollCutoffDay('2026-02-28', 31)).toBe(true);
    expect(isPayrollCutoffDay('2026-02-27', 31)).toBe(false);
    expect(isPayrollCutoffDay('2026-12-20', 20)).toBe(true);
  });

  it('buildPayrollCutoffReminderPayload respeta pendientes=0 y modo discreto', async () => {
    const { buildPayrollCutoffReminderPayload } = await import('@/lib/cron/reminders');
    expect(
      buildPayrollCutoffReminderPayload({ cutoffDay: 20, pendingVerificationCount: 0 }),
    ).toBeNull();

    const normal = buildPayrollCutoffReminderPayload({
      cutoffDay: 20,
      pendingVerificationCount: 3,
      discrete: false,
    });
    expect(normal).toEqual({
      title: 'Cierre de nómina',
      body: 'Hoy es día de corte (20). Tienes 3 registros pendientes de verificar en este periodo.',
      url: '/overtime?cutoff=review',
    });

    const discrete = buildPayrollCutoffReminderPayload({
      cutoffDay: 20,
      pendingVerificationCount: 3,
      discrete: true,
    });
    expect(discrete).toEqual({
      title: 'Daybook',
      body: 'Tienes un aviso de cierre pendiente de revisar.',
      url: '/overtime?cutoff=review',
    });
  });
});
