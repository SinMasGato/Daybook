import { describe, expect, it } from 'vitest';
import {
  computeCoworkerTodayShifts,
  computeOnDutyNow,
  computePersonalRestAlerts,
  computeTodayMedSummary,
  extractEmployeeDisplayName,
  getDepartmentLabel,
  getInitials,
  groupCompanyTodayEvents,
  isOwnDashboardEvent,
  resolvePersonalDashboardEvents,
  shouldShowTimeClockWidget,
  type DashboardCalendarMeta,
  type DashboardCalendarRef,
  type DashboardEmployeeCandidate,
  type DashboardEventItem,
  type DashboardWindowEventItem,
} from '../lib/services/dashboardService';
import { parseValidTodaySnapshot } from '../lib/offlineSnapshot';

describe('extractEmployeeDisplayName', () => {
  it('evita duplicar el nombre cuando el título repite "Turno <Nombre>"', () => {
    expect(extractEmployeeDisplayName('Turno Soto', 'Soto')).toBe('Soto');
    expect(extractEmployeeDisplayName('Servicio Naye', 'Naye')).toBe('Naye');
    expect(extractEmployeeDisplayName('Juan', 'Juan')).toBe('Juan');
  });

  it('mantiene el nombre del título o usa el del calendario como respaldo', () => {
    expect(extractEmployeeDisplayName('Cocina mañana', 'Personal')).toBe('Cocina mañana');
    expect(extractEmployeeDisplayName('   ', 'Toñin')).toBe('Toñin');
    expect(extractEmployeeDisplayName('   ', null)).toBe('Personal');
  });
});

describe('getInitials', () => {
  it('genera 2 iniciales en mayúsculas para nombres compuestos o simples', () => {
    expect(getInitials('Ana López')).toBe('AL');
    expect(getInitials('Soto')).toBe('SO');
    expect(getInitials('   ')).toBe('EQ');
  });
});

describe('getDepartmentLabel', () => {
  it('deduce áreas corporativas limpias sin etiquetas informales', () => {
    expect(getDepartmentLabel('work', 'Turno Cocina')).toBe('Cocina');
    expect(getDepartmentLabel('work', 'Sala noche')).toBe('Sala');
    expect(getDepartmentLabel('work', 'Barra tarde')).toBe('Barra');
    expect(getDepartmentLabel('boxing', 'Sesión')).toBe('Actividad');
    expect(getDepartmentLabel('work', 'Turno Soto')).toBe('Operaciones');
  });
});

describe('computeOnDutyNow', () => {
  const calendarMap = new Map<string, DashboardCalendarMeta>([
    ['cal-1', { name: 'Soto', color: '#1E3A8A', category: 'work' }],
    ['cal-2', { name: 'Naye', color: '#0F766E', category: 'work' }],
  ]);

  it('cuenta personal activo ahora mismo, agrupa por área y detecta próximo relevo/salida', () => {
    const events: DashboardEventItem[] = [
      {
        id: 'ev-1',
        calendar_id: 'cal-1',
        title: 'Turno Cocina',
        start_time: '2026-12-20T09:00:00Z',
        end_time: '2026-12-20T17:00:00Z',
      },
      {
        id: 'ev-2',
        calendar_id: 'cal-2',
        title: 'Turno Sala',
        start_time: '2026-12-20T11:00:00Z',
        end_time: '2026-12-20T15:00:00Z',
      },
      {
        id: 'ev-3',
        calendar_id: 'cal-1',
        title: 'Turno Noche',
        start_time: '2026-12-20T19:00:00Z',
        end_time: '2026-12-21T01:00:00Z',
      },
    ];

    // 13:00 UTC (14:00 Europe/Madrid en invierno): ev-1 y ev-2 activos; primero sale ev-2 (15:00 UTC = 16:00 Madrid)
    const nowMs = new Date('2026-12-20T13:00:00Z').getTime();
    const result = computeOnDutyNow(events, calendarMap, nowMs, 'Europe/Madrid');

    expect(result.onDutyCount).toBe(2);
    expect(result.activeEventIds).toEqual(['ev-1', 'ev-2']);
    expect(result.byDepartment).toEqual([
      { department: 'Cocina', count: 1 },
      { department: 'Sala', count: 1 },
    ]);
    expect(result.nextChangeTime).toBe('16:00');
    expect(result.nextChangeType).toBe('checkout');
  });

  it('incluye turnos nocturnos tras medianoche y detecta próxima entrada si nadie está activo', () => {
    const events: DashboardEventItem[] = [
      {
        id: 'ev-overnight',
        calendar_id: 'cal-1',
        title: 'Turno Cocina',
        start_time: '2026-12-19T21:00:00Z',
        end_time: '2026-12-20T03:00:00Z',
      },
      {
        id: 'ev-morning',
        calendar_id: 'cal-2',
        title: 'Turno Sala',
        start_time: '2026-12-20T08:00:00Z',
        end_time: '2026-12-20T14:00:00Z',
      },
    ];

    // 01:00 UTC sigue activo el turno nocturno
    const overnightMs = new Date('2026-12-20T01:00:00Z').getTime();
    const overnightResult = computeOnDutyNow(events, calendarMap, overnightMs, 'Europe/Madrid');
    expect(overnightResult.onDutyCount).toBe(1);
    expect(overnightResult.activeEventIds).toEqual(['ev-overnight']);
    expect(overnightResult.nextChangeTime).toBe('04:00');
    expect(overnightResult.nextChangeType).toBe('checkout');

    // 05:00 UTC no hay nadie activo; próxima entrada 08:00 UTC = 09:00 Madrid
    const betweenMs = new Date('2026-12-20T05:00:00Z').getTime();
    const betweenResult = computeOnDutyNow(events, calendarMap, betweenMs, 'Europe/Madrid');
    expect(betweenResult.onDutyCount).toBe(0);
    expect(betweenResult.nextChangeTime).toBe('09:00');
    expect(betweenResult.nextChangeType).toBe('checkin');
  });
});

