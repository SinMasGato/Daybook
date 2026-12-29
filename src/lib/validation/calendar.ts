import { z } from 'zod';

/**
 * Esquema Zod para validar identificadores UUID de calendarios.
 */
export const calendarIdSchema = z.string().uuid('Selecciona un calendario válido.');

/**
 * Esquema Zod para validar la creación y edición de eventos del calendario.
 */
export const eventFormSchema = z
  .object({
    calendar_id: z.string().uuid('Selecciona un calendario válido.'),
    employee_id: z.string().uuid('Selecciona un empleado válido.').nullable().optional(),
    department_id: z.string().uuid('Selecciona un departamento válido.').nullable().optional(),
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
    breakMinutes: z.number().int().min(0).max(240).optional().default(0),
  })
  .refine((data) => new Date(data.end_time).getTime() > new Date(data.start_time).getTime(), {
    message: 'La hora de fin debe ser posterior a la hora de inicio.',
    path: ['end_time'],
  });

export type EventFormInput = z.input<typeof eventFormSchema>;

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'El color debe tener formato hexadecimal #RRGGBB.');

export const shiftTypeSchema = z.enum(['regular', 'split', 'night']);
export type ShiftTypeInput = z.infer<typeof shiftTypeSchema>;

export const calendarScopeSchema = z.enum(['org', 'personal']);
export type CalendarScopeInput = z.infer<typeof calendarScopeSchema>;

/**
 * Validación para crear o actualizar departamentos de la organización.
 */
export const departmentInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'El nombre del departamento es obligatorio.')
    .max(80, 'El nombre no puede superar los 80 caracteres.'),
  color: hexColorSchema.default('#1E3A8A'),
  sort_order: z
    .number()
    .int('El orden debe ser un número entero.')
    .min(0, 'El orden no puede ser negativo.')
    .max(9999, 'El orden no puede superar 9999.')
    .default(0),
});

export type DepartmentInput = z.infer<typeof departmentInputSchema>;

/**
 * Validación para crear o actualizar empleados B2B.
 */
export const employeeInputSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(1, 'El nombre del empleado es obligatorio.')
    .max(120, 'El nombre no puede superar los 120 caracteres.'),
  department_id: z.string().uuid('Selecciona un departamento válido.').nullable().optional(),
  user_id: z.string().uuid('Selecciona un usuario válido.').nullable().optional(),
  color: hexColorSchema.default('#1E3A8A'),
  is_active: z.boolean().default(true),
});

export type EmployeeInput = z.infer<typeof employeeInputSchema>;

/**
 * Validación para calendarios personales.
 */
export const personalCalendarInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'El nombre del calendario es obligatorio.')
    .max(60, 'El nombre no puede superar los 60 caracteres.'),
  color: hexColorSchema,
  category: z.enum(['work', 'boxing', 'other']).default('other'),
});

export type PersonalCalendarInput = z.infer<typeof personalCalendarInputSchema>;

/**
 * Validación para crear un turno partido (tramo de mañana + tramo de tarde/noche).
 */
export const splitShiftInputSchema = z
  .object({
    calendar_id: z.string().uuid('Selecciona un calendario válido.'),
    employee_id: z.string().uuid('Selecciona un empleado válido.').nullable().optional(),
    department_id: z.string().uuid('Selecciona un departamento válido.').nullable().optional(),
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
    morningStart: z
      .string()
      .datetime({ offset: true, message: 'El inicio del primer tramo debe ser una fecha ISO válida.' }),
    morningEnd: z
      .string()
      .datetime({ offset: true, message: 'El fin del primer tramo debe ser una fecha ISO válida.' }),
    eveningStart: z
      .string()
      .datetime({ offset: true, message: 'El inicio del segundo tramo debe ser una fecha ISO válida.' }),
    eveningEnd: z
      .string()
      .datetime({ offset: true, message: 'El fin del segundo tramo debe ser una fecha ISO válida.' }),
  })
  .refine(
    (data) => new Date(data.morningEnd).getTime() > new Date(data.morningStart).getTime(),
    {
      message: 'El fin del primer tramo debe ser posterior a su inicio.',
      path: ['morningEnd'],
    },
  )
  .refine(
    (data) => new Date(data.eveningEnd).getTime() > new Date(data.eveningStart).getTime(),
    {
      message: 'El fin del segundo tramo debe ser posterior a su inicio.',
      path: ['eveningEnd'],
    },
  )
  .refine(
    (data) => new Date(data.eveningStart).getTime() > new Date(data.morningEnd).getTime(),
    {
      message: 'El segundo tramo debe empezar después de finalizar el primero.',
      path: ['eveningStart'],
    },
  );

export type SplitShiftInput = z.infer<typeof splitShiftInputSchema>;

export const MAX_DUPLICATE_WEEK_EVENTS = 100;
export const MAX_WEEKLY_RECURRENCE_WEEKS = 12;

export const isoDateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato YYYY-MM-DD.');

/**
 * Validación para duplicar los turnos/eventos de la semana anterior.
 */
export const duplicateWeekInputSchema = z.object({
  targetWeekStartDate: isoDateStringSchema,
  maxEvents: z
    .number()
    .int('El límite debe ser un número entero.')
    .min(1, 'El límite mínimo es 1 evento.')
    .max(MAX_DUPLICATE_WEEK_EVENTS, `Máximo ${MAX_DUPLICATE_WEEK_EVENTS} eventos por operación.`)
    .default(MAX_DUPLICATE_WEEK_EVENTS),
});

export type DuplicateWeekInput = z.infer<typeof duplicateWeekInputSchema>;

/**
 * Validación para repetición semanal simple en calendarios personales.
 */
export const weeklyRecurrenceSchema = z.object({
  enabled: z.boolean().default(false),
  repeatWeeks: z
    .number()
    .int('El número de semanas debe ser un entero.')
    .min(1, 'Mínimo 1 semana.')
    .max(MAX_WEEKLY_RECURRENCE_WEEKS, `Máximo ${MAX_WEEKLY_RECURRENCE_WEEKS} semanas.`),
});

export type WeeklyRecurrenceInput = z.infer<typeof weeklyRecurrenceSchema>;
