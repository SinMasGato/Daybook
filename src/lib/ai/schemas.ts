import { z } from 'zod';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_24H_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const MIN_ALLOWED_YEAR = 2020;
const MAX_ALLOWED_YEAR = 2035;
const MAX_DURATION_MINUTES = 960; // 16 horas por registro o turno individual.

/**
 * Comprueba que una fecha YYYY-MM-DD exista realmente en el calendario
 * y esté dentro de un rango de años razonable para evitar datos absurdos o inyectados.
 */
export function isValidReasonableIsoDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;

  const [year, month, day] = value.split('-').map(Number);
  if (year < MIN_ALLOWED_YEAR || year > MAX_ALLOWED_YEAR) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Calcula la duración de un turno en minutos, contemplando el cruce de medianoche.
 * Si startTime === endTime devuelve 1440 minutos (24h).
 */
export function getShiftDurationMinutes(startTime: string, endTime: string): number {
  const [startHour, startMin] = startTime.split(':').map(Number);
  const [endHour, endMin] = endTime.split(':').map(Number);
  const startTotal = startHour * 60 + startMin;
  const endTotal = endHour * 60 + endMin;
  return endTotal <= startTotal ? endTotal + 1440 - startTotal : endTotal - startTotal;
}

export const parseModeSchema = z.enum(['schedule', 'medication', 'overtime', 'document']);
export type ParseMode = z.infer<typeof parseModeSchema>;

export const referenceDateSchema = z
  .string()
  .regex(ISO_DATE_REGEX, 'Fecha de referencia inválida')
  .refine(isValidReasonableIsoDate, 'Fecha fuera de rango razonable');

const isoDateSchema = z
  .string()
  .regex(ISO_DATE_REGEX)
  .refine(isValidReasonableIsoDate, 'Fecha inválida o fuera de rango razonable');

const warningsSchema = z.array(z.string().max(300)).max(20);

export const scheduleItemSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    personName: z.string().trim().max(60).nullable().optional(),
    suggestedCategory: z.enum(['work', 'boxing']),
    date: isoDateSchema,
    startTime: z.string().regex(TIME_24H_REGEX),
    endTime: z.string().regex(TIME_24H_REGEX),
    confidence: z.enum(['high', 'medium', 'low']),
  })
  .refine((item) => getShiftDurationMinutes(item.startTime, item.endTime) <= MAX_DURATION_MINUTES, {
    message: 'Un turno individual no puede superar 16 horas.',
  });
export type ScheduleParsedItem = z.infer<typeof scheduleItemSchema>;

export const scheduleParseResponseSchema = z.object({
  items: z.array(scheduleItemSchema).max(60),
  warnings: warningsSchema,
});
export type ScheduleParseResponse = z.infer<typeof scheduleParseResponseSchema>;

export const medicationItemSchema = z.object({
  name: z.string().trim().min(1).max(100),
  dosage: z.string().trim().max(100).nullable().optional(),
  scheduleTimes: z.array(z.string().regex(TIME_24H_REGEX)).min(1).max(12),
  notes: z.string().trim().max(500).nullable().optional(),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type MedicationParsedItem = z.infer<typeof medicationItemSchema>;

export const medicationParseResponseSchema = z.object({
  items: z.array(medicationItemSchema).max(30),
  warnings: warningsSchema,
});
export type MedicationParseResponse = z.infer<typeof medicationParseResponseSchema>;

export const overtimeItemSchema = z.object({
  entryDate: isoDateSchema,
  entryType: z.enum(['earned', 'used']),
  minutes: z.number().int().min(1).max(MAX_DURATION_MINUTES),
  notes: z.string().trim().max(500).nullable().optional(),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type OvertimeParsedItem = z.infer<typeof overtimeItemSchema>;

export const overtimeParseResponseSchema = z.object({
  items: z.array(overtimeItemSchema).max(60),
  warnings: warningsSchema,
});
export type OvertimeParseResponse = z.infer<typeof overtimeParseResponseSchema>;

export const quickCaptureRequestSchema = z.object({
  text: z.string().trim().min(3, 'Escribe o dicta al menos 3 caracteres.').max(800),
  referenceDate: referenceDateSchema,
});
export type QuickCaptureRequest = z.infer<typeof quickCaptureRequestSchema>;

export const quickCaptureNoteDraftSchema = z.object({
  title: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(1000),
  category: z.enum(['general', 'work', 'health']).default('general'),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type QuickCaptureNoteDraft = z.infer<typeof quickCaptureNoteDraftSchema>;

export const quickCaptureSwapHintSchema = z.object({
  targetDate: isoDateSchema,
  coworkerName: z.string().trim().max(80).nullable().optional(),
  summary: z.string().trim().min(1).max(200),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type QuickCaptureSwapHint = z.infer<typeof quickCaptureSwapHintSchema>;

export const quickCaptureResponseSchema = z.object({
  overtimeDrafts: z.array(overtimeItemSchema).max(15),
  noteDrafts: z.array(quickCaptureNoteDraftSchema).max(10),
  swapHints: z.array(quickCaptureSwapHintSchema).max(5),
  warnings: warningsSchema,
});
export type QuickCaptureResponse = z.infer<typeof quickCaptureResponseSchema>;

export const documentCalendarDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    date: isoDateSchema,
    startTime: z.string().regex(TIME_24H_REGEX).nullable().optional(),
    endTime: z.string().regex(TIME_24H_REGEX).nullable().optional(),
    category: z.enum(['work', 'personal']).default('personal'),
    confidence: z.enum(['high', 'medium', 'low']),
  })
  .refine(
    (item) => {
      if (!item.startTime || !item.endTime) return true;
      return getShiftDurationMinutes(item.startTime, item.endTime) <= MAX_DURATION_MINUTES;
    },
    {
      message: 'Un evento individual no puede superar 16 horas.',
    },
  );
export type DocumentCalendarDraft = z.infer<typeof documentCalendarDraftSchema>;

export const documentParseResponseSchema = z.object({
  calendarEvents: z.array(documentCalendarDraftSchema).max(15),
  personalNotes: z.array(quickCaptureNoteDraftSchema.omit({ category: true })).max(10),
  warnings: warningsSchema,
});
export type DocumentParseResponse = z.infer<typeof documentParseResponseSchema>;
