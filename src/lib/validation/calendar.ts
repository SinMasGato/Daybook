import { z } from 'zod';

/**
 * Esquema Zod para validar la creación y edición de eventos del calendario.
 */
export const eventFormSchema = z
  .object({
    calendar_id: z.string().uuid('Selecciona un calendario válido.'),
    title: z
      .string()
      .trim()
      .min(1, 'El título es obligatorio.')
      .max(160, 'El título no puede superar los 160 caracteres.'),
    notes: z
      .string()
      .trim()
      .max(1000, 'Las notas no pueden superar los 1000 caracteres.')
      .optional(),
    start_time: z
      .string()
      .datetime({ offset: true, message: 'La fecha de inicio debe ser una fecha ISO válida.' }),
    end_time: z
      .string()
      .datetime({ offset: true, message: 'La fecha de fin debe ser una fecha ISO válida.' }),
  })
  .refine((data) => new Date(data.end_time).getTime() > new Date(data.start_time).getTime(), {
    message: 'La hora de fin debe ser posterior a la hora de inicio.',
    path: ['end_time'],
  });

export type EventFormInput = z.infer<typeof eventFormSchema>;
