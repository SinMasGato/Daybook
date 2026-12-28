import { z } from 'zod';

const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Esquema Zod para crear y editar medicamentos con horarios HH:MM únicos y ordenados.
 */
export const medicationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'El nombre del medicamento es obligatorio.')
      .max(100, 'El nombre no puede superar los 100 caracteres.'),
    dosage: z
      .string()
      .trim()
      .max(100, 'La dosis no puede superar los 100 caracteres.')
      .nullable()
      .optional(),
    is_prn: z.boolean().default(false),
    schedule_times: z
      .array(z.string().regex(TIME_HH_MM_REGEX, 'Usa formato de hora HH:MM (ej. 08:30).'))
      .transform((times) => Array.from(new Set(times)).sort()),
    days_of_week: z
      .array(
        z
          .number()
          .int('Cada día de la semana debe ser un número entero.')
          .min(1, 'Los días de la semana deben estar entre 1 (Lunes) y 7 (Domingo).')
          .max(7, 'Los días de la semana deben estar entre 1 (Lunes) y 7 (Domingo).'),
      )
      .nullable()
      .optional()
      .superRefine((days, ctx) => {
        if (days && days.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Selecciona al menos un día de la semana o marca "Todos los días".',
          });
        }
      })
      .transform((days) => {
        if (!days) return null;
        const uniqueSorted = Array.from(new Set(days)).sort((a, b) => a - b);
        return uniqueSorted.length === 7 ? null : uniqueSorted;
      }),
    stock_remaining: z
      .number({ message: 'El stock restante debe ser un número entero.' })
      .int('El stock restante debe ser un número entero.')
      .min(0, 'El stock restante no puede ser negativo.')
      .max(10000, 'El stock restante no puede superar 10.000.')
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    low_stock_threshold: z
      .number({ message: 'El aviso de stock bajo debe ser un número entero.' })
      .int('El aviso de stock bajo debe ser un número entero.')
      .min(0, 'El aviso de stock bajo no puede ser negativo.')
      .max(1000, 'El aviso de stock bajo no puede superar 1.000.')
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    notes: z
      .string()
      .trim()
      .max(500, 'Las notas no pueden superar los 500 caracteres.')
      .nullable()
      .optional(),
    active: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (!data.is_prn && data.schedule_times.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['schedule_times'],
        message: 'Añade al menos un horario de toma.',
      });
    }
  });

export type MedicationInput = z.infer<typeof medicationSchema>;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_YYYY_MM_DD_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface QuickMedLogInput {
  userId: string;
  medicationId: string;
  logDate: string;
  scheduledTime: string;
}

/**
 * Valida los datos mínimos necesarios para registrar una toma rápida desde el panel principal.
 */
export function validateQuickMedLogInput(
  input: QuickMedLogInput,
): { ok: true; data: QuickMedLogInput } | { ok: false; error: string } {
  const userId = input.userId.trim();
  const medicationId = input.medicationId.trim();
  const logDate = input.logDate.trim();
  const scheduledTime = input.scheduledTime.trim();

  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(medicationId)) {
    return { ok: false, error: 'Identificador de usuario o medicación no válido.' };
  }

  const dateMatch = DATE_YYYY_MM_DD_REGEX.exec(logDate);
  if (!dateMatch) {
    return { ok: false, error: 'La fecha de la toma no tiene formato válido (AAAA-MM-DD).' };
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return { ok: false, error: 'La fecha de la toma no es una fecha de calendario válida.' };
  }

  if (!TIME_HH_MM_REGEX.test(scheduledTime)) {
    return { ok: false, error: 'La hora programada no tiene formato válido (HH:MM).' };
  }

  return {
    ok: true,
    data: {
      userId,
      medicationId,
      logDate,
      scheduledTime,
    },
  };
}

/**
 * Traduce errores de Supabase/RLS al guardar una toma rápida a un mensaje claro en español.
 */
export function mapMedLogErrorMessage(
  error: { code?: string | null; message?: string | null } | null | undefined,
): string {
  const code = error?.code ?? '';
  const message = (error?.message ?? '').toLowerCase();

  if (
    code === '42501' ||
    message.includes('row-level security') ||
    message.includes('aal2') ||
    message.includes('check_mfa_aal')
  ) {
    return 'Verifica tu sesión o código 2FA para actualizar tu medicación.';
  }

  return 'No se pudo actualizar la toma. Inténtalo de nuevo.';
}
