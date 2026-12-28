import { describe, expect, it } from 'vitest';
import {
  buildDuplicatePreviousWeekPlan,
  buildWeeklyRecurringEventPayloads,
  localDateTimeInZoneToIso,
  shiftIsoByDaysInZone,
  type DuplicateWeekCalendarCandidate,
  type DuplicateWeekEventCandidate,
} from '@/lib/services/scheduleService';
import { getLocalDateParts } from '@/lib/time';
import {
  MAX_DUPLICATE_WEEK_EVENTS,
  MAX_WEEKLY_RECURRENCE_WEEKS,
  duplicateWeekInputSchema,
  weeklyRecurrenceSchema,
} from '@/lib/validation/calendar';

const TZ = 'Europe/Madrid';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const ORG_ID = '33333333-3333-4333-8333-333333333333';
const PERSONAL_CAL_ID = '44444444-4444-4444-8444-444444444444';
const ORG_CAL_ID = '55555555-5555-4555-8555-555555555555';
const OTHER_CAL_ID = '66666666-6666-4666-8666-666666666666';
const EMP_ID = '77777777-7777-4777-8777-777777777777';
const DEPT_ID = '88888888-8888-4888-8888-888888888888';

const calendars: DuplicateWeekCalendarCandidate[] = [
  { id: PERSONAL_CAL_ID, user_id: USER_ID, organization_id: null },
  { id: ORG_CAL_ID, user_id: OTHER_USER_ID, organization_id: ORG_ID },
  { id: OTHER_CAL_ID, user_id: OTHER_USER_ID, organization_id: null },
];

describe('validación Zod de duplicación y recurrencia semanal', () => {
  it('valida duplicateWeekInputSchema y sus límites', () => {
    expect(
      duplicateWeekInputSchema.safeParse({ targetWeekStartDate: '2026-03-30' }).success,
    ).toBe(true);
    expect(
      duplicateWeekInputSchema.safeParse({
        targetWeekStartDate: '30-03-2026',
      }).success,
    ).toBe(false);
    expect(
      duplicateWeekInputSchema.safeParse({
        targetWeekStartDate: '2026-03-30',
        maxEvents: MAX_DUPLICATE_WEEK_EVENTS + 1,
      }).success,
    ).toBe(false);
  });

  it('valida weeklyRecurrenceSchema entre 1 y 12 semanas', () => {
    expect(weeklyRecurrenceSchema.safeParse({ enabled: true, repeatWeeks: 1 }).success).toBe(true);
    expect(
      weeklyRecurrenceSchema.safeParse({ enabled: true, repeatWeeks: MAX_WEEKLY_RECURRENCE_WEEKS })
        .success,
    ).toBe(true);
    expect(weeklyRecurrenceSchema.safeParse({ enabled: true, repeatWeeks: 0 }).success).toBe(false);
    expect(weeklyRecurrenceSchema.safeParse({ enabled: true, repeatWeeks: 13 }).success).toBe(
      false,
    );
  });
});

describe('shiftIsoByDaysInZone (DST Europe/Madrid)', () => {
  it('preserva la hora local al cruzar el cambio de hora de marzo (CET -> CEST)', () => {
    const start = localDateTimeInZoneToIso('2026-03-23', '09:00', TZ);
    const shifted = shiftIsoByDaysInZone(start, 7, TZ);
    const parts = getLocalDateParts(new Date(shifted), TZ);
    expect(parts.dateStr).toBe('2026-03-30');
    expect(parts.timeStr).toBe('09:00');
  });

  it('preserva la hora local al cruzar el cambio de hora de octubre (CEST -> CET)', () => {
    const start = localDateTimeInZoneToIso('2026-10-19', '17:30', TZ);
    const shifted = shiftIsoByDaysInZone(start, 7, TZ);
    const parts = getLocalDateParts(new Date(shifted), TZ);
    expect(parts.dateStr).toBe('2026-10-26');
    expect(parts.timeStr).toBe('17:30');
  });
});

