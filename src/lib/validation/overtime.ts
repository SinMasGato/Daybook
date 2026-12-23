import { z } from 'zod';

/**
 * Esquema Zod para validar registros de la bolsa de horas extras.
 */
export const overtimeEntrySchema = z.object({
  entry_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato AAAA-MM-DD.'),
  entry_type: z.enum(['earned', 'used']),
  minutes: z
    .number()
    .int('Los minutos deben ser un número entero.')
    .min(1, 'Debes indicar al menos 1 minuto.')
    .max(1440, 'No puedes registrar más de 24 horas (1440 minutos) en un solo apunte.'),
  event_id: z.string().uuid('El turno seleccionado no es válido.').nullable().optional(),
  notes: z
    .string()
    .trim()
    .max(500, 'Las notas no pueden superar los 500 caracteres.')
    .nullable()
    .optional(),
});

export type OvertimeEntryInput = z.infer<typeof overtimeEntrySchema>;

/**
 * Esquema Zod para validar el ámbito organizativo opcional de un apunte de horas extras.
 */
export const overtimeOrgIdSchema = z
  .string()
  .uuid('La organización seleccionada no es válida.')
  .nullable();