describe('isOwnDashboardEvent y resolvePersonalDashboardEvents', () => {
  const calendars: DashboardCalendarRef[] = [
    { id: 'cal-personal', name: 'Personal', category: 'other', organization_id: null },
    { id: 'cal-work-own', name: 'Trabajo', category: 'work', organization_id: null },
    { id: 'cal-org', name: 'Cuadrante', category: 'work', organization_id: 'org-1' },
    { id: 'cal-legacy-me', name: 'Antiguo Yo', category: 'work', organization_id: 'org-1' },
  ];

  const employees: DashboardEmployeeCandidate[] = [
    { id: 'emp-me', full_name: 'Ana López', user_id: 'user-1', organization_id: 'org-1' },
    { id: 'emp-naye-unlinked', full_name: 'Naye', user_id: null, organization_id: 'org-1' },
    { id: 'emp-other', full_name: 'Soto', user_id: 'user-2', organization_id: 'org-1' },
    { id: 'emp-naye-other', full_name: 'Naye Ruiz', user_id: 'user-3', organization_id: 'org-1' },
  ];

  const myEmployeeIds = new Set(['emp-me']);
  const myLegacyCalIds = new Set(['cal-legacy-me']);

  it('aísla eventos personales por user_id y nunca hace fallback user_id en eventos de organización', () => {
    const ownPersonal: DashboardWindowEventItem = {
      id: 'p-1',
      user_id: 'user-1',
      organization_id: null,
      calendar_id: 'cal-personal',
      title: 'Dentista',
      start_time: '2026-12-27T16:00:00Z',
      end_time: '2026-12-27T17:00:00Z',
    };
    const otherPersonal: DashboardWindowEventItem = {
      id: 'p-2',
      user_id: 'user-2',
      organization_id: null,
      calendar_id: 'cal-personal',
      title: 'Cita ajena',
      start_time: '2026-12-27T16:00:00Z',
      end_time: '2026-12-27T17:00:00Z',
    };
    // Creado por user-1 en cuadrante compartido, pero asignado a Soto (user-2) -> NO es propio
    const orgCreatedByMeForSoto: DashboardWindowEventItem = {
      id: 'o-soto',
      user_id: 'user-1',
      organization_id: 'org-1',
      calendar_id: 'cal-org',
      employee_id: 'emp-other',
      title: 'Turno Soto',
      start_time: '2026-12-27T09:00:00Z',
      end_time: '2026-12-27T15:00:00Z',
    };
    // Sin employee_id ni roster match, aunque user_id === 'user-1' -> NO es propio
    const orgUnassignedCreatedByMe: DashboardWindowEventItem = {
      id: 'o-unassigned',
      user_id: 'user-1',
      organization_id: 'org-1',
      calendar_id: 'cal-org',
      employee_id: null,
      title: 'Turno de mañana',
      start_time: '2026-12-27T09:00:00Z',
      end_time: '2026-12-27T15:00:00Z',
    };
    // Turno compartido resuelto por rosterName contra empleado sin user_id
    const orgRosterMatch: DashboardWindowEventItem = {
      id: 'o-naye',
      user_id: 'user-owner',
      organization_id: 'org-1',
      calendar_id: 'cal-org',
      employee_id: 'emp-naye-unlinked',
      title: 'Cocina',
      start_time: '2026-12-27T10:00:00Z',
      end_time: '2026-12-27T18:00:00Z',
    };
    // Turno legado resuelto cuando employee_id es null
    const orgLegacyMatch: DashboardWindowEventItem = {
      id: 'o-legacy',
      user_id: 'user-owner',
      organization_id: 'org-1',
      calendar_id: 'cal-legacy-me',
      employee_id: null,
      title: 'Turno',
      start_time: '2026-12-28T10:00:00Z',
      end_time: '2026-12-28T18:00:00Z',
    };

    const common = {
      userId: 'user-1',
      employees,
      calendars,
      myEmployeeIds,
      myLegacyCalIds,
      rosterName: 'Naye',
    };

    expect(isOwnDashboardEvent({ event: ownPersonal, ...common })).toBe(true);
    expect(isOwnDashboardEvent({ event: otherPersonal, ...common })).toBe(false);
    expect(isOwnDashboardEvent({ event: orgCreatedByMeForSoto, ...common })).toBe(false);
    expect(isOwnDashboardEvent({ event: orgUnassignedCreatedByMe, ...common })).toBe(false);
    expect(isOwnDashboardEvent({ event: orgRosterMatch, ...common })).toBe(true);
    expect(isOwnDashboardEvent({ event: orgLegacyMatch, ...common })).toBe(true);

    // Si otro empleado distinto tiene el mismo nombre pero user_id de otra persona, se rechaza
    expect(
      isOwnDashboardEvent({
        event: {
          id: 'o-homonym',
          user_id: 'user-owner',
          organization_id: 'org-1',
          calendar_id: 'cal-org',
          employee_id: 'emp-naye-other',
          title: 'Turno Naye Ruiz',
          start_time: '2026-12-27T10:00:00Z',
          end_time: '2026-12-27T18:00:00Z',
        },
        ...common,
        rosterName: 'Naye Ruiz',
      }),
    ).toBe(false);
  });

  it('resuelve turnos compartidos por roster_name, próximo turno y temas personales', () => {
    const events: DashboardWindowEventItem[] = [
      {
        id: 'shift-other',
        user_id: 'user-1',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: 'emp-other',
        title: 'Turno Soto',
        start_time: '2026-12-27T08:00:00Z',
        end_time: '2026-12-27T14:00:00Z',
      },
      {
        id: 'shift-mine-today',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: null,
        title: 'Turno Naye tarde',
        start_time: '2026-12-27T15:00:00Z',
        end_time: '2026-12-27T21:00:00Z',
      },
      {
        id: 'shift-mine-tomorrow',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: 'emp-me',
        title: 'Cocina mañana',
        start_time: '2026-12-28T08:00:00Z',
        end_time: '2026-12-28T16:00:00Z',
      },
      {
        id: 'personal-1',
        user_id: 'user-1',
        organization_id: null,
        calendar_id: 'cal-personal',
        title: 'Médico',
        start_time: '2026-12-27T11:00:00Z',
        end_time: '2026-12-27T12:00:00Z',
      },
      {
        id: 'personal-past',
        user_id: 'user-1',
        organization_id: null,
        calendar_id: 'cal-personal',
        title: 'Pasado',
        start_time: '2026-12-26T10:00:00Z',
        end_time: '2026-12-26T11:00:00Z',
      },
    ];

    const resolved = resolvePersonalDashboardEvents({
      events,
      userId: 'user-1',
      employees,
      calendars,
      myEmployeeIds,
      myLegacyCalIds,
      rosterName: 'Naye',
      todayStr: '2026-12-27',
      nowMs: Date.parse('2026-12-27T09:00:00Z'),
      timeZone: 'Europe/Madrid',
    });

    expect(resolved.ownTodayWorkEvents.map((e) => e.id)).toEqual(['shift-mine-today']);
    expect(resolved.ownTodayEvents.map((e) => e.id)).toEqual(['shift-mine-today', 'personal-1']);
    expect(resolved.upcomingWorkShift?.id).toBe('shift-mine-today');
    expect(resolved.upcomingPersonalEvents.map((e) => e.id)).toEqual(['personal-1']);
  });
});

