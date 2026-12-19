import { createBrowserClient } from '@supabase/ssr';
import { getSupabasePublicEnv } from '@/lib/env';

/**
 * Cliente Supabase para componentes de navegador.
 */
export function createClient() {
  const { url, anonKey } = getSupabasePublicEnv();
  return createBrowserClient(url, anonKey);
}
