import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { isMissingSchemaError } from '@/lib/services/organizationService';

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
 * Limita peticiones por usuario de forma atómica mediante la RPC `check_admin_rate_limit`.
 * Degrada a `true` solo si la migración 030 aún no existe (`isMissingSchemaError`);
 * ante cualquier otro error operativo de DB o excepción devuelve `false` (fail-closed).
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
  // El cálculo de ventana reside ahora atómicamente en PostgreSQL; `nowMs` se conserva por compatibilidad de firma.
  const { userId, endpoint, maxRequests, windowSeconds } = params;

  try {
    const { data, error } = await admin.rpc('check_admin_rate_limit', {
      p_user_id: userId,
      p_endpoint: endpoint,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (error) {
      if (isMissingSchemaError(error)) {
        return true;
      }
      console.warn('Error en check_admin_rate_limit; aplicando fail-closed.', {
        endpoint,
      });
      return false;
    }

    return data === true;
  } catch {
    console.warn('Excepción en check_admin_rate_limit; aplicando fail-closed.', {
      endpoint,
    });
    return false;
  }
}

export function resetInMemoryRateLimitStoreForTests(): void {
  inMemoryRateLimitStore.clear();
}

export type UserRateLimitResult = 'allowed' | 'exceeded' | 'unavailable';

/**
 * Limita peticiones por usuario mediante la RPC atómica `check_rate_limit` (migración 003)
 * usando el cliente autenticado del usuario (sin elevar privilegios a `service_role`).
 * Solo degrada a `'allowed'` si la migración aún no existe (`isMissingSchemaError`);
 * ante cualquier otro error operativo de BD, respuesta inesperada o excepción devuelve
 * `'unavailable'` (fail-closed) para impedir consumo ilimitado de cuota de Gemini.
 */
export async function checkUserRateLimit(
  supabase: SupabaseClient<Database>,
  params: {
    endpoint: string;
    maxRequests: number;
    windowSeconds: number;
  },
): Promise<UserRateLimitResult> {
  const { endpoint, maxRequests, windowSeconds } = params;

  try {
    const { data, error } = await supabase.rpc('check_rate_limit', {
      p_endpoint: endpoint,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (error) {
      if (isMissingSchemaError(error)) {
        return 'allowed';
      }
      console.warn('Error en check_rate_limit; aplicando fail-closed.', {
        endpoint,
      });
      return 'unavailable';
    }

    if (data === true) {
      return 'allowed';
    }

    if (data === false) {
      return 'exceeded';
    }

    return 'unavailable';
  } catch {
    console.warn('Excepción en check_rate_limit; aplicando fail-closed.', {
      endpoint,
    });
    return 'unavailable';
  }
}
