/**
 * Lectura perezosa (lazy) de variables públicas de Supabase en tiempo de ejecución.
 * Evita que `next build` falle cuando aún no existe `.env.local`.
 */
export interface SupabasePublicEnv {
  url: string;
  anonKey: string;
}

export function getSupabasePublicEnv(): SupabasePublicEnv {
  const runtimeEnv = process.env;
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || runtimeEnv['NEXT_PUBLIC_SUPABASE_URL'];
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    runtimeEnv['NEXT_PUBLIC_SUPABASE_ANON_KEY'];

  if (!url || !anonKey) {
    throw new Error(
      'Faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY en el entorno.',
    );
  }

  return { url, anonKey };
}