describe('computeTodayMedSummary', () => {
  it('cuenta solo medicinas activas y elige la próxima toma pendiente >= nowTimeStr o la primera si pasaron todas', () => {
    const medications = [
      { id: 'med-1', name: 'Vitamina D', dosage: '1 cápsula', schedule_times: ['08:00', '21:00'], active: true },
      { id: 'med-2', name: 'Hierro', dosage: null, schedule_times: ['14:00'], active: true },
      { id: 'med-inactive', name: 'Antigua', dosage: '10 mg', schedule_times: ['10:00'], active: false },
    ];
    const logs = [{ medication_id: 'med-1', scheduled_time: '08:00', taken: true }];

    const midDay = computeTodayMedSummary({ medications, logs, nowTimeStr: '12:00' });
    expect(midDay.totalSlots).toBe(3);
    expect(midDay.takenCount).toBe(1);
    expect(midDay.pendingCount).toBe(2);
    expect(midDay.nextPendingSlot).toEqual({
      medicationId: 'med-2',
      name: 'Hierro',
      dosage: null,
      scheduledTime: '14:00',
      taken: false,
    });

    const lateNight = computeTodayMedSummary({ medications, logs, nowTimeStr: '23:30' });
    expect(lateNight.nextPendingSlot?.scheduledTime).toBe('14:00');
  });

  it('devuelve nextPendingSlot=null cuando todas las tomas están completadas', () => {
    const summary = computeTodayMedSummary({
      medications: [{ id: 'm1', name: 'Omega 3', schedule_times: ['09:00'], active: true }],
      logs: [{ medication_id: 'm1', scheduled_time: '09:00', taken: true }],
      nowTimeStr: '08:00',
    });
    expect(summary.totalSlots).toBe(1);
    expect(summary.takenCount).toBe(1);
    expect(summary.pendingCount).toBe(0);
    expect(summary.nextPendingSlot).toBeNull();
  });

  it('filtra medicaciones según days_of_week cuando se pasa todayDateStr', () => {
    const medications = [
      { id: 'm-lxv', name: 'Vitamina D', schedule_times: ['09:00'], days_of_week: [1, 3, 5], active: true },
      { id: 'm-all', name: 'Omega 3', schedule_times: ['10:00'], days_of_week: null, active: true },
    ];

    // 2026-12-21 es Lunes (1) -> ambas pautadas
    const monday = computeTodayMedSummary({
      medications,
      logs: [],
      nowTimeStr: '08:00',
      todayDateStr: '2026-12-21',
    });
    expect(monday.totalSlots).toBe(2);

    // 2026-12-22 es Martes (2) -> solo la diaria
    const tuesday = computeTodayMedSummary({
      medications,
      logs: [],
      nowTimeStr: '08:00',
      todayDateStr: '2026-12-22',
    });
    expect(tuesday.totalSlots).toBe(1);
    expect(tuesday.slots[0]?.medicationId).toBe('m-all');
  });
});

