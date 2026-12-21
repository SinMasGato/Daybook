import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSquareConfig, isSquareConfigured } from '@/lib/integrations/square/config';
import { verifySquareWebhookSignature } from '@/lib/integrations/square/client';
import { processSquareWebhookEvent } from '@/lib/integrations/square/squareService';
import { squareWebhookEnvelopeSchema } from '@/lib/validation/square';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isSquareConfigured()) {
    return NextResponse.json({ error: 'Integración Square no configurada.' }, { status: 503 });
  }

  const config = getSquareConfig();
  if (!config.webhookSignatureKey || !config.webhookNotificationUrl) {
    return NextResponse.json(
      { error: 'Webhooks de Square no configurados en el servidor.' },
      { status: 503 },
    );
  }

  const rawBody = await request.text();
  const signatureHeader = request.headers.get('x-square-hmacsha256-signature');
  const isValidSignature = verifySquareWebhookSignature({
    signatureHeader,
    rawBody,
    signatureKey: config.webhookSignatureKey,
    notificationUrl: config.webhookNotificationUrl,
  });

  if (!isValidSignature) {
    return NextResponse.json({ error: 'Firma HMAC de webhook inválida.' }, { status: 401 });
  }

  let jsonPayload: unknown;
  try {
    jsonPayload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const parsed = squareWebhookEnvelopeSchema.safeParse(jsonPayload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Formato de webhook inválido.' },
      { status: 400 },
    );
  }

  try {
    const adminClient = createAdminClient();
    const result = await processSquareWebhookEvent(adminClient, parsed.data, rawBody);
    return NextResponse.json({ ok: true, ...result });
  } catch {
    return NextResponse.json(
      { error: 'No se pudo procesar el evento del webhook.' },
      { status: 500 },
    );
  }
}
