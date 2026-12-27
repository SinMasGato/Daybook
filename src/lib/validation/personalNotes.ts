import { z } from 'zod';

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

/**
 * Categorías válidas para apuntes de la bitácora privada personal.
 */
export const personalNoteCategorySchema = z.enum([
  'appointment',
  'symptom',
  'reminder',
  'note',
]);

/**
 * Esquema Zod estricto para crear o editar un apunte privado de salud, cita o nota del día.
 */
export const personalNoteSchema = z
  .object({
    note_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato AAAA-MM-DD.')
      .refine(isValidIsoDate, 'La fecha seleccionada no es válida.'),
    category: personalNoteCategorySchema,
    title: z
      .string()
      .trim()
      .min(1, 'El título es obligatorio.')
      .max(120, 'El título no puede superar los 120 caracteres.'),
    content: z
      .string()
      .trim()
      .max(1000, 'El detalle no puede superar los 1000 caracteres.')
      .nullable()
      .optional()
      .transform((val) => {
        const trimmed = val?.trim();
        return trimmed ? trimmed : null;
      }),
  })
  .strict();

export type PersonalNoteInput = z.infer<typeof personalNoteSchema>;

/**
 * Esquema Zod para validar el identificador UUID de un apunte privado.
 */
export const personalNoteIdSchema = z
  .string()
  .uuid('El identificador del apunte no es válido.');