describe('buildDuplicatePreviousWeekPlan', () => {
  it('marca sourceOutsideLoadedRange cuando la semana origen queda fuera del rango cargado', () => {
    const plan = buildDuplicatePreviousWeekPlan({
      events: [],
      calendars,
      targetWeekStartDate: '2026-04-06',
      timeZone: TZ,
      scope: 'all',
      activeOrgId: ORG_ID,
      userId: USER_ID,
      canManage: true,
      isCoworkerGroup: false,
      loadedRange: { start: '2026-04-01', end: '2026-04-30' },
    });

    expect(plan.sourceOutsideLoadedRange).toBe(true);
    expect(plan.toInsert).toEqual([]);
  });

  it('duplica eventos personales forzando campos de organización y split_group_id a null', () => {
    const events: DuplicateWeekEventCandidate[] = [
      {
        id: 'ev-1',
        calendar_id: PERSONAL_CAL_ID,
        organization_id: null,
        employee_id: EMP_ID,
        department_id: DEPT_ID,
        split_group_id: 'split-old-1',
        title: 'Boxeo',
        start_time: localDateTimeInZoneToIso('2026-03-23', '19:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '20:30', TZ),
      },
    ];

    const plan = buildDuplicatePreviousWeekPlan({
      events,
      calendars,
      targetWeekStartDate: '2026-03-30',
      timeZone: TZ,
      scope: 'personal',
      activeOrgId: ORG_ID,
      userId: USER_ID,
      canManage: false,
      isCoworkerGroup: false,
    });

    expect(plan.toInsert).toHaveLength(1);
    const item = plan.toInsert[0];
    expect(item.user_id).toBe(USER_ID);
    expect(item.organization_id).toBeNull();
    expect(item.employee_id).toBeNull();
    expect(item.department_id).toBeNull();
    expect(item.split_group_id).toBeNull();
    expect(getLocalDateParts(new Date(item.start_time), TZ)).toMatchObject({
      dateStr: '2026-03-30',
      timeStr: '19:00',
    });
  });

  it('asigna un nuevo split_group_id compartido en turnos partidos de trabajo', () => {
    const events: DuplicateWeekEventCandidate[] = [
      {
        id: 'ev-split-1',
        calendar_id: ORG_CAL_ID,
        organization_id: ORG_ID,
        employee_id: EMP_ID,
        department_id: DEPT_ID,
        shift_type: 'split',
        split_group_id: 'old-split-group',
        title: 'Turno partido',
        start_time: localDateTimeInZoneToIso('2026-03-23', '12:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '16:00', TZ),
      },
      {
        id: 'ev-split-2',
        calendar_id: ORG_CAL_ID,
        organization_id: ORG_ID,
        employee_id: EMP_ID,
        department_id: DEPT_ID,
        shift_type: 'split',
        split_group_id: 'old-split-group',
        title: 'Turno partido',
        start_time: localDateTimeInZoneToIso('2026-03-23', '19:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '23:00', TZ),
      },
    ];

    const plan = buildDuplicatePreviousWeekPlan({
      events,
      calendars,
      targetWeekStartDate: '2026-03-30',
      timeZone: TZ,
      scope: 'org',
      activeOrgId: ORG_ID,
      userId: USER_ID,
      canManage: true,
      isCoworkerGroup: false,
    });

    expect(plan.toInsert).toHaveLength(2);
    expect(plan.toInsert[0].split_group_id).toBeTruthy();
    expect(plan.toInsert[0].split_group_id).not.toBe('old-split-group');
    expect(plan.toInsert[0].split_group_id).toBe(plan.toInsert[1].split_group_id);
  });

  it('deduplica eventos ya existentes en la semana destino y dentro del mismo lote', () => {
    const events: DuplicateWeekEventCandidate[] = [
      {
        id: 'src-1',
        calendar_id: PERSONAL_CAL_ID,
        title: 'Gimnasio',
        start_time: localDateTimeInZoneToIso('2026-03-23', '09:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '10:00', TZ),
      },
      {
        id: 'src-2',
        calendar_id: PERSONAL_CAL_ID,
        title: 'gimnasio ',
        start_time: localDateTimeInZoneToIso('2026-03-23', '09:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '10:00', TZ),
      },
      {
        id: 'src-3',
        calendar_id: PERSONAL_CAL_ID,
        title: 'Lectura',
        start_time: localDateTimeInZoneToIso('2026-03-24', '20:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-24', '21:00', TZ),
      },
      {
        id: 'dst-existing',
        calendar_id: PERSONAL_CAL_ID,
        title: 'Lectura',
        start_time: localDateTimeInZoneToIso('2026-03-31', '20:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-31', '21:00', TZ),
      },
    ];

    const plan = buildDuplicatePreviousWeekPlan({
      events,
      calendars,
      targetWeekStartDate: '2026-03-30',
      timeZone: TZ,
      scope: 'personal',
      activeOrgId: null,
      userId: USER_ID,
      canManage: false,
      isCoworkerGroup: false,
    });

    expect(plan.toInsert).toHaveLength(1);
    expect(plan.toInsert[0].title).toBe('Gimnasio');
    expect(plan.skippedDuplicatesCount).toBe(2);
  });

  it('respeta aislamiento por scope y permisos (no copia calendarios ajenos sin permiso)', () => {
    const events: DuplicateWeekEventCandidate[] = [
      {
        id: 'other-personal',
        calendar_id: OTHER_CAL_ID,
        title: 'Privado ajeno',
        start_time: localDateTimeInZoneToIso('2026-03-23', '10:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '11:00', TZ),
      },
      {
        id: 'org-ev',
        calendar_id: ORG_CAL_ID,
        organization_id: ORG_ID,
        title: 'Turno equipo',
        start_time: localDateTimeInZoneToIso('2026-03-23', '10:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '14:00', TZ),
      },
    ];

    const plan = buildDuplicatePreviousWeekPlan({
      events,
      calendars,
      targetWeekStartDate: '2026-03-30',
      timeZone: TZ,
      scope: 'org',
      activeOrgId: ORG_ID,
      userId: USER_ID,
      canManage: false,
      isCoworkerGroup: false,
    });

    expect(plan.toInsert).toEqual([]);
  });
});

describe('buildWeeklyRecurringEventPayloads', () => {
  it('genera ocurrencias semanales preservando la hora local frente a DST', () => {
    const payloads = buildWeeklyRecurringEventPayloads({
      baseEvent: {
        calendar_id: PERSONAL_CAL_ID,
        employee_id: null,
        department_id: null,
        title: 'Entrenamiento',
        notes: 'Guantes',
        start_time: localDateTimeInZoneToIso('2026-03-23', '18:00', TZ),
        end_time: localDateTimeInZoneToIso('2026-03-23', '19:30', TZ),
      },
      userId: USER_ID,
      repeatWeeks: 3,
      timeZone: TZ,
    });

    expect(payloads).toHaveLength(3);
    expect(getLocalDateParts(new Date(payloads[0].start_time), TZ)).toMatchObject({
      dateStr: '2026-03-23',
      timeStr: '18:00',
    });
    expect(getLocalDateParts(new Date(payloads[1].start_time), TZ)).toMatchObject({
      dateStr: '2026-03-30',
      timeStr: '18:00',
    });
    expect(getLocalDateParts(new Date(payloads[2].start_time), TZ)).toMatchObject({
      dateStr: '2026-04-06',
      timeStr: '18:00',
    });
    for (const p of payloads) {
      expect(p.organization_id).toBeNull();
      expect(p.employee_id).toBeNull();
      expect(p.department_id).toBeNull();
      expect(p.shift_type).toBe('regular');
    }
  });

  it('rechaza repeatWeeks fuera del rango 1..12', () => {
    expect(() =>
      buildWeeklyRecurringEventPayloads({
        baseEvent: {
          calendar_id: PERSONAL_CAL_ID,
          title: 'Test',
          start_time: localDateTimeInZoneToIso('2026-03-23', '18:00', TZ),
          end_time: localDateTimeInZoneToIso('2026-03-23', '19:00', TZ),
        },
        userId: USER_ID,
        repeatWeeks: 13,
        timeZone: TZ,
      }),
    ).toThrow();
  });
});
