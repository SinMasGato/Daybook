import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
    },
  })),
}));

import { POST as parseScreenshotPost } from '../app/api/ai/parse-screenshot/route';
import {
  DELETE as pushSubscribeDelete,
  POST as pushSubscribePost,
} from '../app/api/push/subscribe/route';
import { POST as pushTestPost } from '../app/api/push/test/route';

describe('Protección de autenticación en endpoints API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('POST /api/ai/parse-screenshot devuelve 401 sin sesión', async () => {
    const req = new Request('http://localhost/api/ai/parse-screenshot', {
      method: 'POST',
    });
    const res = await parseScreenshotPost(req);
    expect(res.status).toBe(401);
  });

  it('POST /api/push/subscribe devuelve 401 sin sesión', async () => {
    const req = new Request('http://localhost/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const res = await pushSubscribePost(req);
    expect(res.status).toBe(401);
  });

  it('DELETE /api/push/subscribe devuelve 401 sin sesión', async () => {
    const req = new Request('http://localhost/api/push/subscribe', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const res = await pushSubscribeDelete(req);
    expect(res.status).toBe(401);
  });

  it('POST /api/push/test devuelve 401 sin sesión', async () => {
    const res = await pushTestPost();
    expect(res.status).toBe(401);
  });
});
