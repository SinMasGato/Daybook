import { describe, expect, it } from 'vitest';
import { summarizeMedSlots, type TodayMedSlotSummary } from '@/lib/services/dashboardService';
import {
  mapMedLogErrorMessage,
  validateQuickMedLogInput,
} from '@/lib/validation/medications';

const VALID_USER_ID = '11111111-1111-4111-8111-111111111111';
const VALID_MED_ID = '22222222-2222-4222-8222-222222222222';

describe('validateQuickMedLogInput', () => {
  it('acepta datos válidos con UUID, fecha real y hora HH:MM', () => {
    const res = validateQuickMedLogInput({
      userId: VALID_USER_ID,
      medicationId: VALID_MED_ID,
      logDate: '2026-12-27',
      scheduledTime: '08:30',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data).toEqual({
        userId: VALID_USER_ID,
        medicationId: VALID_MED_ID,
        logDate: '2026-12-27',
        scheduledTime: '08:30',
      });
    }
  });

  it('rechaza UUID inválidos', () => {
    const res = validateQuickMedLogInput({
      userId: 'no-es-uuid',
      medicationId: VALID_MED_ID,
      logDate: '2026-12-27',
      scheduledTime: '08:30',
    });
    expect(res.ok).toBe(false);
  });

  it('rechaza fechas de calendario inexistentes', () => {
    const res = validateQuickMedLogInput({
      userId: VALID_USER_ID,
      medicationId: VALID_MED_ID,
      logDate: '2026-02-30',
      scheduledTime: '08:30',
    });
    expect(res.ok).toBe(false);
  });

  it('rechaza horas fuera de rango HH:MM', () => {
    const res = validateQuickMedLogInput({
      userId: VALID_USER_ID,
      medicationId: VALID_MED_ID,
      logDate: '2026-12-27',
      scheduledTime: '24:00',
    });
    expect(res.ok).toBe(false);
  });
});

describe('mapMedLogErrorMessage', () => {
  it('devuelve mensaje de sesión/2FA para código 42501', () => {
    expect(mapMedLogErrorMessage({ code: '42501', message: 'permission denied' })).toBe(
      'Verifica tu sesión o código 2FA para actualizar tu medicación.',
    );
  });

  it('devuelve mensaje de sesión/2FA para errores RLS o AAL2', () => {
    expect(
      mapMedLogErrorMessage({ message: 'new row violates row-level security policy' }),
    ).toBe('Verifica tu sesión o código 2FA para actualizar tu medicación.');
    expect(mapMedLogErrorMessage({ message: 'requires AAL2 session' })).toBe(
      'Verifica tu sesión o código 2FA para actualizar tu medicación.',
    );
    expect(mapMedLogErrorMessage({ message: 'check_mfa_aal failed' })).toBe(
      'Verifica tu sesión o código 2FA para actualizar tu medicación.',
    );
  });

  it('devuelve mensaje genérico en otros errores', () => {
    expect(mapMedLogErrorMessage({ code: '500', message: 'network error' })).toBe(
      'No se pudo actualizar la toma. Inténtalo de nuevo.',
    );
  });
});

describe('summarizeMedSlots', () => {
  it('ordena tomas por hora y nombre y elige la próxima pendiente >= nowTimeStr', () => {
    const slots: TodayMedSlotSummary[] = [
      { medicationId: 'm2', name: 'Vitamina D', dosage: '1000 UI', scheduledTime: '20:00', taken: false },
      { medicationId: 'm1', name: 'Ibuprofeno', dosage: '600 mg', scheduledTime: '08:00', taken: true },
      { medicationId: 'm3', name: 'Omeprazol', dosage: '20 mg', scheduledTime: '14:00', taken: false },
      { medicationId: 'm4', name: 'Alergia', dosage: null, scheduledTime: '14:00', taken: false },
    ];

    const summary = summarizeMedSlots(slots, '12:00');
    expect(summary.totalSlots).toBe(4);
    expect(summary.takenCount).toBe(1);
    expect(summary.pendingCount).toBe(3);
    expect(summary.slots.map((s) => `${s.scheduledTime}-${s.name}`)).toEqual([
      '08:00-Ibuprofeno',
      '14:00-Alergia',
      '14:00-Omeprazol',
      '20:00-Vitamina D',
    ]);
    expect(summary.nextPendingSlot?.name).toBe('Alergia');
  });

  it('si todas las pendientes ya pasaron, devuelve la primera pendiente', () => {
    const slots: TodayMedSlotSummary[] = [
      { medicationId: 'm1', name: 'Ibuprofeno', dosage: null, scheduledTime: '08:00', taken: false },
      { medicationId: 'm2', name: 'Vitamina D', dosage: null, scheduledTime: '10:00', taken: false },
    ];
    const summary = summarizeMedSlots(slots, '22:00');
    expect(summary.nextPendingSlot?.name).toBe('Ibuprofeno');
  });
});
