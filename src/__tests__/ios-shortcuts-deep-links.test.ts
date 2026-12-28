import { describe, expect, it } from 'vitest';
import { parseOvertimeQuickParam } from '@/lib/services/overtimeService';
import {
  findNextPendingMedicationSlot,
  parseMedsFocusParam,
  type MedicationAdherenceInputMed,
} from '@/lib/services/medicationAdherenceService';

describe('parseOvertimeQuickParam', () => {
  it('aplica lista blanca estricta para ?quick=', () => {
    expect(parseOvertimeQuickParam('now')).toBe('now');
    expect(parseOvertimeQuickParam(['now', 'other'])).toBe('now');
    expect(parseOvertimeQuickParam('invalid')).toBeNull();
    expect(parseOvertimeQuickParam('https://evil.com')).toBeNull();
    expect(parseOvertimeQuickParam(undefined)).toBeNull();
  });
});

describe('parseMedsFocusParam', () => {
  it('aplica lista blanca estricta para ?focus=', () => {
    expect(parseMedsFocusParam('next')).toBe('next');
    expect(parseMedsFocusParam(['next', 'x'])).toBe('next');
    expect(parseMedsFocusParam('all')).toBeNull();
    expect(parseMedsFocusParam(undefined)).toBeNull();
  });
});

describe('findNextPendingMedicationSlot', () => {
  const baseMeds: MedicationAdherenceInputMed[] = [
    {
      id: 'med-inactive',
      name: 'Inactiva',
      schedule_times: ['10:00'],
      days_of_week: null,
      active: false,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'med-other-day',
      name: 'Solo martes',
      schedule_times: ['10:00'],
      days_of_week: [2], // Martes (2026-12-28 es lunes = 1)
      active: true,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'med-a',
      name: 'Aspirina',
      schedule_times: ['08:00', '14:00'],
      days_of_week: null,
      active: true,
      created_at: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'med-b',
      name: 'Vitamina D',
      schedule_times: ['09:00', '14:00'],
      days_of_week: [1, 3, 5],
      active: true,
      created_at: '2026-01-01T00:00:00.000Z',
    },
  ];

  it('prioriza la próxima toma upcoming sobre overdue y desempata por nombre', () => {
    const next = findNextPendingMedicationSlot({
      medications: baseMeds,
      logs: [{ medication_id: 'med-a', scheduled_time: '08:00', taken: true }],
      todayDateStr: '2026-12-28',
      nowTimeStr: '12:00',
    });

    expect(next).toEqual({
      medicationId: 'med-a',
      medicationName: 'Aspirina',
      scheduledTime: '14:00',
      key: 'med-a__14:00',
      status: 'upcoming',
    });
  });

  it('devuelve la primera overdue si todas las pendientes ya pasaron', () => {
    const next = findNextPendingMedicationSlot({
      medications: baseMeds,
      logs: [
        { medication_id: 'med-a', scheduled_time: '14:00', taken: true },
        { medication_id: 'med-b', scheduled_time: '14:00', taken: true },
      ],
      todayDateStr: '2026-12-28',
      nowTimeStr: '20:00',
    });

    expect(next).toEqual({
      medicationId: 'med-a',
      medicationName: 'Aspirina',
      scheduledTime: '08:00',
      key: 'med-a__08:00',
      status: 'overdue',
    });
  });

  it('devuelve null si todo está tomado o no hay tomas programadas hoy', () => {
    const none = findNextPendingMedicationSlot({
      medications: baseMeds,
      logs: [
        { medication_id: 'med-a', scheduled_time: '08:00', taken: true },
        { medication_id: 'med-a', scheduled_time: '14:00', taken: true },
        { medication_id: 'med-b', scheduled_time: '09:00', taken: true },
        { medication_id: 'med-b', scheduled_time: '14:00', taken: true },
      ],
      todayDateStr: '2026-12-28',
      nowTimeStr: '12:00',
    });
    expect(none).toBeNull();
  });
});
