import { z } from 'zod';

const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Esquema Zod para crear y editar medicamentos con horarios HH:MM únicos y ordenados.
 */
export const medicationSchema = z.object({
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
  schedule_times: z
    .array(z.string().regex(TIME_HH_MM_REGEX, 'Usa formato de hora HH:MM (ej. 08:30).'))
    .min(1, 'Añade al menos un horario de toma.')
    .transform((times) => Array.from(new Set(times)).sort()),
  notes: z
    .string()
    .trim()
    .max(500, 'Las notas no pueden superar los 500 caracteres.')
    .nullable()
    .optional(),
  active: z.boolean().default(true),
});

export type MedicationInput = z.infer<typeof medicationSchema>;
