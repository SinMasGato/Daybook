import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireOrgAdminMfa } from '@/lib/integrations/square/auth';
import { isSquareConfigured } from '@/lib/integrations/square/config';
import { syncSquareOrganization } from '@/lib/integrations/square/squareService';
import { squareSyncBodySchema } from '@/lib/validation/square';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON inválido.' }, { status: 400 });
  }

  const parsed = squareSyncBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Datos de sincronización inválidos.' },
      { status: 400 },
    );
  }

  const auth = await requireOrgAdminMfa({
    organizationId: parsed.data.organizationId,
    allowedRoles: ['owner', 'manager'],
  });
  if (!auth.ok) {
    return auth.response;
  }

  if (!isSquareConfigured()) {
    return NextResponse.json(
      { error: 'Square POS no está configurado en el servidor.' },
      { status: 503 },
    );
  }

  try {
    const adminClient = createAdminClient();
    const summary = await syncSquareOrganization(adminClient, parsed.data.organizationId, {
      daysBack: parsed.data.daysBack,
      daysAhead: parsed.data.daysAhead,
      actorId: auth.userId,
    });
    return NextResponse.json({ ok: true, summary });
  } catch {
    console.error('Error al sincronizar Square POS.', {
      organizationId: parsed.data.organizationId,
    });
    return NextResponse.json(
      { error: 'No se pudo sincronizar Square POS.' },
      { status: 500 },
    );
  }
}
