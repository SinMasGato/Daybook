import { describe, expect, it } from 'vitest';
import {
  computeMedicationAdherenceSummary,
  resolveMedsLogDate,
} from '../lib/services/medicationAdherenceService';

describe('resolveMedsLogDate', () => {
  const today = '2026-12-28';

  it('acepta hoy, ayer y el límite exacto de -14 días', () => {
    expect(resolveMedsLogDate('2026-12-28', today, 14)).toBe('2026-12-28');
    expect(resolveMedsLogDate('2026-12-27', today, 14)).toBe('2026-12-27');
    expect(resolveMedsLogDate('2026-12-14', today, 14)).toBe('2026-12-14');
  });

  it('rechaza fechas fuera de rango (-15d o futuras) devolviendo hoy', () => {
    expect(resolveMedsLogDate('2026-12-13', today, 14)).toBe(today);
    expect(resolveMedsLogDate('2026-12-29', today, 14)).toBe(today);
  });

  it('rechaza fechas imposibles y formatos inválidos devolviendo hoy', () => {
    expect(resolveMedsLogDate('2026-02-30', today, 14)).toBe(today);
    expect(resolveMedsLogDate('2026-13-01', today, 14)).toBe(today);
    expect(resolveMedsLogDate('28-12-2026', today, 14)).toBe(today);
    expect(resolveMedsLogDate('', today, 14)).toBe(today);
    expect(resolveMedsLogDate(null, today, 14)).toBe(today);
    expect(resolveMedsLogDate(undefined, today, 14)).toBe(today);
  });
});

