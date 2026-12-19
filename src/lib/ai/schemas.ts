import { z } from 'zod';

export const parseModeSchema = z.enum(['schedule', 'medication', 'overtime']);
export type ParseMode = z.infer<typeof parseModeSchema>;

export const referenceDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de referencia inválida');

export const scheduleItemSchema = z.object({
  title: z.string().trim().min(1).max(160),
  personName: z.string().trim().max(60).nullable().optional(),
  suggestedCategory: z.enum(['work', 'boxing']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type ScheduleParsedItem = z.infer<typeof scheduleItemSchema>;

export const scheduleParseResponseSchema = z.object({
  items: z.array(scheduleItemSchema),
  warnings: z.array(z.string()),
});
export type ScheduleParseResponse = z.infer<typeof scheduleParseResponseSchema>;

export const medicationItemSchema = z.object({
  name: z.string().trim().min(1).max(100),
  dosage: z.string().trim().max(100).nullable().optional(),
  scheduleTimes: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1),
  notes: z.string().trim().max(500).nullable().optional(),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type MedicationParsedItem = z.infer<typeof medicationItemSchema>;

export const medicationParseResponseSchema = z.object({
  items: z.array(medicationItemSchema),
  warnings: z.array(z.string()),
});
export type MedicationParseResponse = z.infer<typeof medicationParseResponseSchema>;

export const overtimeItemSchema = z.object({
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entryType: z.enum(['earned', 'used']),
  minutes: z.number().int().min(1).max(1440),
  notes: z.string().trim().max(500).nullable().optional(),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type OvertimeParsedItem = z.infer<typeof overtimeItemSchema>;

export const overtimeParseResponseSchema = z.object({
  items: z.array(overtimeItemSchema),
  warnings: z.array(z.string()),
});
export type OvertimeParseResponse = z.infer<typeof overtimeParseResponseSchema>;
