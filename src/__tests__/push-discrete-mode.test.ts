import { describe, expect, it } from 'vitest';
import {
  buildMedicationReminderPayload,
  buildOvertimeCheckReminderPayload,
  buildPersonalEventReminderPayload,
  buildPersonalNoteReminderPayload,
  buildShiftReminderPayload,
  shouldMaskPushContent,
} from '@/lib/cron/reminders';

describe('shouldMaskPushContent', () => {
  it('solo devuelve true cuando push_discrete_mode es estrictamente true', () => {
    expect(shouldMaskPushContent(undefined)).toBe(false);
    expect(shouldMaskPushContent(null)).toBe(false);
    expect(shouldMaskPushContent({ push_discrete_mode: null })).toBe(false);
    expect(shouldMaskPushContent({ push_discrete_mode: false })).toBe(false);
    expect(shouldMaskPushContent({ push_discrete_mode: true })).toBe(true);
  });
});

describe('builders de notificaciones Push en modo discreto y estándar', () => {
  it('enmascara nombre y dosis en recordatorios de medicación cuando discrete=true', () => {
    const detailed = buildMedicationReminderPayload({
      name: 'Ibuprofeno',
      dosage: '600mg',
      time: '08:30',
      discrete: false,
    });
    expect(detailed).toEqual({
      title: 'Medicina: Ibuprofeno',
      body: 'Toma programada a las 08:30 (600mg).',
      url: '/meds',
    });

    const masked = buildMedicationReminderPayload({
      name: 'Ibuprofeno',
      dosage: '600mg',
      time: '08:30',
      discrete: true,
    });
    expect(masked).toEqual({
      title: 'Recordatorio Daybook',
      body: 'Tienes una toma programada pendiente.',
      url: '/meds',
    });
    expect(masked.title).not.toContain('Ibuprofeno');
    expect(masked.body).not.toContain('600mg');
    expect(masked.body).not.toContain('08:30');
  });

  it('enmascara título y hora en recordatorios de turno (1h y 30m) cuando discrete=true', () => {
    const detailed1h = buildShiftReminderPayload({
      window: '1h',
      title: 'Turno Mañana Barra',
      startTimeStr: '09:00',
      discrete: false,
    });
    expect(detailed1h.title).toBe('Turno en 1 hora');
    expect(detailed1h.body).toContain('Turno Mañana Barra');
    expect(detailed1h.url).toBe('/');

    const detailed30m = buildShiftReminderPayload({
      window: '30m',
      title: 'Turno Mañana Barra',
      startTimeStr: '09:00',
      discrete: false,
    });
    expect(detailed30m.title).toBe('Hora de salir a trabajar');
    expect(detailed30m.body).toContain('Turno Mañana Barra');
    expect(detailed30m.url).toBe('/');

    const masked = buildShiftReminderPayload({
      window: '1h',
      title: 'Turno Mañana Barra',
      startTimeStr: '09:00',
      discrete: true,
    });
    expect(masked).toEqual({
      title: 'Daybook',
      body: 'Tienes un recordatorio de turno pendiente.',
      url: '/',
    });
    expect(masked.body).not.toContain('Turno Mañana Barra');
    expect(masked.body).not.toContain('09:00');
  });

  it('enmascara título y hora en eventos personales (24h y 30m) cuando discrete=true', () => {
    const detailed24h = buildPersonalEventReminderPayload({
      window: '24h',
      title: 'Consulta médica',
      startTimeStr: '11:00',
      discrete: false,
    });
    expect(detailed24h.title).toBe('Recordatorio para mañana');
    expect(detailed24h.body).toContain('Consulta médica');
    expect(detailed24h.url).toBe('/calendar?scope=personal');

    const detailed30m = buildPersonalEventReminderPayload({
      window: '30m',
      title: 'Consulta médica',
      startTimeStr: '11:00',
      discrete: false,
    });
    expect(detailed30m.title).toBe('Recordatorio personal');
    expect(detailed30m.body).toContain('Consulta médica');
    expect(detailed30m.url).toBe('/calendar?scope=personal');

    const masked = buildPersonalEventReminderPayload({
      window: '30m',
      title: 'Consulta médica',
      startTimeStr: '11:00',
      discrete: true,
    });
    expect(masked).toEqual({
      title: 'Recordatorio Daybook',
      body: 'Tienes un evento pendiente.',
      url: '/calendar?scope=personal',
    });
    expect(masked.body).not.toContain('Consulta médica');
    expect(masked.body).not.toContain('11:00');
  });

  it('enmascara título del turno en recordatorios de horas extras cuando discrete=true', () => {
    const detailed = buildOvertimeCheckReminderPayload({
      title: 'Turno Tarde Cocina',
      discrete: false,
    });
    expect(detailed.title).toBe('¿Hiciste horas extras hoy?');
    expect(detailed.body).toContain('Turno Tarde Cocina');
    expect(detailed.url).toBe('/overtime?new=true');

    const masked = buildOvertimeCheckReminderPayload({
      title: 'Turno Tarde Cocina',
      discrete: true,
    });
    expect(masked).toEqual({
      title: 'Daybook',
      body: 'Tienes un registro horario pendiente.',
      url: '/overtime?new=true',
    });
    expect(masked.body).not.toContain('Turno Tarde Cocina');
  });

  it('enmascara conteos en el resumen de apuntes personales cuando discrete=true', () => {
    expect(buildPersonalNoteReminderPayload({ appointments: 0, reminders: 0, discrete: true })).toBeNull();

    const detailed = buildPersonalNoteReminderPayload({
      appointments: 2,
      reminders: 1,
      discrete: false,
    });
    expect(detailed).toEqual({
      title: 'Agenda de hoy',
      body: 'Tienes 2 citas y 1 recordatorio apuntados para hoy.',
      url: '/meds#personal-notes',
    });

    const masked = buildPersonalNoteReminderPayload({
      appointments: 2,
      reminders: 1,
      discrete: true,
    });
    expect(masked).toEqual({
      title: 'Daybook',
      body: 'Tienes apuntes pendientes para hoy.',
      url: '/meds#personal-notes',
    });
    expect(masked?.body).not.toContain('2');
    expect(masked?.body).not.toContain('1');
    expect(masked?.body).not.toContain('cita');
  });
});
