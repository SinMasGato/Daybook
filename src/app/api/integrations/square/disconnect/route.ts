import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireOrgAdminMfa } from '@/lib/integrations/square/auth';
import { disconnectSquareIntegration } from '@/lib/integrations/square/squareService';
import { squareDisconnectBodySchema } from '@/lib/validation/square';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const parsed = squareDisconnectBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Datos de desconexión inválidos.' },
      { status: 400 },
    );
  }

  const auth = await requireOrgAdminMfa({
    organizationId: parsed.data.organizationId,
    allowedRoles: ['owner'],
  });
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const adminClient = createAdminClient();
    await disconnectSquareIntegration(adminClient, parsed.data.organizationId, auth.userId);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: 'No se pudo desconectar Square POS.' },
      { status: 500 },
    );
  }
}
