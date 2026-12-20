import { NextResponse } from 'next/server';
import * as webpush from 'web-push';
import { createClient } from '@/lib/supabase/server';
import { isSafePushEndpoint } from '@/lib/security/push-endpoint';

export const dynamic = 'force-dynamic';

export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  // Límite distribuido en Supabase (fail-open si la migración 003 aún no está aplicada).
  try {
    const { data: allowed, error: rateLimitError } = await supabase.rpc('check_rate_limit', {
      p_endpoint: 'push_test',
      p_max_requests: 5,
      p_window_seconds: 300,
    });
    if (!rateLimitError && allowed === false) {
      return NextResponse.json(
        {
          error:
            'Has superado el límite temporal de avisos de prueba (5 cada 5 minutos). Espera un poco.',
        },
        { status: 429 },
      );
    }
  } catch {
    // Fail-open: no bloquear el servicio si la RPC aún no existe.
  }

  const vapidPublic = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT ?? 'mailto:admin@daybook.local';

  if (!vapidPublic || !vapidPrivate) {
    return NextResponse.json(
      { error: 'Faltan claves VAPID en el servidor.' },
      { status: 503 },
    );
  }

  const { data: subscriptions, error: subsError } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', user.id);

  if (subsError) {
    return NextResponse.json(
      { error: 'No se pudieron consultar tus suscripciones.' },
      { status: 500 },
    );
  }

  if (!subscriptions || subscriptions.length === 0) {
    return NextResponse.json(
      { error: 'No tienes ningún dispositivo suscrito a los avisos.' },
      { status: 404 },
    );
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const payload = JSON.stringify({
    title: 'Daybook',
    body: '¡Avisos activos! Así recibirás tus recordatorios.',
    url: '/',
  });

  let sent = 0;
  let cleaned = 0;

  for (const sub of subscriptions) {
    if (!isSafePushEndpoint(sub.endpoint)) {
      continue;
    }
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payload,
      );
      sent += 1;
    } catch (err: unknown) {
      const statusCode =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? (err as { statusCode?: number }).statusCode
          : undefined;
      if (statusCode === 404 || statusCode === 410) {
        await supabase
          .from('push_subscriptions')
          .delete()
          .eq('id', sub.id)
          .eq('user_id', user.id);
        cleaned += 1;
      }
    }
  }

  return NextResponse.json({ sent, cleaned });
}
