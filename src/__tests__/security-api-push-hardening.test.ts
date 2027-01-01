import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockSendNotification = vi.fn();
const mockSetVapidDetails = vi.fn();
const mockCreateAdminClient = vi.fn();
const mockCreateClient = vi.fn();
const mockRequireOrgAdminMfa = vi.fn();
const mockIsSquareConfigured = vi.fn();
const mockSyncSquareOrganization = vi.fn();

vi.mock('web-push', () => ({
  setVapidDetails: (...args: unknown[]) => mockSetVapidDetails(...args),
  sendNotification: (...args: unknown[]) => mockSendNotification(...args),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockCreateAdminClient(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => mockCreateClient(),
}));

vi.mock('@/lib/integrations/square/auth', () => ({
  requireOrgAdminMfa: (...args: unknown[]) => mockRequireOrgAdminMfa(...args),
}));

vi.mock('@/lib/integrations/square/config', () => ({
  isSquareConfigured: () => mockIsSquareConfigured(),
}));

vi.mock('@/lib/integrations/square/squareService', () => ({
  syncSquareOrganization: (...args: unknown[]) => mockSyncSquareOrganization(...args),
}));

import { isMissingColumnError } from '@/lib/cron/reminders';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  checkAdminUserRateLimit,
  checkUserRateLimit,
  checkInMemoryIpRateLimit,
  resetInMemoryRateLimitStoreForTests,
} from '@/lib/security/rate-limit';

