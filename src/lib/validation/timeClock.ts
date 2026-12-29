import { z } from 'zod';

export const clockInSchema = z.object({
  organizationId: z.string().uuid('Organización no válida.').nullable().optional(),
  shiftId: z.string().uuid('Turno no válido.').nullable().optional(),
  notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres.').nullable().optional(),
  recordedAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const clockOutSchema = z.object({
  entryId: z.string().uuid('Fichaje no válido.').nullable().optional(),
  notes: z.string().trim().max(500, 'Las notas no pueden superar 500 caracteres.').nullable().optional(),
  recordedAt: z.string().datetime({ offset: true }).nullable().optional(),
});

export const breakActionSchema = z.object({
  entryId: z.string().uuid('Fichaje no válido.').nullable().optional(),
});

export const adjustTimeClockSchema = z.object({
  entryId: z.string().uuid('Fichaje no válido.'),
  clockOutIso: z.string().datetime({ offset: true, message: 'Fecha y hora de salida no válidas.' }),
  reason: z
    .string()
    .trim()
    .min(3, 'El motivo del ajuste debe tener al menos 3 caracteres.')
    .max(300, 'El motivo no puede superar 300 caracteres.'),
  breakMinutes: z
    .number()
    .int('Los minutos de pausa deben ser un número entero.')
    .min(0, 'Los minutos de pausa no pueden ser negativos.')
    .max(480, 'Los minutos de pausa no pueden superar 480.')
    .nullable()
    .optional(),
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
export type BreakActionInput = z.infer<typeof breakActionSchema>;
export type AdjustTimeClockInput = z.infer<typeof adjustTimeClockSchema>;
export type VoidOvertimeInput = z.infer<typeof voidOvertimeSchema>;
