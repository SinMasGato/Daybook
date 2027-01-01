import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  checkAdminUserRateLimit,
  checkInMemoryIpRateLimit,
} from '@/lib/security/rate-limit';
import {
  buildPublicSchedulePayload,
  hashScheduleShareToken,
  isValidScheduleShareToken,
} from '@/lib/security/scheduleShareToken';

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store, private',
  'X-Robots-Tag': 'noindex, nofollow',
} as const;

export async function GET(request: NextRequest) {
  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  if (
    !checkInMemoryIpRateLimit({
      key: `schedule_public_ip:${clientIp}`,
      maxRequests: 40,
      windowSeconds: 300,
    })
  ) {
    return NextResponse.json(
      { error: 'Demasiadas solicitudes. Inténtalo en unos minutos.' },
      { status: 429, headers: SECURITY_HEADERS },
    );
  }

  const token = request.nextUrl.searchParams.get('token')?.trim() ?? '';
  if (!isValidScheduleShareToken(token)) {
    return NextResponse.json(
      { error: 'Enlace no válido o caducado.' },
      { status: 401, headers: SECURITY_HEADERS },
    );
  }

  const tokenHash = hashScheduleShareToken(token);
  const admin = createAdminClient();

  const { data: tokenRow, error: tokenError } = await admin
    .from('employee_schedule_tokens')
    .select('id, organization_id, employee_id, created_by, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .is('revoked_at', null)
    .maybeSingle();

  if (tokenError || !tokenRow) {
    return NextResponse.json(
      { error: 'Enlace no válido o revocado.' },
      { status: 401, headers: SECURITY_HEADERS },
    );
  }

  if (tokenRow.expires_at && Date.parse(tokenRow.expires_at) <= Date.now()) {
    return NextResponse.json(
      { error: 'Este enlace ha caducado.' },
      { status: 401, headers: SECURITY_HEADERS },
    );
  }

  const allowed = await checkAdminUserRateLimit(admin, {
    userId: tokenRow.created_by,
    endpoint: `schedule_public:${tokenHash.slice(0, 16)}`,
    maxRequests: 90,
    windowSeconds: 300,
  });

  if (!allowed) {
    return NextResponse.json(
      { error: 'Límite temporal de consultas alcanzado.' },
      { status: 429, headers: SECURITY_HEADERS },
    );
  }

  const nowMs = Date.now();
  const windowStartIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
  const windowEndIso = new Date(nowMs + 45 * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: employee }, { data: org }, { data: events, error: eventsError }] =
    await Promise.all([
      admin
        .from('employees')
        .select('id, full_name, organization_id')
        .eq('id', tokenRow.employee_id)
        .eq('organization_id', tokenRow.organization_id)
        .maybeSingle(),
      admin
        .from('organizations')
        .select('id, name')
        .eq('id', tokenRow.organization_id)
        .maybeSingle(),
      admin
        .from('events')
        .select('id, title, start_time, end_time, break_minutes, shift_type')
        .eq('organization_id', tokenRow.organization_id)
        .eq('employee_id', tokenRow.employee_id)
        .gte('end_time', windowStartIso)
        .lte('start_time', windowEndIso)
        .order('start_time', { ascending: true }),
    ]);

  if (!employee || !org || eventsError) {
    return NextResponse.json(
      { error: 'No se pudo cargar el cuadrante.' },
      { status: 404, headers: SECURITY_HEADERS },
    );
  }

  const payload = buildPublicSchedulePayload({
    employeeName: employee.full_name,
    organizationName: org.name,
    expiresAt: tokenRow.expires_at,
    events: events ?? [],
  });

  return NextResponse.json(payload, { status: 200, headers: SECURITY_HEADERS });
}