describe('computePersonalRestAlerts', () => {
  it('detecta descansos < 12h desde todayStr sin falsos positivos en turnos partidos', () => {
    const ownWorkEvents: DashboardWindowEventItem[] = [
      // Ayer -> hoy: turno acaba 22:00 UTC y el siguiente empieza 08:00 UTC (10h = 600m < 720m)
      {
        id: 'w-prev',
        calendar_id: 'cal-1',
        employee_id: 'emp-1',
        title: 'Tarde',
        start_time: '2026-12-26T14:00:00Z',
        end_time: '2026-12-26T22:00:00Z',
      },
      // Hoy turno partido (pausa de 2h en medio NO es violación de descanso)
      {
        id: 'w-today-1',
        calendar_id: 'cal-1',
        employee_id: null,
        title: 'Mañana',
        start_time: '2026-12-27T08:00:00Z',
        end_time: '2026-12-27T12:00:00Z',
      },
      {
        id: 'w-today-2',
        calendar_id: 'cal-work-personal',
        employee_id: null,
        title: 'Tarde',
        start_time: '2026-12-27T14:00:00Z',
        end_time: '2026-12-27T18:00:00Z',
      },
    ];

    const alerts = computePersonalRestAlerts({
      ownWorkEvents,
      userId: 'user-1',
      todayStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0].previousDate).toBe('2026-12-26');
    expect(alerts[0].nextDate).toBe('2026-12-27');
    expect(alerts[0].restMinutes).toBe(600);
  });
});

