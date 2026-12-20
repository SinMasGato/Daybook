import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/health/route';

describe('GET /api/health', () => {
  it('devuelve 200 con { ok: true, service: "daybook" }', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; service: string; timestamp: string };
    expect(body.ok).toBe(true);
    expect(body.service).toBe('daybook');
    expect(typeof body.timestamp).toBe('string');
  });
});
