import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import {
  generateScheduleShareToken,
  hashScheduleShareToken,
} from '@/lib/security/scheduleShareToken';

const uuidSchema = z.string().uuid();

const createTokenBodySchema = z
  .object({
    expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  })
  .optional();

function resolveShareOrigin(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Continuar con el origen de la petición
    }
  }
  return new URL(request.url).origin;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ employeeId: string }> },
) {
  const { employeeId } = await context.params;
  if (!uuidSchema.safeParse(employeeId).success) {
    return NextResponse.json({ error: 'Identificador de empleado no válido.' }, { status: 400 });
  }

  let parsedBody: { expiresInDays?: number | null } | undefined;
  try {
    const rawText = await request.text();
    if (rawText.trim()) {
      const json = JSON.parse(rawText) as unknown;
      const bodyResult = createTokenBodySchema.safeParse(json);
      if (!bodyResult.success) {
        return NextResponse.json({ error: 'Parámetros de caducidad no válidos.' }, { status: 400 });
      }
      parsedBody = bodyResult.data;
    }
  } catch {
    return NextResponse.json({ error: 'Cuerpo JSON no válido.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Sesión requerida.' }, { status: 401 });
  }

  const { data: employee, error: empError } = await supabase
    .from('employees')
    .select('id, organization_id, user_id')
    .eq('id', employeeId)
    .maybeSingle();

  if (empError || !employee) {
    return NextResponse.json({ error: 'Empleado no encontrado o sin permisos.' }, { status: 404 });
  }

  if (employee.user_id !== null) {
    return NextResponse.json(
      { error: 'Este empleado ya tiene una cuenta vinculada en Daybook.' },
      { status: 409 },
    );
  }

  const nowIso = new Date().toISOString();
  const { error: revokeError } = await supabase
    .from('employee_schedule_tokens')
    .update({ revoked_at: nowIso })
    .eq('employee_id', employee.id)
    .is('revoked_at', null);

  if (revokeError) {
    return NextResponse.json(
      { error: 'No tienes permisos para gestionar enlaces de este empleado.' },
      { status: 403 },
    );
  }

  const rawToken = generateScheduleShareToken();
  const tokenHash = hashScheduleShareToken(rawToken);
  const expiresInDays = parsedBody?.expiresInDays === undefined ? 90 : parsedBody.expiresInDays;
  const expiresAt =
    expiresInDays === null
      ? null
      : new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString();

  const { data: inserted, error: insertError } = await supabase
    .from('employee_schedule_tokens')
    .insert({
      organization_id: employee.organization_id,
      employee_id: employee.id,
      token_hash: tokenHash,
      created_by: user.id,
      expires_at: expiresAt,
    })
    .select('expires_at, created_at')
    .single();

  if (insertError || !inserted) {
    return NextResponse.json(
      { error: 'No se pudo generar el enlace compartido.' },
      { status: 403 },
    );
  }

  const origin = resolveShareOrigin(request);
  const shareUrl = `${origin}/schedule/share?token=${encodeURIComponent(rawToken)}`;

  return NextResponse.json(
    {
      shareUrl,
      expiresAt: inserted.expires_at,
      createdAt: inserted.created_at,
    },
    {
      status: 201,
      headers: {
        'Cache-Control': 'no-store, private',
      },
    },
  );
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ employeeId: string }> },
) {
  const { employeeId } = await context.params;
  if (!uuidSchema.safeParse(employeeId).success) {
    return NextResponse.json({ error: 'Identificador de empleado no válido.' }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Sesión requerida.' }, { status: 401 });
  }

  const { error: revokeError } = await supabase
    .from('employee_schedule_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('employee_id', employeeId)
    .is('revoked_at', null);

  if (revokeError) {
    return NextResponse.json(
      { error: 'No se pudo revocar el enlace compartido.' },
      { status: 403 },
    );
  }

  return NextResponse.json(
    { revoked: true },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, private',
      },
    },
  );
}