describe('shouldShowTimeClockWidget', () => {
  it('oculta fichaje en coworker_group salvo que haya un fichaje activo', () => {
    expect(shouldShowTimeClockWidget({ coworkerOnly: true, hasActiveClockEntry: false })).toBe(true);
    expect(shouldShowTimeClockWidget({ coworkerOnly: true, hasActiveClockEntry: true })).toBe(true);
    expect(shouldShowTimeClockWidget({ coworkerOnly: false, hasActiveClockEntry: false })).toBe(true);
    expect(shouldShowTimeClockWidget({ coworkerOnly: false, hasActiveClockEntry: true })).toBe(true);
  });
});

describe('computeCoworkerTodayShifts', () => {
  const calendars: DashboardCalendarRef[] = [
    { id: 'cal-personal', name: 'Personal', category: 'other', organization_id: null },
    { id: 'cal-org', name: 'Cuadrante', category: 'work', organization_id: 'org-1' },
    { id: 'cal-legacy-me', name: 'Antiguo Yo', category: 'work', organization_id: 'org-1' },
  ];

  const calendarMetaById: Record<string, { name: string; color: string; category?: string }> = {
    'cal-personal': { name: 'Personal', color: '#64748B', category: 'other' },
    'cal-org': { name: 'Cuadrante', color: '#0F766E', category: 'work' },
    'cal-legacy-me': { name: 'Antiguo Yo', color: '#1E3A8A', category: 'work' },
  };

  const employees: DashboardEmployeeCandidate[] = [
    { id: 'emp-me', full_name: 'Ana López', user_id: 'user-1', organization_id: 'org-1' },
    { id: 'emp-soto', full_name: 'Soto Pérez', user_id: 'user-2', organization_id: 'org-1' },
    { id: 'emp-lucia', full_name: 'Lucía Díaz', user_id: 'user-3', organization_id: 'org-1' },
  ];

  it('excluye eventos personales y turnos propios, ordena y minimiza campos', () => {
    const todayEvents: DashboardWindowEventItem[] = [
      {
        id: 'ev-personal',
        user_id: 'user-1',
        organization_id: null,
        calendar_id: 'cal-personal',
        title: 'Dentista',
        notes: 'Privado',
        start_time: '2026-12-27T09:00:00Z',
        end_time: '2026-12-27T10:00:00Z',
      },
      {
        id: 'ev-my-emp',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: 'emp-me',
        title: 'Turno Ana',
        start_time: '2026-12-27T08:00:00Z',
        end_time: '2026-12-27T14:00:00Z',
      },
      {
        id: 'ev-my-legacy',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-legacy-me',
        employee_id: null,
        title: 'Turno antiguo',
        start_time: '2026-12-27T08:00:00Z',
        end_time: '2026-12-27T14:00:00Z',
      },
      {
        id: 'ev-my-roster',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: null,
        title: 'Turno Naye tarde',
        start_time: '2026-12-27T14:00:00Z',
        end_time: '2026-12-27T20:00:00Z',
      },
      {
        id: 'ev-soto',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: 'emp-soto',
        title: 'Turno Soto',
        notes: 'No debe filtrarse',
        start_time: '2026-12-27T09:00:00Z',
        end_time: '2026-12-27T15:00:00Z',
      },
      {
        id: 'ev-lucia',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: 'emp-lucia',
        title: 'Turno Lucía',
        start_time: '2026-12-27T09:00:00Z',
        end_time: '2026-12-27T16:00:00Z',
      },
      {
        id: 'ev-invalid',
        user_id: 'user-owner',
        organization_id: 'org-1',
        calendar_id: 'cal-org',
        employee_id: 'emp-soto',
        title: 'Turno inválido',
        start_time: '2026-12-27T15:00:00Z',
        end_time: '2026-12-27T14:00:00Z',
      },
    ];

    const result = computeCoworkerTodayShifts({
      todayEvents,
      calendarMetaById,
      calendars,
      employees,
      myEmployeeIds: new Set(['emp-me']),
      myLegacyCalIds: new Set(['cal-legacy-me']),
      rosterName: 'Naye',
      userId: 'user-1',
      timeZone: 'Europe/Madrid',
    });

    expect(result).toHaveLength(2);
    expect(result.map((s) => s.id)).toEqual(['ev-lucia', 'ev-soto']);
    expect(Object.keys(result[0]).sort()).toEqual([
      'color',
      'displayName',
      'endTimeLabel',
      'id',
      'initials',
      'startTimeLabel',
    ]);
    expect(result[0].displayName).toBe('Lucía Díaz');
    expect(result[0].initials).toBe('LD');
  });
});

