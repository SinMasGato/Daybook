import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { ShiftType } from '@/types/database';

export const SCHEDULE_SHARE_TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;

export function generateScheduleShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashScheduleShareToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isValidScheduleShareToken(token: string): boolean {
  return SCHEDULE_SHARE_TOKEN_REGEX.test(token);
}

const publicShiftSchema = z.object({
  id: z.string(),
  title: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  breakMinutes: z.number().int().nonnegative(),
  shiftType: z.enum(['regular', 'split', 'night']),
});

const publicSchedulePayloadSchema = z.object({
  employeeName: z.string(),
  organizationName: z.string(),
  expiresAt: z.string().nullable(),
  shifts: z.array(publicShiftSchema),
});

export type PublicScheduleShift = z.infer<typeof publicShiftSchema>;
export type PublicSchedulePayload = z.infer<typeof publicSchedulePayloadSchema>;

/**
 * Construye el payload público de solo lectura con proyección mínima
 * (sin notas, email, teléfono, user_id ni turnos de otros empleados).
 */
export function buildPublicSchedulePayload(params: {
  employeeName: string;
  organizationName: string;
  expiresAt: string | null;
  events: ReadonlyArray<{
    id: string;
    title: string;
    start_time: string;
    end_time: string;
    break_minutes?: number | null;
    shift_type?: ShiftType | null;
  }>;
}): PublicSchedulePayload {
  const shifts: PublicScheduleShift[] = params.events
    .map((ev) => ({
      id: ev.id,
      title: ev.title,
      startTime: ev.start_time,
      endTime: ev.end_time,
      breakMinutes: typeof ev.break_minutes === 'number' && ev.break_minutes >= 0 ? ev.break_minutes : 0,
      shiftType: (ev.shift_type ?? 'regular') as ShiftType,
    }))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  return publicSchedulePayloadSchema.parse({
    employeeName: params.employeeName,
    organizationName: params.organizationName,
    expiresAt: params.expiresAt,
    shifts,
  });
}
