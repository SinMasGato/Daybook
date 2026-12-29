import { describe, expect, it } from 'vitest';
import {
  buildUnmatchedLinkPlan,
  formatAgendaDisplayTitle,
  groupAgendaDayEvents,
  linkUnmatchedWorkEventsSchema,
  type RosterCalendarCandidate,
  type RosterEmployeeCandidate,
  type ScheduleEventItem,
} from '@/lib/services/scheduleService';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';
const EMP_ID = '33333333-3333-4333-8333-333333333333';
const EMP2_ID = '44444444-4444-4444-8444-444444444444';
const CAL_ID = '55555555-5555-4555-8555-555555555555';
const EV1_ID = '66666666-6666-4666-8666-666666666666';
const EV2_ID = '77777777-7777-4777-8777-777777777777';

describe('formatAgendaDisplayTitle', () => {
  it('elimina la repetición Turno <Nombre> cuando coincide con el empleado', () => {
    expect(
      formatAgendaDisplayTitle({
        title: 'Turno Juan',
        employeeName: 'Juan',
        isWorkEvent: true,
      }),
    ).toBe('Juan');
  });

  it('conserva títulos descriptivos distintos al nombre del empleado', () => {
    expect(
      formatAgendaDisplayTitle({
        title: 'Apertura Barra',
        employeeName: 'Juan',
        isWorkEvent: true,
      }),
    ).toBe('Apertura Barra');
  });
});

describe('groupAgendaDayEvents', () => {
  it('agrupa turnos partidos del mismo empleado en una sola tarjeta con duración total', () => {
    const employees: RosterEmployeeCandidate[] = [
      { id: EMP_ID, full_name: 'Juan', organization_id: ORG_ID, is_active: true },
    ];
    const events: ScheduleEventItem[] = [
      {
        id: EV1_ID,
        calendar_id: CAL_ID,
        organization_id: ORG_ID,
        employee_id: EMP_ID,
        title: 'Turno Juan',
        start_time: '2026-04-06T08:00:00.000Z',
        end_time: '2026-04-06T14:00:00.000Z',
      },
      {
        id: EV2_ID,
        calendar_id: CAL_ID,
        organization_id: ORG_ID,
        employee_id: EMP_ID,
        title: 'Turno Juan',
        start_time: '2026-04-06T17:30:00.000Z',
        end_time: '2026-04-06T21:30:00.000Z',
      },
    ];

    const groups = groupAgendaDayEvents({
      dateStr: '2026-04-06',
      events,
      employees,
      timeZone: 'UTC',
    });

    expect(groups).toHaveLength(1);
    expect(groups[0].displayTitle).toBe('Juan');
    expect(groups[0].totalMinutes).toBe(600);
    expect(groups[0].durationLabel).toBe('10h');
    expect(groups[0].timeRangeLabel).toBe('08:00–14:00 / 17:30–21:30');
    expect(groups[0].eventIds).toEqual([EV1_ID, EV2_ID]);
  });
});

describe('linkUnmatchedWorkEventsSchema y buildUnmatchedLinkPlan', () => {
  const employees: RosterEmployeeCandidate[] = [
    {
      id: EMP_ID,
      full_name: 'Juan',
      organization_id: ORG_ID,
      department_id: null,
      legacy_calendar_id: null,
      is_active: true,
    },
    {
      id: EMP2_ID,
      full_name: 'Ana',
      organization_id: OTHER_ORG_ID,
      is_active: true,
    },
  ];
  const calendars: RosterCalendarCandidate[] = [
    { id: CAL_ID, name: 'Juan', organization_id: ORG_ID },
  ];
  const events: ScheduleEventItem[] = [
    {
      id: EV1_ID,
      calendar_id: CAL_ID,
      organization_id: ORG_ID,
      employee_id: null,
      title: 'Turno',
      start_time: '2026-04-06T08:00:00.000Z',
      end_time: '2026-04-06T14:00:00.000Z',
    },
  ];

  it('valida el esquema Zod y construye plan con legacyCalendarIdToAssign', () => {
    const parsed = linkUnmatchedWorkEventsSchema.safeParse({
      organizationId: ORG_ID,
      employeeId: EMP_ID,
      eventIds: [EV1_ID],
    });
    expect(parsed.success).toBe(true);

    const plan = buildUnmatchedLinkPlan({
      organizationId: ORG_ID,
      employeeId: EMP_ID,
      eventIds: [EV1_ID],
      events,
      employees,
      calendars,
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.data.validEventIds).toEqual([EV1_ID]);
      expect(plan.data.legacyCalendarIdToAssign).toBe(CAL_ID);
    }
  });

  it('rechaza empleados de otra organización', () => {
    const plan = buildUnmatchedLinkPlan({
      organizationId: ORG_ID,
      employeeId: EMP2_ID,
      eventIds: [EV1_ID],
      events,
      employees,
      calendars,
    });
    expect(plan.ok).toBe(false);
  });
});