describe('parseValidTodaySnapshot', () => {
  it('devuelve el snapshot válido cuando la fecha coincide', () => {
    const raw = JSON.stringify({
      dateStr: '2026-12-27',
      eventsCount: 2,
      plannedMinutesToday: 480,
      netMinutes: 90,
      nextShiftLabel: '27 dic 16:00 - 23:00 · Turno tarde',
      nextMedLabel: '20:00 · Omeprazol',
      savedAt: '12:30',
    });

    expect(parseValidTodaySnapshot(raw, '2026-12-27')).toEqual({
      dateStr: '2026-12-27',
      eventsCount: 2,
      plannedMinutesToday: 480,
      netMinutes: 90,
      nextShiftLabel: '27 dic 16:00 - 23:00 · Turno tarde',
      nextMedLabel: '20:00 · Omeprazol',
      savedAt: '12:30',
    });
  });

  it('devuelve null si la fecha no coincide o el JSON es inválido', () => {
    const stale = JSON.stringify({
      dateStr: '2026-12-26',
      eventsCount: 1,
      plannedMinutesToday: 240,
      netMinutes: 0,
      nextShiftLabel: null,
      nextMedLabel: null,
      savedAt: '10:00',
    });

    expect(parseValidTodaySnapshot(stale, '2026-12-27')).toBeNull();
    expect(parseValidTodaySnapshot('{no-json', '2026-12-27')).toBeNull();
    expect(parseValidTodaySnapshot(null, '2026-12-27')).toBeNull();
  });
});

describe('groupCompanyTodayEvents liveStatus y orden', () => {
  it('calcula live, upcoming, finished, progressPercent y ordena primero en vivo', () => {
    const calendarMap = new Map([
      ['cal-1', { name: 'Turno', color: '#1E3A8A', category: 'work' }],
    ]);
    const nowMs = Date.parse('2026-12-31T10:00:00.000Z');
    const grouped = groupCompanyTodayEvents({
      todayEvents: [
        {
          id: 'ev-finished',
          title: 'Turno Ana',
          start_time: '2026-12-31T06:00:00.000Z',
          end_time: '2026-12-31T08:00:00.000Z',
          calendar_id: 'cal-1',
          organization_id: 'org-1',
          employee_id: null,
          department_id: null,
          shift_type: 'regular',
          notes: null,
          user_id: 'u1',
        },
        {
          id: 'ev-upcoming',
          title: 'Turno Luis',
          start_time: '2026-12-31T12:00:00.000Z',
          end_time: '2026-12-31T16:00:00.000Z',
          calendar_id: 'cal-1',
          organization_id: 'org-1',
          employee_id: null,
          department_id: null,
          shift_type: 'regular',
          notes: null,
          user_id: 'u2',
        },
        {
          id: 'ev-live',
          title: 'Turno Marta',
          start_time: '2026-12-31T08:00:00.000Z',
          end_time: '2026-12-31T12:00:00.000Z',
          calendar_id: 'cal-1',
          organization_id: 'org-1',
          employee_id: null,
          department_id: null,
          shift_type: 'regular',
          notes: null,
          user_id: 'u3',
        },
      ],
      calendarMap,
      departmentNameById: new Map(),
      employeeById: new Map(),
      employeeByLegacyCalId: new Map(),
      activeEventIds: [],
      timeZone: 'Europe/Madrid',
      nowMs,
    });

    expect(grouped.map((g) => g.employeeName)).toEqual(['Marta', 'Luis', 'Ana']);
    expect(grouped[0].liveStatus).toBe('live');
    expect(grouped[0].progressPercent).toBe(50);
    expect(grouped[1].liveStatus).toBe('upcoming');
    expect(grouped[1].nextStartTimeLabel).toBe('13:00');
    expect(grouped[2].liveStatus).toBe('finished');
    expect(grouped[2].progressPercent).toBeNull();
  });
});
