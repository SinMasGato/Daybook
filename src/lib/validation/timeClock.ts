import { z } from 'zod';

export const clockInSchema = z.object({
  organizationId: z.string().uuid('Organización no válida.').nullable().optional(),
  shiftId: z.string().uuid('Turno no válido.').nullable().optional(),
  notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres.').nullable().optional(),
});

export const clockOutSchema = z.object({
  entryId: z.string().uuid('Fichaje no válido.').nullable().optional(),
  notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres.').nullable().optional(),
});

export const voidOvertimeSchema = z.object({
  entryId: z.string().uuid('Registro no válido.'),
  reason: z
    .string()
    .trim()
    .min(3, 'El motivo de anulación debe tener al menos 3 caracteres.')
    .max(300, 'El motivo no puede superar 300 caracteres.'),
});

export type ClockInInput = z.infer<typeof clockInSchema>;
export type ClockOutInput = z.infer<typeof clockOutSchema>;
export type VoidOvertimeInput = z.infer<typeof voidOvertimeSchema>;
