import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, ShiftType } from '@/types/database';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import { localDateTimeInZoneToIso } from '@/lib/services/scheduleService';
import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';
import {
  MAX_SAVED_SHIFT_TEMPLATES,
  paintMonthDaysSchema,
  shiftTemplateInputSchema,
  type ShiftTemplateInput,
} from '@/lib/validation/shiftTemplates';

export type ShiftTemplateRow = Database['public']['Tables']['shift_templates']['Row'];

export interface ShiftTemplateItem {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  color: string;
  sortOrder: number;
  breakMinutes: number;
  isPreset: boolean;
}

export const DEFAULT_SHIFT_TEMPLATE_PRESETS: readonly ShiftTemplateItem[] = [
  {
    id: 'preset-morning',
    name: 'Mañana',
    startTime: '08:00',
    endTime: '16:00',
    color: '#1E3A8A',
    sortOrder: 0,
    breakMinutes: 0,
    isPreset: true,
  },
  {
    id: 'preset-afternoon',
    name: 'Tarde',
    startTime: '14:00',
    endTime: '22:00',
    color: '#0891B2',
    sortOrder: 1,
    breakMinutes: 0,
    isPreset: true,
  },
  {
    id: 'preset-night',
    name: 'Noche',
    startTime: '22:00',
    endTime: '06:00',
    color: '#4F46E5',
    sortOrder: 2,
    breakMinutes: 0,
    isPreset: true,
  },
] as const;

export interface ShiftTemplatesLoadResult {
  templates: ShiftTemplateItem[];
  schemaPending: boolean;
  error: string | null;
}

export interface ShiftTemplateMutationResult {
  template: ShiftTemplateItem | null;
  schemaPending: boolean;
  error: string | null;
}

export interface PaintEventInsertPayload {
  user_id: string;
  organization_id: string | null;
  calendar_id: string;
  employee_id: string | null;
  department_id: string | null;
  shift_type: ShiftType;
  split_group_id: null;
  title: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  notes: null;
}

export interface ExistingPaintEventCandidate {
  calendar_id: string;
  title: string;
  start_time: string;
  end_time: string;
}

export function mapShiftTemplateRow(row: ShiftTemplateRow): ShiftTemplateItem {
  return {
    id: row.id,
    name: row.name,
    startTime: row.start_time,
    endTime: row.end_time,
    color: row.color,
    sortOrder: row.sort_order,
    breakMinutes: row.break_minutes ?? 0,
    isPreset: false,
  };
}

export async function loadUserShiftTemplates(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<ShiftTemplatesLoadResult> {
  let { data, error } = await supabase
    .from('shift_templates')
    .select(
      'id, user_id, name, start_time, end_time, color, sort_order, break_minutes, created_at, updated_at',
    )
    .eq('user_id', userId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(MAX_SAVED_SHIFT_TEMPLATES);

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('shift_templates')
      .select('id, user_id, name, start_time, end_time, color, sort_order, created_at, updated_at')
      .eq('user_id', userId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(MAX_SAVED_SHIFT_TEMPLATES);
    data = (fallback.data ?? []).map((row) => ({ ...row, break_minutes: 0 }));
    error = fallback.error;
  }

  if (error || !data) {
    if (error && isMissingSchemaError(error)) {
      return { templates: [], schemaPending: true, error: null };
    }
    return {
      templates: [],
      schemaPending: false,
      error: 'No se pudieron cargar tus plantillas de turno.',
    };
  }

  return {
    templates: (data ?? []).map(mapShiftTemplateRow),
    schemaPending: false,
    error: null,
  };
}

export async function createUserShiftTemplate(
  supabase: SupabaseClient<Database>,
  userId: string,
  input: ShiftTemplateInput,
): Promise<ShiftTemplateMutationResult> {
  const parsed = shiftTemplateInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      template: null,
      schemaPending: false,
      error: parsed.error.issues[0]?.message ?? 'Datos de plantilla inválidos.',
    };
  }

  let { data, error } = await supabase
    .from('shift_templates')
    .insert({
      user_id: userId,
      name: parsed.data.name,
      start_time: parsed.data.startTime,
      end_time: parsed.data.endTime,
      color: parsed.data.color,
      sort_order: parsed.data.sortOrder,
      break_minutes: parsed.data.breakMinutes,
    })
    .select(
      'id, user_id, name, start_time, end_time, color, sort_order, break_minutes, created_at, updated_at',
    )
    .single();

  if (error && isMissingSchemaError(error)) {
    const fallback = await supabase
      .from('shift_templates')
      .insert({
        user_id: userId,
        name: parsed.data.name,
        start_time: parsed.data.startTime,
        end_time: parsed.data.endTime,
        color: parsed.data.color,
        sort_order: parsed.data.sortOrder,
      })
      .select('id, user_id, name, start_time, end_time, color, sort_order, created_at, updated_at')
      .single();
    data = fallback.data ? { ...fallback.data, break_minutes: 0 } : null;
    error = fallback.error;
  }

  if (error || !data) {
    if (error && isMissingSchemaError(error)) {
      return {
        template: null,
        schemaPending: true,
        error: 'La tabla de plantillas aún está pendiente de migración (023).',
      };
    }
    return {
      template: null,
      schemaPending: false,
      error: 'No se pudo guardar la plantilla de turno.',
    };
  }

  return {
    template: mapShiftTemplateRow(data),
    schemaPending: false,
    error: null,
  };
}

