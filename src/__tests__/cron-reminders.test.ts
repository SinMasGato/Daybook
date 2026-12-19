import { describe, expect, it } from 'vitest';
import {
  getMinutesOfDay,
  isAuthorizedCronHeader,
  isTimeInWindow,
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
