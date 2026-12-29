'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { ACTIVE_ORG_COOKIE_NAME } from '@/lib/services/organizationService';
import {
  getCurrentUserOrganizations,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
import type { Result } from '@/lib/types/result';

const organizationIdSchema = z.string().uuid('Organización no válida.');

/**
 * Persiste en cookie HTTP-only la organización activa seleccionada por el usuario
 * tras verificar que pertenece a sus membresías reales (anti-IDOR).
 */
export async function setActiveOrganizationAction(
  organizationId: string,
): Promise<Result<{ activeOrgId: string }>> {
  const parsed = organizationIdSchema.safeParse(organizationId);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Organización no válida.',
      code: 'VALIDATION_ERROR',
    };
  }

  await requireAuthenticatedUser();
  const orgsResult = await getCurrentUserOrganizations();
  if (!orgsResult.ok) {
    return {
      ok: false,
      error: orgsResult.error,
      code: orgsResult.code,
    };
  }

  const isMember = orgsResult.data.some((org) => org.id === parsed.data);
  if (!isMember) {
    return {
      ok: false,
      error: 'No tienes acceso a esa organización.',
      code: 'FORBIDDEN',
    };
  }

  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_ORG_COOKIE_NAME, parsed.data, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 90,
  });

  revalidatePath('/', 'layout');

  return {
    ok: true,
    data: { activeOrgId: parsed.data },
  };
}
