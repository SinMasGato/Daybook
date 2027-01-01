import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateScheduleShareToken,
  hashScheduleShareToken,
  isValidScheduleShareToken,
} from '@/lib/security/scheduleShareToken';

const mockCheckInMemoryIpRateLimit = vi.fn();
const mockCheckAdminUserRateLimit = vi.fn();
const mockCreateAdminClient = vi.fn();

vi.mock('@/lib/security/rate-limit', () => ({
  getClientIp: () => '198.51.100.42',
  checkInMemoryIpRateLimit: (...args: unknown[]) => mockCheckInMemoryIpRateLimit(...args),
  checkAdminUserRateLimit: (...args: unknown[]) => mockCheckAdminUserRateLimit(...args),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockCreateAdminClient(),
}));

import { GET } from '@/app/api/schedule/public/route';

describe('scheduleShareToken helpers', () => {
  it('genera tokens válidos y hashes SHA-256 deterministas de 64 hex distintos del token', () => {
    const token = generateScheduleShareToken();
    expect(isValidScheduleShareToken(token)).toBe(true);

    const hashA = hashScheduleShareToken(token);
    const hashB = hashScheduleShareToken(token);
    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(token);
    expect(isValidScheduleShareToken('corto')).toBe(false);
  });
});

describe('GET /api/schedule/public', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckInMemoryIpRateLimit.mockReturnValue(true);
    mockCheckAdminUserRateLimit.mockResolvedValue(true);
  });

  it('devuelve 401 con token inválido o revocado/expirado', async () => {
    const reqInvalid = new NextRequest('https://daybook.test/api/schedule/public?token=bad');
    const resInvalid = await GET(reqInvalid);
    expect(resInvalid.status).toBe(401);

    const validToken = generateScheduleShareToken();
    mockCreateAdminClient.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            is: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'tok-1',
                  organization_id: 'org-1',
                  employee_id: 'emp-1',
                  created_by: 'user-1',
                  expires_at: '2020-01-01T00:00:00.000Z',
                  revoked_at: null,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    });

    const reqExpired = new NextRequest(
      `https://daybook.test/api/schedule/public?token=${validToken}`,
    );
    const resExpired = await GET(reqExpired);
    expect(resExpired.status).toBe(401);
  });

  it('devuelve 429 al exceder el límite por IP o por usuario', async () => {
    mockCheckInMemoryIpRateLimit.mockReturnValue(false);
    const validToken = generateScheduleShareToken();
    const req = new NextRequest(`https://daybook.test/api/schedule/public?token=${validToken}`);
    const res = await GET(req);
    expect(res.status).toBe(429);
  });

  it('devuelve 200 únicamente con turnos del employee_id y sin notes/user_id/email/phone', async () => {
    const validToken = generateScheduleShareToken();

    mockCreateAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table === 'employee_schedule_tokens') {
          return {
            select: () => ({
              eq: () => ({
                is: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: 'tok-1',
                      organization_id: 'org-1',
                      employee_id: 'emp-1',
                      created_by: 'user-1',
                      expires_at: null,
                      revoked_at: null,
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'employees') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: 'emp-1', full_name: 'Lucía Gómez', organization_id: 'org-1' },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'organizations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 'org-1', name: 'Restaurante Sol' },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                gte: () => ({
                  lte: () => ({
                    order: async () => ({
                      data: [
                        {
                          id: 'ev-1',
                          title: 'Turno Sala',
                          start_time: '2027-01-02T09:00:00.000Z',
                          end_time: '2027-01-02T17:00:00.000Z',
                          break_minutes: 30,
                          shift_type: 'regular',
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      },
    });

    const req = new NextRequest(`https://daybook.test/api/schedule/public?token=${validToken}`);
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.employeeName).toBe('Lucía Gómez');
    expect(json.organizationName).toBe('Restaurante Sol');
    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain('notes');
    expect(serialized).not.toContain('user_id');
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain('phone');
  });
});

describe('Seguridad SQL 034_employee_public_schedule_tokens.sql', () => {
  it('contiene RLS, check_mfa_aal(), constraint de token_hash y REVOKE ALL FROM PUBLIC, anon', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/034_employee_public_schedule_tokens.sql'),
      'utf8',
    );
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('public.check_mfa_aal()');
    expect(sql).toContain("token_hash ~ '^[a-f0-9]{64}$'");
    expect(sql).toContain('REVOKE ALL ON public.employee_schedule_tokens FROM PUBLIC, anon');
  });
});
