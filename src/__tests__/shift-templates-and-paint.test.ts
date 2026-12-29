import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  buildShiftPayloadsFromTemplate,
  loadUserShiftTemplates,
} from '@/lib/services/shiftTemplateService';
import {
  MAX_PAINT_MONTH_DAYS,
  paintMonthDaysSchema,
  shiftTemplateInputSchema,
} from '@/lib/validation/shiftTemplates';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const CAL_ID = '33333333-3333-4333-8333-333333333333';
const EMP_ID = '44444444-4444-4444-8444-444444444444';
const DEPT_ID = '55555555-5555-4555-8555-555555555555';

describe('plantillas de turno y pintado mensual', () => {
  it('valida esquemas Zod de plantilla y rechaza horas iguales', () => {
    expect(
      shiftTemplateInputSchema.safeParse({
        name: 'Mañana',
        startTime: '08:00',
        endTime: '16:00',
        color: '#1E3A8A',
      }).success,
    ).toBe(true);

    const sameTime = shiftTemplateInputSchema.safeParse({
      name: 'Inválida',
      startTime: '08:00',
      endTime: '08:00',
      color: '#1E3A8A',
    });
    expect(sameTime.success).toBe(false);
  });

  it('rechaza más de 45 días en un lote de pintado', () => {
    const tooManyDates = Array.from({ length: MAX_PAINT_MONTH_DAYS + 1 }, (_, i) => {
      const dt = new Date(Date.UTC(2026, 0, 1 + i));
      return dt.toISOString().slice(0, 10);
    });

    const parsed = paintMonthDaysSchema.safeParse({
      calendarId: CAL_ID,
      template: {
        name: 'Mañana',
        startTime: '08:00',
        endTime: '16:00',
        color: '#1E3A8A',
      },
      dates: tooManyDates,
    });
    expect(parsed.success).toBe(false);
  });

  it('genera turnos nocturnos cruzando medianoche y DST en Europe/Madrid', () => {
    // 2026-10-25 es el cambio de hora de verano a invierno en Europe/Madrid.
    const result = buildShiftPayloadsFromTemplate({
      userId: USER_ID,
      calendar: { id: CAL_ID, organization_id: ORG_ID },
      template: {
        name: 'Noche',
        startTime: '22:00',
        endTime: '06:00',
        color: '#4F46E5',
        sortOrder: 0,
      },
      dates: ['2026-10-24'],
      existingEvents: [],
      timeZone: 'Europe/Madrid',
      employeeId: EMP_ID,
      departmentId: DEPT_ID,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payloads).toHaveLength(1);
    const ev = result.payloads[0];
    expect(ev.shift_type).toBe('night');
    expect(ev.organization_id).toBe(ORG_ID);
    expect(ev.employee_id).toBe(EMP_ID);
    expect(ev.department_id).toBe(DEPT_ID);
    expect(ev.split_group_id).toBeNull();
    // 2026-10-24 22:00 CEST (+02:00) -> 20:00Z; 2026-10-25 06:00 CET (+01:00) -> 05:00Z
    expect(ev.start_time).toBe('2026-10-24T20:00:00.000Z');
    expect(ev.end_time).toBe('2026-10-25T05:00:00.000Z');
  });

  it('fuerza campos organizativos a null en calendarios personales para cumplir RLS', () => {
    const result = buildShiftPayloadsFromTemplate({
      userId: USER_ID,
      calendar: { id: CAL_ID, organization_id: null },
      template: {
        name: 'Noche',
        startTime: '22:00',
        endTime: '06:00',
        color: '#4F46E5',
        sortOrder: 0,
      },
      dates: ['2026-11-10'],
      existingEvents: [],
      timeZone: 'Europe/Madrid',
      employeeId: EMP_ID,
      departmentId: DEPT_ID,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payloads[0]).toMatchObject({
      organization_id: null,
      employee_id: null,
      department_id: null,
      split_group_id: null,
      shift_type: 'regular',
    });
  });

  it('deduplica fechas repetidas y omite turnos ya existentes', () => {
    const result = buildShiftPayloadsFromTemplate({
      userId: USER_ID,
      calendar: { id: CAL_ID, organization_id: null },
      template: {
        name: 'Mañana',
        startTime: '08:00',
        endTime: '16:00',
        color: '#1E3A8A',
        sortOrder: 0,
      },
      dates: ['2026-11-10', '2026-11-10', '2026-11-11'],
      existingEvents: [
        {
          calendar_id: CAL_ID,
          title: 'mañana',
          start_time: '2026-11-10T07:00:00.000Z',
          end_time: '2026-11-10T15:00:00.000Z',
        },
      ],
      timeZone: 'Europe/Madrid',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skippedDuplicatesCount).toBe(1);
    expect(result.payloads).toHaveLength(1);
    expect(result.payloads[0].start_time).toBe('2026-11-11T07:00:00.000Z');
  });

  it('devuelve schemaPending=true cuando falta la tabla shift_templates', async () => {
    const limitMock = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'PGRST205', message: "Could not find the table 'public.shift_templates'" },
    });
    const fakeSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              order: () => ({
                limit: limitMock,
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient<Database>;

    const result = await loadUserShiftTemplates(fakeSupabase, USER_ID);
    expect(result).toEqual({
      templates: [],
      schemaPending: true,
      error: null,
    });
  });

  it('valida breakMinutes en shiftTemplateInputSchema (incluyendo cruce nocturno)', async () => {
    const { shiftTemplateInputSchema, computeTemplateDurationMinutes } = await import(
      '@/lib/validation/shiftTemplates'
    );
    expect(computeTemplateDurationMinutes('22:00', '06:00')).toBe(480);

    const valid = shiftTemplateInputSchema.safeParse({
      name: 'Noche con pausa',
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 45,
    });
    expect(valid.success).toBe(true);

    const invalid = shiftTemplateInputSchema.safeParse({
      name: 'Turno corto',
      startTime: '10:00',
      endTime: '12:00',
      breakMinutes: 120,
    });
    expect(invalid.success).toBe(false);
  });
});
