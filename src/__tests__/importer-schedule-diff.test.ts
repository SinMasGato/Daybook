import { describe, expect, it } from 'vitest';
import {
  computeScheduleImportDiff,
  type EditableScheduleRow,
  type ExistingScheduleEventRow,
} from '@/components/importer/importerUtils';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const CAL_WORK_ORG = '33333333-3333-4333-8333-333333333333';
const CAL_WORK_OWN = '44444444-4444-4444-8444-444444444444';

const BASE_CALENDARS: CalendarRow[] = [
  {
    id: CAL_WORK_ORG,
    user_id: 'user-1',
    organization_id: ORG_ID,
    name: 'Ana',
    category: 'work',
    color: '#1E3A8A',
    is_visible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: CAL_WORK_OWN,
    user_id: 'user-1',
    organization_id: null,
    name: 'Trabajo',
    category: 'work',
    color: '#2563EB',
    is_visible: true,
    created_at: '2026-01-01T00:00:00Z',
  },
];

describe('computeScheduleImportDiff', () => {
  it('clasifica unchanged, changed, added y removedCandidates en bucket org', () => {
    const existing: ExistingScheduleEventRow[] = [
      // 2026-11-10: Ana 08:00-16:00 (unchanged)
      {
        id: 'ev-same',
        calendar_id: CAL_WORK_ORG,
        organization_id: ORG_ID,
        title: 'Turno Ana',
        start_time: '2026-11-10T07:00:00.000Z',
        end_time: '2026-11-10T15:00:00.000Z',
      },
      // 2026-11-11: Ana 08:00-16:00 (changed -> 14:00-22:00)
      {
        id: 'ev-old',
        calendar_id: CAL_WORK_ORG,
        organization_id: ORG_ID,
        title: 'Mañana',
        start_time: '2026-11-11T07:00:00.000Z',
        end_time: '2026-11-11T15:00:00.000Z',
      },
      // 2026-11-11: segundo turno existente no presente en la captura (removedCandidate)
      {
        id: 'ev-removed',
        calendar_id: CAL_WORK_ORG,
        organization_id: ORG_ID,
        title: 'Extra',
        start_time: '2026-11-11T18:00:00.000Z',
        end_time: '2026-11-11T20:00:00.000Z',
      },
    ];

    const incoming: EditableScheduleRow[] = [
      {
        id: 'r-same',
        title: 'turno ana',
        date: '2026-11-10',
        startTime: '08:00',
        endTime: '16:00',
        suggestedCategory: 'work',
        personName: 'Ana',
        confidence: 'high',
        calendarId: CAL_WORK_ORG,
        selected: true,
      },
      {
        id: 'r-changed',
        title: 'Tarde',
        date: '2026-11-11',
        startTime: '14:00',
        endTime: '22:00',
        suggestedCategory: 'work',
        personName: 'Ana',
        confidence: 'high',
        calendarId: CAL_WORK_ORG,
        selected: true,
      },
      {
        id: 'r-new-person',
        title: 'Turno Luis',
        date: '2026-11-12',
        startTime: '09:00',
        endTime: '17:00',
        suggestedCategory: 'work',
        personName: 'Luis',
        confidence: 'high',
        calendarId: '',
        selected: true,
      },
    ];

    const diff = computeScheduleImportDiff({
      incomingRows: incoming,
      existingEvents: existing,
      calendars: BASE_CALENDARS,
      targetBucket: `org:${ORG_ID}`,
      timeZone: 'Europe/Madrid',
    });

    expect(diff.counts).toEqual({
      added: 1,
      changed: 1,
      unchanged: 1,
      removed: 1,
    });
    expect(diff.byRowId['r-same'].status).toBe('unchanged');
    expect(diff.byRowId['r-changed']).toMatchObject({
      status: 'changed',
      existingEventId: 'ev-old',
      previousLabel: '08:00–16:00 · Mañana',
    });
    expect(diff.byRowId['r-new-person']).toMatchObject({
      status: 'added',
      existingEventId: null,
      previousLabel: null,
    });
    expect(diff.removedCandidates.map((c) => c.id)).toEqual(['ev-removed']);
  });

  it('aisla estrictamente eventos org de eventos propios (own_work)', () => {
    const existing: ExistingScheduleEventRow[] = [
      {
        id: 'ev-org',
        calendar_id: CAL_WORK_ORG,
        organization_id: ORG_ID,
        title: 'Turno Ana',
        start_time: '2026-11-10T07:00:00.000Z',
        end_time: '2026-11-10T15:00:00.000Z',
      },
      {
        id: 'ev-own',
        calendar_id: CAL_WORK_OWN,
        organization_id: null,
        title: 'Turno propio',
        start_time: '2026-11-10T07:00:00.000Z',
        end_time: '2026-11-10T15:00:00.000Z',
      },
    ];

    const incoming: EditableScheduleRow[] = [
      {
        id: 'r-own',
        title: 'Turno propio',
        date: '2026-11-10',
        startTime: '08:00',
        endTime: '16:00',
        suggestedCategory: 'work',
        confidence: 'high',
        calendarId: CAL_WORK_OWN,
        selected: true,
      },
    ];

    const diff = computeScheduleImportDiff({
      incomingRows: incoming,
      existingEvents: existing,
      calendars: BASE_CALENDARS,
      targetBucket: 'own_work',
      timeZone: 'Europe/Madrid',
    });

    expect(diff.counts).toEqual({ added: 0, changed: 0, unchanged: 1, removed: 0 });
    expect(diff.byRowId['r-own'].existingEventId).toBe('ev-own');
  });

  it('empareja turnos nocturnos correctamente por fecha local de inicio', () => {
    const existing: ExistingScheduleEventRow[] = [
      {
        id: 'ev-night',
        calendar_id: CAL_WORK_OWN,
        organization_id: null,
        title: 'Noche',
        start_time: '2026-11-10T21:00:00.000Z', // 22:00 CET
        end_time: '2026-11-11T05:00:00.000Z',   // 06:00 CET (+1d)
      },
    ];

    const incoming: EditableScheduleRow[] = [
      {
        id: 'r-night',
        title: 'Noche',
        date: '2026-11-10',
        startTime: '22:00',
        endTime: '06:00',
        suggestedCategory: 'work',
        confidence: 'high',
        calendarId: CAL_WORK_OWN,
        selected: true,
      },
    ];

    const diff = computeScheduleImportDiff({
      incomingRows: incoming,
      existingEvents: existing,
      calendars: BASE_CALENDARS,
      targetBucket: 'own_work',
      timeZone: 'Europe/Madrid',
    });

    expect(diff.counts).toEqual({ added: 0, changed: 0, unchanged: 1, removed: 0 });
    expect(diff.byRowId['r-night'].status).toBe('unchanged');
  });
});