describe('A1: Endurecimiento de seguridad en API, Push, Rate Limit y SW', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetInMemoryRateLimitStoreForTests();
  });

  it('isMissingColumnError reutiliza isMissingSchemaError', () => {
    expect(isMissingColumnError).toBe(isMissingSchemaError);
    expect(isMissingColumnError({ code: '42703' })).toBe(true);
    expect(isMissingColumnError({ code: 'PGRST204' })).toBe(true);
    expect(isMissingColumnError({ code: '23505' })).toBe(false);
  });

  it('public/sw.js sanitizeRelativeUrl bloquea URLs externas, protocol-relative y backslashes', () => {
    const swCode = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8');
    const context = {
      self: {
        addEventListener: vi.fn(),
        location: { origin: 'https://daybook.app' },
        registration: { showNotification: vi.fn() },
        clients: { matchAll: vi.fn(), openWindow: vi.fn() },
        skipWaiting: vi.fn(),
      },
      caches: { open: vi.fn(), keys: vi.fn(), match: vi.fn() },
      URL,
    };
    vm.runInNewContext(swCode, context);
    const sanitize = (context as unknown as { sanitizeRelativeUrl: (u: unknown) => string })
      .sanitizeRelativeUrl;

    expect(sanitize('/calendar')).toBe('/calendar');
    expect(sanitize('/overtime?quick=now')).toBe('/overtime?quick=now');
    expect(sanitize('https://evil.example/phish')).toBe('/');
    expect(sanitize('//evil.example/phish')).toBe('/');
    expect(sanitize('/\\evil.example')).toBe('/');
    expect(sanitize(null)).toBe('/');
  });

  it('POST /api/integrations/square/sync devuelve 500 genérico sin filtrar detalles internos', async () => {
    mockRequireOrgAdminMfa.mockResolvedValue({ ok: true, userId: 'user-1' });
    mockIsSquareConfigured.mockReturnValue(true);
    mockCreateAdminClient.mockReturnValue({});
    mockSyncSquareOrganization.mockRejectedValue(
      new Error('SECRET_TOKEN_LEAK_XYZ invalid response from Square'),
    );

    const { POST } = await import('@/app/api/integrations/square/sync/route');
    const req = new NextRequest('http://localhost/api/integrations/square/sync', {
      method: 'POST',
      body: JSON.stringify({ organizationId: '11111111-1111-4111-8111-111111111111' }),
    });

    const res = await POST(req);
    const json = (await res.json()) as { error: string };
    expect(res.status).toBe(500);
    expect(json).toEqual({ error: 'No se pudo sincronizar Square POS.' });
  });

  it('POST y DELETE /api/push/subscribe devuelven 429 al superar rate limit y fail-open si RPC falla', async () => {
    const rpcMock = vi.fn().mockResolvedValue({ data: false, error: null });
    const upsertMock = vi.fn().mockResolvedValue({ error: null });
    const deleteEqUserMock = vi.fn().mockResolvedValue({ error: null });
    const deleteEqEndpointMock = vi.fn(() => ({ eq: deleteEqUserMock }));

    mockCreateClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }) },
      rpc: rpcMock,
      from: vi.fn(() => ({
        upsert: upsertMock,
        delete: () => ({ eq: deleteEqEndpointMock }),
      })),
    });

    const { POST, DELETE } = await import('@/app/api/push/subscribe/route');
    const validBody = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
    };

    const post429 = await POST(
      new Request('http://localhost/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify(validBody),
      }),
    );
    expect(post429.status).toBe(429);

    const del429 = await DELETE(
      new Request('http://localhost/api/push/subscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint: validBody.endpoint }),
      }),
    );
    expect(del429.status).toBe(429);

    rpcMock.mockResolvedValue({ data: null, error: { message: 'rpc down' } });
    const postFailOpen = await POST(
      new Request('http://localhost/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify(validBody),
      }),
    );
    expect(postFailOpen.status).toBe(200);
  });

  it('checkInMemoryIpRateLimit y checkAdminUserRateLimit aplican límites, degradación pre-030 y fail-closed', async () => {
    for (let i = 0; i < 30; i++) {
      expect(
        checkInMemoryIpRateLimit({
          key: 'calendar_ics_ip:1.2.3.4',
          maxRequests: 30,
          windowSeconds: 300,
          nowMs: 1_000_000,
        }),
      ).toBe(true);
    }
    expect(
      checkInMemoryIpRateLimit({
        key: 'calendar_ics_ip:1.2.3.4',
        maxRequests: 30,
        windowSeconds: 300,
        nowMs: 1_000_000,
      }),
    ).toBe(false);

    // 1) RPC devuelve true cuando está dentro del límite y false al superarlo
    const okAdmin = { rpc: async () => ({ data: true, error: null }) };
    expect(
      await checkAdminUserRateLimit(
        okAdmin as unknown as Parameters<typeof checkAdminUserRateLimit>[0],
        { userId: 'u1', endpoint: 'calendar_ics', maxRequests: 60, windowSeconds: 300 },
      ),
    ).toBe(true);

    const exceededAdmin = { rpc: async () => ({ data: false, error: null }) };
    expect(
      await checkAdminUserRateLimit(
        exceededAdmin as unknown as Parameters<typeof checkAdminUserRateLimit>[0],
        { userId: 'u1', endpoint: 'calendar_ics', maxRequests: 60, windowSeconds: 300 },
      ),
    ).toBe(false);

    // 2) Degradación segura si la migración 030 aún no está aplicada (PGRST202 / 42883)
    const missingSchemaAdmin = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'does not exist' } }),
    };
    expect(
      await checkAdminUserRateLimit(
        missingSchemaAdmin as unknown as Parameters<typeof checkAdminUserRateLimit>[0],
        { userId: 'u1', endpoint: 'calendar_ics', maxRequests: 60, windowSeconds: 300 },
      ),
    ).toBe(true);

    // 3) Fail-closed ante error operativo de DB o excepción
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const dbErrorAdmin = {
        rpc: async () => ({ data: null, error: { message: 'connection timeout' } }),
      };
      expect(
        await checkAdminUserRateLimit(
          dbErrorAdmin as unknown as Parameters<typeof checkAdminUserRateLimit>[0],
          { userId: 'u1', endpoint: 'calendar_ics', maxRequests: 60, windowSeconds: 300 },
        ),
      ).toBe(false);

      const throwingAdmin = {
        rpc: async () => {
          throw new Error('network failure');
        },
      };
      expect(
        await checkAdminUserRateLimit(
          throwingAdmin as unknown as Parameters<typeof checkAdminUserRateLimit>[0],
          { userId: 'u1', endpoint: 'calendar_ics', maxRequests: 60, windowSeconds: 300 },
        ),
      ).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('checkUserRateLimit aplica allowed, exceeded, degradación pre-003 y fail-closed', async () => {
    const okClient = { rpc: async () => ({ data: true, error: null }) };
    expect(
      await checkUserRateLimit(
        okClient as unknown as Parameters<typeof checkUserRateLimit>[0],
        { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
      ),
    ).toBe('allowed');

    const exceededClient = { rpc: async () => ({ data: false, error: null }) };
    expect(
      await checkUserRateLimit(
        exceededClient as unknown as Parameters<typeof checkUserRateLimit>[0],
        { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
      ),
    ).toBe('exceeded');

    const missingPgrst202 = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'does not exist' } }),
    };
    expect(
      await checkUserRateLimit(
        missingPgrst202 as unknown as Parameters<typeof checkUserRateLimit>[0],
        { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
      ),
    ).toBe('allowed');

    const missing42883 = {
      rpc: async () => ({ data: null, error: { code: '42883', message: 'function check_rate_limit does not exist' } }),
    };
    expect(
      await checkUserRateLimit(
        missing42883 as unknown as Parameters<typeof checkUserRateLimit>[0],
        { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
      ),
    ).toBe('allowed');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const dbErrorClient = {
        rpc: async () => ({ data: null, error: { message: 'connection timeout' } }),
      };
      expect(
        await checkUserRateLimit(
          dbErrorClient as unknown as Parameters<typeof checkUserRateLimit>[0],
          { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
        ),
      ).toBe('unavailable');

      const nonBooleanClient = {
        rpc: async () => ({ data: null, error: null }),
      };
      expect(
        await checkUserRateLimit(
          nonBooleanClient as unknown as Parameters<typeof checkUserRateLimit>[0],
          { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
        ),
      ).toBe('unavailable');

      const throwingClient = {
        rpc: async () => {
          throw new Error('network failure');
        },
      };
      expect(
        await checkUserRateLimit(
          throwingClient as unknown as Parameters<typeof checkUserRateLimit>[0],
          { endpoint: 'ai_quick_capture', maxRequests: 20, windowSeconds: 300 },
        ),
      ).toBe('unavailable');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('030_atomic_rate_limit.sql define SECURITY DEFINER, search_path y permisos mínimos', () => {
    const sqlPath = path.join(process.cwd(), 'supabase/migrations/030_atomic_rate_limit.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = public');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.check_admin_rate_limit(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.check_admin_rate_limit(uuid, text, integer, integer) TO service_role');
  });

  it('GET /api/calendar/ics devuelve 429 al exceder el límite por IP', async () => {
    const { GET } = await import('@/app/api/calendar/ics/route');
    for (let i = 0; i < 30; i++) {
      const req = new NextRequest('http://localhost/api/calendar/ics?token=invalid', {
        headers: { 'x-forwarded-for': '203.0.113.9' },
      });
      const res = await GET(req);
      expect(res.status).toBe(401);
    }

    const blockedReq = new NextRequest('http://localhost/api/calendar/ics?token=invalid', {
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    const blockedRes = await GET(blockedReq);
    expect(blockedRes.status).toBe(429);
  });

  it('GET /api/cron/reminders omite endpoints push no seguros (SSRF) sin enviar notificación', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T11:35:00.000Z')); // 12:35 Europe/Madrid

    process.env.CRON_SECRET = 'cron-secret-test';
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'pub';
    process.env.VAPID_PRIVATE_KEY = 'priv';

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      mockCreateAdminClient.mockReturnValue({
        from: vi.fn((table: string) => {
          if (table === 'push_subscriptions') {
            return {
              select: async () => ({
                data: [
                  {
                    id: 'sub-unsafe-1',
                    user_id: 'u1',
                    endpoint: 'http://127.0.0.1:8080/internal',
                    p256dh: 'p',
                    auth: 'a',
                  },
                ],
                error: null,
              }),
            };
          }
          if (table === 'user_settings') {
            return {
              select: () => ({
                in: async () => ({
                  data: [{ user_id: 'u1', timezone: 'Europe/Madrid', show_medications: true }],
                  error: null,
                }),
              }),
            };
          }
          if (table === 'medications') {
            return {
              select: () => ({
                eq: () => ({
                  eq: async () => ({
                    data: [
                      {
                        id: 'med-1',
                        name: 'Ibuprofeno',
                        dosage: '600mg',
                        schedule_times: ['12:30'],
                        days_of_week: null,
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                is: async () => ({ data: [], error: null }),
                eq: () => ({
                  eq: async () => ({ data: [], error: null }),
                }),
              }),
            }),
            insert: () => ({
              select: () => ({
                single: async () => ({ data: { id: 'log-1' }, error: null }),
              }),
            }),
            delete: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }),
      });

      const { GET } = await import('@/app/api/cron/reminders/route');
      const req = new Request('http://localhost/api/cron/reminders', {
        headers: { authorization: 'Bearer cron-secret-test' },
      });
      const res = await GET(req);
      expect(res.status).toBe(200);
      expect(mockSendNotification).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        'Suscripción push omitida por endpoint no seguro.',
        { subscriptionId: 'sub-unsafe-1' },
      );
    } finally {
      warnSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
