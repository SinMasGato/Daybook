import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

interface InMemoryRateLimitEntry {
  count: number;
  resetAt: number;
}

const MAX_IN_MEMORY_ENTRIES = 2000;
const inMemoryRateLimitStore = new Map<string, InMemoryRateLimitEntry>();

/**
 * Limita peticiones por clave en memoria con tope acotado y limpieza de ventanas expiradas.
 */
export function checkInMemoryIpRateLimit(params: {
  key: string;
  maxRequests: number;
  windowSeconds: number;
  nowMs?: number;
}): boolean {
  const { key, maxRequests, windowSeconds, nowMs = Date.now() } = params;
  const windowMs = windowSeconds * 1000;

  if (inMemoryRateLimitStore.size >= MAX_IN_MEMORY_ENTRIES) {
    for (const [entryKey, entry] of inMemoryRateLimitStore.entries()) {
      if (entry.resetAt <= nowMs) {
        inMemoryRateLimitStore.delete(entryKey);
      }
    }
    if (inMemoryRateLimitStore.size >= MAX_IN_MEMORY_ENTRIES) {
      const oldestKey = inMemoryRateLimitStore.keys().next().value;
      if (oldestKey !== undefined) {
        inMemoryRateLimitStore.delete(oldestKey);
      }
    }
  }

  const current = inMemoryRateLimitStore.get(key);
  if (!current || current.resetAt <= nowMs) {
    inMemoryRateLimitStore.set(key, { count: 1, resetAt: nowMs + windowMs });
    return true;
  }

  if (current.count >= maxRequests) {
    return false;
  }

  current.count += 1;
  return true;
}

/**
 * Limita peticiones por usuario usando la tabla `api_rate_limits` con fail-open ante errores de DB.
 */
export async function checkAdminUserRateLimit(
  admin: SupabaseClient<Database>,
  params: {
    userId: string;
    endpoint: string;
    maxRequests: number;
    windowSeconds: number;
    nowMs?: number;
  },
): Promise<boolean> {
  const { userId, endpoint, maxRequests, windowSeconds, nowMs = Date.now() } = params;
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(nowMs / windowMs) * windowMs).toISOString();

  try {
    const { data: existing, error: selectError } = await admin
      .from('api_rate_limits')
      .select('request_count')
      .eq('user_id', userId)
      .eq('endpoint', endpoint)
      .eq('window_start', windowStart)
      .maybeSingle();

    if (selectError) {
      return true;
    }

    if (!existing) {
      await admin.from('api_rate_limits').insert({
        user_id: userId,
        endpoint,
        window_start: windowStart,
        request_count: 1,
      });
      return true;
    }

    const nextCount = (existing.request_count ?? 0) + 1;
    await admin
      .from('api_rate_limits')
      .update({ request_count: nextCount })
      .eq('user_id', userId)
      .eq('endpoint', endpoint)
      .eq('window_start', windowStart);

    return nextCount <= maxRequests;
  } catch {
    return true;
  }
}

export function resetInMemoryRateLimitStoreForTests(): void {
  inMemoryRateLimitStore.clear();
}