export async function deleteUserShiftTemplate(
  supabase: SupabaseClient<Database>,
  userId: string,
  templateId: string,
): Promise<{ ok: boolean; schemaPending: boolean; error: string | null }> {
  const { error } = await supabase
    .from('shift_templates')
    .delete()
    .eq('id', templateId)
    .eq('user_id', userId);

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        ok: false,
        schemaPending: true,
        error: 'La tabla de plantillas aún está pendiente de migración (023).',
      };
    }
    return {
      ok: false,
      schemaPending: false,
      error: 'No se pudo eliminar la plantilla de turno.',
    };
  }

  return { ok: true, schemaPending: false, error: null };
}

function buildDuplicateKey(
  calendarId: string,
  localDateStr: string,
  localStartTime: string,
  localEndTime: string,
  title: string,
): string {
  return `${calendarId}|${localDateStr}|${localStartTime}|${localEndTime}|${title.trim().toLowerCase()}`;
}

export function buildShiftPayloadsFromTemplate(params: {
  userId: string;
  calendar: Pick<Database['public']['Tables']['calendars']['Row'], 'id' | 'organization_id'>;
  template: ShiftTemplateInput;
  dates: string[];
  existingEvents: ExistingPaintEventCandidate[];
  timeZone: string;
  employeeId?: string | null;
  departmentId?: string | null;
}):
  | {
      ok: true;
      payloads: PaintEventInsertPayload[];
      skippedDuplicatesCount: number;
    }
  | {
      ok: false;
      error: string;
    } {
  const uniqueDates = Array.from(new Set(params.dates)).sort();
  const parsed = paintMonthDaysSchema.safeParse({
    calendarId: params.calendar.id,
    template: params.template,
    dates: uniqueDates,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Datos inválidos para pintar turnos.',
    };
  }

  const { template, dates } = parsed.data;
  const isOvernight = template.endTime <= template.startTime;
  const isPersonal = !params.calendar.organization_id;

  // Índice de eventos existentes en el calendario destino para evitar duplicados exactos.
  const existingKeys = new Set<string>();
  for (const ev of params.existingEvents) {
    if (ev.calendar_id !== params.calendar.id) continue;
    const startParts = getLocalDateParts(new Date(ev.start_time), params.timeZone);
    const endParts = getLocalDateParts(new Date(ev.end_time), params.timeZone);
    existingKeys.add(
      buildDuplicateKey(
        ev.calendar_id,
        startParts.dateStr,
        startParts.timeStr,
        endParts.timeStr,
        ev.title,
      ),
    );
  }

  const payloads: PaintEventInsertPayload[] = [];
  let skippedDuplicatesCount = 0;

  for (const dateStr of dates) {
    const key = buildDuplicateKey(
      params.calendar.id,
      dateStr,
      template.startTime,
      template.endTime,
      template.name,
    );
    if (existingKeys.has(key)) {
      skippedDuplicatesCount += 1;
      continue;
    }

    const endDate = isOvernight ? addDaysToIsoDate(dateStr, 1) : dateStr;
    const startIso = localDateTimeInZoneToIso(dateStr, template.startTime, params.timeZone);
    const endIso = localDateTimeInZoneToIso(endDate, template.endTime, params.timeZone);

    if (isPersonal) {
      // En calendarios personales forzamos campos organizativos a null por RLS (migración 014).
      payloads.push({
        user_id: params.userId,
        organization_id: null,
        calendar_id: params.calendar.id,
        employee_id: null,
        department_id: null,
        shift_type: 'regular',
        split_group_id: null,
        title: template.name,
        start_time: startIso,
        end_time: endIso,
        break_minutes: template.breakMinutes,
        notes: null,
      });
    } else {
      payloads.push({
        user_id: params.userId,
        organization_id: params.calendar.organization_id ?? null,
        calendar_id: params.calendar.id,
        employee_id: params.employeeId ?? null,
        department_id: params.departmentId ?? null,
        shift_type: isOvernight ? 'night' : 'regular',
        split_group_id: null,
        title: template.name,
        start_time: startIso,
        end_time: endIso,
        break_minutes: template.breakMinutes,
        notes: null,
      });
    }
  }

  return {
    ok: true,
    payloads,
    skippedDuplicatesCount,
  };
}
