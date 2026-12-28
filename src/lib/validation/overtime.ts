import { z } from 'zod';

export const overtimeCompensationModeSchema = z.enum(['time_off', 'paid']);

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
  compensation_mode: overtimeCompensationModeSchema.optional().default('time_off'),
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
 * Esquema Zod para validar la verificación en nómina de un apunte abonado.
 */
export const overtimePayrollVerifySchema = z.object({
  entryId: z.string().uuid('El identificador del apunte no es válido.'),
  payroll_verified: z.boolean(),
});

/**
 * Esquema Zod para validar la configuración privada de día de corte y tarifa orientativa.
 */
export const payrollSettingsSchema = z.object({
  payroll_cutoff_day: z
    .number()
    .int('El día de corte debe ser un número entero.')
    .min(1, 'El día de corte mínimo es 1.')
    .max(28, 'El día de corte máximo es 28.'),
  overtime_hourly_rate_cents: z
    .number()
    .int('El importe por hora debe expresarse en céntimos enteros.')
    .min(0, 'La tarifa no puede ser negativa.')
    .max(1000000, 'La tarifa máxima permitida es 10.000,00 € / h.')
    .nullable(),
});

export type PayrollSettingsInput = z.infer<typeof payrollSettingsSchema>;

/**
 * Esquema Zod para validar el ámbito organizativo opcional de un apunte de horas extras.
 */
export const overtimeOrgIdSchema = z
  .string()
  .uuid('La organización seleccionada no es válida.')
  .nullable();

