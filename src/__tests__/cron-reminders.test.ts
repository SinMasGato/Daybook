import { describe, expect, it } from 'vitest';
import {
  getMinutesOfDay,
  isAuthorizedCronHeader,
  isTimeInWindow,
  isUpcomingInWindow,
} from '../lib/cron/reminders';

describe('isAuthorizedCronHeader', () => {
  it('acepta únicamente el token Bearer exacto', () => {
    expect(isAuthorizedCronHeader('Bearer secreto-123', 'secreto-123')).toBe(true);
    expect(isAuthorizedCronHeader('Bearer otro-token', 'secreto-123')).toBe(false);
    expect(isAuthorizedCronHeader('Basic secreto-123', 'secreto-123')).toBe(false);
    expect(isAuthorizedCronHeader(null, 'secreto-123')).toBe(false);
    expect(isAuthorizedCronHeader('Bearer ', '')).toBe(false);
  });
});

describe('getMinutesOfDay', () => {
  it('convierte HH:MM a minutos desde medianoche', () => {
    expect(getMinutesOfDay('00:00')).toBe(0);
    expect(getMinutesOfDay('08:30')).toBe(510);
    expect(getMinutesOfDay('23:59')).toBe(1439);
  });
});

describe('isTimeInWindow', () => {
  it('comprueba límites 0..10 minutos en el mismo día', () => {
    expect(isTimeInWindow('09:00', '09:00', 10)).toBe(true);
    expect(isTimeInWindow('09:00', '09:10', 10)).toBe(true);
    expect(isTimeInWindow('09:00', '09:11', 10)).toBe(false);
    expect(isTimeInWindow('09:05', '09:00', 10)).toBe(false);
  });

  it('soporta el cruce de medianoche correctamente', () => {
    expect(isTimeInWindow('23:55', '00:03', 10)).toBe(true);
    expect(isTimeInWindow('23:55', '00:05', 10)).toBe(true);
    expect(isTimeInWindow('23:55', '00:06', 10)).toBe(false);
  });
});

describe('isUpcomingInWindow', () => {
  it('acepta eventos dentro de [15, 45] minutos y rechaza fuera de rango o inválidos', () => {
    const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
    const plus14 = new Date(nowMs + 14 * 60_000).toISOString();
    const plus15 = new Date(nowMs + 15 * 60_000).toISOString();
    const plus30 = new Date(nowMs + 30 * 60_000).toISOString();
    const plus45 = new Date(nowMs + 45 * 60_000).toISOString();
    const plus46 = new Date(nowMs + 46 * 60_000).toISOString();
    const minus5 = new Date(nowMs - 5 * 60_000).toISOString();

    expect(isUpcomingInWindow(plus14, nowMs)).toBe(false);
    expect(isUpcomingInWindow(plus15, nowMs)).toBe(true);
    expect(isUpcomingInWindow(plus30, nowMs)).toBe(true);
    expect(isUpcomingInWindow(plus45, nowMs)).toBe(true);
    expect(isUpcomingInWindow(plus46, nowMs)).toBe(false);
    expect(isUpcomingInWindow(minus5, nowMs)).toBe(false);
    expect(isUpcomingInWindow('fecha-invalida', nowMs)).toBe(false);
  });
});
