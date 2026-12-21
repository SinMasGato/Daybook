import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireOrgAdminMfa } from '@/lib/integrations/square/auth';
import { isSquareConfigured } from '@/lib/integrations/square/config';
import { getSquareIntegrationStatus } from '@/lib/integrations/square/squareService';
import { squareConnectQuerySchema } from '@/lib/validation/square';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
  const parsed = squareConnectQuerySchema.safeParse({ organizationId });
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Parámetro organizationId inválido.' },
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
    return NextResponse.json({
      configured: false,
      connected: false,
      merchantId: null,
      locationIds: [],
      lastSyncAt: null,
      lastError: null,
      tokenExpiresAt: null,
    });
  }

  try {
    const adminClient = createAdminClient();
    const status = await getSquareIntegrationStatus(adminClient, parsed.data.organizationId);
    return NextResponse.json(status);
  } catch {
    return NextResponse.json(
      { error: 'No se pudo consultar el estado de Square POS.' },
      { status: 500 },
    );
  }
}
