import { createBrowserClient } from '@supabase/ssr';
import { createClient as createSupabaseJsClient } from '@supabase/supabase-js';
import { getSupabasePublicEnv } from '@/lib/env';

/**
 * Cliente Supabase para componentes de navegador.
 */
export function createClient() {
  const { url, anonKey } = getSupabasePublicEnv();
  return createBrowserClient(url, anonKey);
}

/**
 * Cliente sin cookies PKCE (flowType: 'implicit') para solicitudes de recuperación de contraseña.
 * Evita que el enlace caduque al abrirse en otro teléfono, navegador o visor de correo distinto.
 */
export function createRecoveryClient() {
  const { url, anonKey } = getSupabasePublicEnv();
  return createSupabaseJsClient(url, anonKey, {
    auth: {
      flowType: 'implicit',
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
