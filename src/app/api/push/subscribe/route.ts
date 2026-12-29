import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { isSafePushEndpoint } from '@/lib/security/push-endpoint';

export const dynamic = 'force-dynamic';

const subscribeSchema = z.object({
  endpoint: z
    .string()
    .min(1)
    .max(2048)
    .refine(isSafePushEndpoint, {
      message: 'El endpoint push debe ser una URL HTTPS externa válida.',
    }),
  keys: z.object({
    p256dh: z.string().min(1).max(512),
    auth: z.string().min(1).max(256),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z
    .string()
    .min(1)
    .max(2048)
    .refine(isSafePushEndpoint, {
      message: 'El endpoint push debe ser una URL HTTPS externa válida.',
    }),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const { data: allowed, error: rateLimitError } = await supabase.rpc('check_rate_limit', {
    p_endpoint: 'push_subscribe',
    p_max_requests: 20,
    p_window_seconds: 300,
  });

  if (!rateLimitError && allowed === false) {
    return NextResponse.json(
      { error: 'Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.' },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 });
  }

  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Suscripción push inválida.' }, { status: 400 });
  }

  const userAgent = request.headers.get('user-agent') ?? null;

  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      user_agent: userAgent,
    },
    { onConflict: 'endpoint' },
  );

  if (error) {
    return NextResponse.json(
      { error: 'No se pudo guardar la suscripción push.' },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const { data: allowed, error: rateLimitError } = await supabase.rpc('check_rate_limit', {
    p_endpoint: 'push_unsubscribe',
    p_max_requests: 20,
    p_window_seconds: 300,
  });

  if (!rateLimitError && allowed === false) {
    return NextResponse.json(
      { error: 'Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.' },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 });
  }

  const parsed = unsubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Endpoint inválido.' }, { status: 400 });
  }

  const { error } = await supabase
    .from('push_subscriptions')
    .delete()
    .eq('user_id', user.id)
    .eq('endpoint', parsed.data.endpoint);

  if (error) {
    return NextResponse.json(
      { error: 'No se pudo eliminar la suscripción push.' },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}