describe('computeMedicationAdherenceSummary', () => {
  it('calcula ventana de 7 días y adherencia global correctamente', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-1',
          name: 'Ibuprofeno',
          dosage: '600mg',
          schedule_times: ['08:00', '20:00'],
          active: true,
          created_at: '2026-12-01T10:00:00Z',
        },
        {
          id: 'med-2',
          name: 'Omeprazol',
          dosage: '20mg',
          schedule_times: ['07:30'],
          active: true,
          created_at: '2026-12-01T10:00:00Z',
        },
      ],
      logs: [
        // Ibuprofeno: 10 tomas en 7 días (de 14 programadas)
        { medication_id: 'med-1', log_date: '2026-12-21', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-21', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-22', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-23', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-23', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-24', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-25', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-25', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-26', taken: true },
        { medication_id: 'med-1', log_date: '2026-12-27', taken: true },
        // Omeprazol: 4 tomas en 7 días (de 7 programadas)
        { medication_id: 'med-2', log_date: '2026-12-21', taken: true },
        { medication_id: 'med-2', log_date: '2026-12-23', taken: true },
        { medication_id: 'med-2', log_date: '2026-12-25', taken: true },
        { medication_id: 'med-2', log_date: '2026-12-27', taken: true },
      ],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.startDateStr).toBe('2026-12-21');
    expect(summary.endDateStr).toBe('2026-12-27');
    expect(summary.windowDays).toBe(7);
    expect(summary.totalScheduled).toBe(21);
    expect(summary.totalTaken).toBe(14);
    expect(summary.overallPct).toBe(67);
    expect(summary.items).toEqual([
      {
        id: 'med-1',
        name: 'Ibuprofeno',
        dosage: '600mg',
        active: true,
        scheduledSlots: 14,
        takenSlots: 10,
        adherencePct: 71,
      },
      {
        id: 'med-2',
        name: 'Omeprazol',
        dosage: '20mg',
        active: true,
        scheduledSlots: 7,
        takenSlots: 4,
        adherencePct: 57,
      },
    ]);
  });

  it('respeta created_at dentro de la ventana con cruce UTC en Europe/Madrid', () => {
    // 2026-12-24T23:30:00Z es 2026-12-25 00:30 en Europe/Madrid (UTC+1 en invierno).
    // Días activos inclusive hasta 2026-12-27: 25, 26, 27 => 3 días.
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-utc',
          name: 'Vitamina D',
          dosage: '1000 UI',
          schedule_times: ['09:00', '21:00'],
          active: true,
          created_at: '2026-12-24T23:30:00Z',
        },
      ],
      logs: [
        { medication_id: 'med-utc', log_date: '2026-12-24', taken: true }, // anterior al alta local
        { medication_id: 'med-utc', log_date: '2026-12-25', taken: true },
        { medication_id: 'med-utc', log_date: '2026-12-26', taken: true },
        { medication_id: 'med-utc', log_date: '2026-12-27', taken: true },
      ],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.totalScheduled).toBe(6);
    expect(summary.totalTaken).toBe(3);
    expect(summary.overallPct).toBe(50);
    expect(summary.items[0]?.scheduledSlots).toBe(6);
    expect(summary.items[0]?.takenSlots).toBe(3);
  });

  it('excluye medicación pausada (active: false) sin logs tomados en la ventana', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-paused',
          name: 'Amoxicilina',
          dosage: '500mg',
          schedule_times: ['08:00', '16:00', '00:00'],
          active: false,
          created_at: '2026-12-01T10:00:00Z',
        },
      ],
      logs: [{ medication_id: 'med-paused', log_date: '2026-12-25', taken: false }],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.items).toEqual([]);
    expect(summary.totalScheduled).toBe(0);
    expect(summary.totalTaken).toBe(0);
    expect(summary.overallPct).toBeNull();
  });

  it('incluye medicación pausada con logs taken: true como histórico sin alterar overallPct', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-paused',
          name: 'Antibiótico',
          dosage: '500mg',
          schedule_times: ['08:00'],
          active: false,
          created_at: '2026-12-01T10:00:00Z',
        },
        {
          id: 'med-active',
          name: 'Enalapril',
          dosage: '10mg',
          schedule_times: ['09:00'],
          active: true,
          created_at: '2026-12-01T10:00:00Z',
        },
      ],
      logs: [
        { medication_id: 'med-paused', log_date: '2026-12-22', taken: true },
        { medication_id: 'med-paused', log_date: '2026-12-23', taken: true },
        { medication_id: 'med-active', log_date: '2026-12-21', taken: true },
      ],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.totalScheduled).toBe(7);
    expect(summary.totalTaken).toBe(1);
    expect(summary.overallPct).toBe(14);
    expect(summary.items[0]).toMatchObject({ id: 'med-active', active: true, adherencePct: 14 });
    expect(summary.items[1]).toEqual({
      id: 'med-paused',
      name: 'Antibiótico',
      dosage: '500mg',
      active: false,
      scheduledSlots: 0,
      takenSlots: 2,
      adherencePct: null,
    });
  });

  it('acota las tomas diarias a schedule_times.length si se editó el horario (<= 100%)', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-edited',
          name: 'Paracetamol',
          dosage: '1g',
          schedule_times: ['08:00'],
          active: true,
          created_at: '2026-12-27T06:00:00Z',
        },
      ],
      logs: [
        { medication_id: 'med-edited', log_date: '2026-12-27', taken: true },
        { medication_id: 'med-edited', log_date: '2026-12-27', taken: true },
        { medication_id: 'med-edited', log_date: '2026-12-27', taken: true },
      ],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.items[0]?.scheduledSlots).toBe(1);
    expect(summary.items[0]?.takenSlots).toBe(1);
    expect(summary.items[0]?.adherencePct).toBe(100);
    expect(summary.overallPct).toBe(100);
  });

  it('ignora logs fuera de rango, taken: false o de medication_id inexistente', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-1',
          name: 'Loratadina',
          dosage: '10mg',
          schedule_times: ['09:00'],
          active: true,
          created_at: '2026-12-01T00:00:00Z',
        },
      ],
      logs: [
        { medication_id: 'med-1', log_date: '2026-12-20', taken: true }, // fuera de rango
        { medication_id: 'med-1', log_date: '2026-12-28', taken: true }, // futuro
        { medication_id: 'med-1', log_date: '2026-12-25', taken: false }, // no tomada
        { medication_id: 'med-inexistente', log_date: '2026-12-26', taken: true },
      ],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.totalScheduled).toBe(7);
    expect(summary.totalTaken).toBe(0);
    expect(summary.overallPct).toBe(0);
  });

  it('devuelve overallPct: null y lista vacía cuando no hay medicamentos', () => {
    const summary = computeMedicationAdherenceSummary({
      medications: [],
      logs: [],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary).toEqual({
      startDateStr: '2026-12-21',
      endDateStr: '2026-12-27',
      windowDays: 7,
      totalScheduled: 0,
      totalTaken: 0,
      overallPct: null,
      items: [],
    });
  });

  it('respeta days_of_week L-X-V sin penalizar días no pautados e ignora tomas fuera de pauta', () => {
    // Ventana 2026-12-21 (Lunes) .. 2026-12-27 (Domingo): L=21, X=23, V=25 -> 3 días pautados.
    const summary = computeMedicationAdherenceSummary({
      medications: [
        {
          id: 'med-lxv',
          name: 'Vitamina D semanal',
          dosage: '1 cápsula',
          schedule_times: ['09:00'],
          days_of_week: [1, 3, 5],
          active: true,
          created_at: '2026-12-01T10:00:00Z',
        },
      ],
      logs: [
        { medication_id: 'med-lxv', log_date: '2026-12-21', taken: true }, // Lunes (pautado)
        { medication_id: 'med-lxv', log_date: '2026-12-22', taken: true }, // Martes (NO pautado -> ignorado)
        { medication_id: 'med-lxv', log_date: '2026-12-23', taken: true }, // Miércoles (pautado)
        { medication_id: 'med-lxv', log_date: '2026-12-25', taken: true }, // Viernes (pautado)
      ],
      todayDateStr: '2026-12-27',
      timeZone: 'Europe/Madrid',
      windowDays: 7,
    });

    expect(summary.totalScheduled).toBe(3);
    expect(summary.totalTaken).toBe(3);
    expect(summary.overallPct).toBe(100);
    expect(summary.items[0]).toMatchObject({
      scheduledSlots: 3,
      takenSlots: 3,
      adherencePct: 100,
    });
  });
});