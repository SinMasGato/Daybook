import { z } from 'zod';

export const MAX_PAINT_MONTH_DAYS = 45;
export const MAX_SAVED_SHIFT_TEMPLATES = 50;

export const SHIFT_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const SHIFT_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function computeTemplateDurationMinutes(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  if (
    !Number.isFinite(sh) ||
    !Number.isFinite(sm) ||
    !Number.isFinite(eh) ||
    !Number.isFinite(em)
  ) {
    return 0;
  }
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  return endMin > startMin ? endMin - startMin : 1440 - startMin + endMin;
}

export const shiftTemplateInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'El nombre de la plantilla es obligatorio.')
      .max(60, 'El nombre no puede superar 60 caracteres.'),
    startTime: z.string().regex(SHIFT_TIME_REGEX, 'Hora de inicio inválida (HH:MM).'),
    endTime: z.string().regex(SHIFT_TIME_REGEX, 'Hora de fin inválida (HH:MM).'),
    color: z
      .string()
      .regex(SHIFT_COLOR_REGEX, 'Color hexadecimal inválido (#RRGGBB).')
      .default('#1E3A8A'),
    sortOrder: z.number().int().min(0).max(1000).optional().default(0),
    breakMinutes: z.number().int().min(0).max(240).optional().default(0),
  })
  .refine((v) => v.startTime !== v.endTime, {
    message: 'La hora de fin debe ser distinta a la de inicio.',
    path: ['endTime'],
  })
  .refine((v) => v.breakMinutes < computeTemplateDurationMinutes(v.startTime, v.endTime), {
    message: 'La pausa de comida debe ser menor que la duración total del turno.',
    path: ['breakMinutes'],
  });

export type ShiftTemplateInput = z.input<typeof shiftTemplateInputSchema>;

export const paintMonthDaysSchema = z.object({
  calendarId: z.string().uuid('Calendario destino inválido.'),
  template: shiftTemplateInputSchema,
  dates: z
    .array(z.string().regex(ISO_DATE_REGEX, 'Fecha inválida (YYYY-MM-DD).'))
    .min(1, 'Selecciona al menos un día para pintar.')
    .max(
      MAX_PAINT_MONTH_DAYS,
      `Máximo ${MAX_PAINT_MONTH_DAYS} días por lote de pintado.`,
    ),
});

export type PaintMonthDaysInput = z.infer<typeof paintMonthDaysSchema>;
