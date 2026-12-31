import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockGetUser = vi.fn();
const mockGetAuthenticatorAssuranceLevel = vi.fn();
const mockLimit = vi.fn();

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: {
      getUser: mockGetUser,
      mfa: {
        getAuthenticatorAssuranceLevel: mockGetAuthenticatorAssuranceLevel,
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            in: () => ({
              eq: () => ({
                limit: mockLimit,
              }),
            }),
          }),
        }),
      }),
    }),
  }),
}));

import { proxy } from '@/proxy';

describe('proxy MFA y consulta de memberships en aal1/aal2', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
          factors: [],
        },
      },
      error: null,
    });
  });

  it('consulta memberships en aal1 sin depender de cookies de rol y exige MFA si es mando', async () => {
    mockGetAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: 'aal1', nextLevel: 'aal1' },
    });
    mockLimit.mockResolvedValue({
      data: [{ id: 'mem-1', organizations: { mode: 'company' } }],
      error: null,
    });

    const req = new NextRequest('https://daybook.test/team');
    const res = await proxy(req);

    expect(mockLimit).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/settings/mfa-setup');
  });

  it('omite la consulta de memberships cuando la sesión ya está en aal2', async () => {
    mockGetAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: 'aal2', nextLevel: 'aal2' },
    });

    const req = new NextRequest('https://daybook.test/team');
    const res = await proxy(req);

    expect(mockLimit).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
  });
});
