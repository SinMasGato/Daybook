import { describe, expect, it } from 'vitest';
import {
  ANTI_FOUC_THEME_SCRIPT,
  THEME_PREFERENCE_SCHEMA,
  THEME_STORAGE_KEY,
  isNightThemeHour,
  readStoredThemePreference,
  resolveEffectiveTheme,
} from '@/lib/theme';

describe('theme utilities', () => {
  it('valida preferencias permitidas en THEME_PREFERENCE_SCHEMA', () => {
    expect(THEME_PREFERENCE_SCHEMA.parse('system')).toBe('system');
    expect(THEME_PREFERENCE_SCHEMA.parse('light')).toBe('light');
    expect(THEME_PREFERENCE_SCHEMA.parse('dark')).toBe('dark');
    expect(THEME_PREFERENCE_SCHEMA.parse('night')).toBe('night');
    expect(THEME_PREFERENCE_SCHEMA.safeParse('sepia').success).toBe(false);
    expect(THEME_PREFERENCE_SCHEMA.safeParse(null).success).toBe(false);
  });

  it('resuelve el tema efectivo según preferencia y prefers-color-scheme', () => {
    expect(resolveEffectiveTheme('dark', false)).toBe('dark');
    expect(resolveEffectiveTheme('dark', true)).toBe('dark');
    expect(resolveEffectiveTheme('light', true)).toBe('light');
    expect(resolveEffectiveTheme('light', false)).toBe('light');
    expect(resolveEffectiveTheme('system', true)).toBe('dark');
    expect(resolveEffectiveTheme('system', false)).toBe('light');
    expect(resolveEffectiveTheme('night', false, 21)).toBe('light');
    expect(resolveEffectiveTheme('night', false, 22)).toBe('dark');
    expect(resolveEffectiveTheme('night', false, 6)).toBe('dark');
    expect(resolveEffectiveTheme('night', true, 7)).toBe('light');
    expect(isNightThemeHour(21)).toBe(false);
    expect(isNightThemeHour(22)).toBe(true);
    expect(isNightThemeHour(6)).toBe(true);
    expect(isNightThemeHour(7)).toBe(false);
  });

  it('lee la preferencia guardada en storage y hace fallback seguro a system ante valores inválidos', () => {
    const validDark = {
      getItem: (key: string) => (key === THEME_STORAGE_KEY ? 'dark' : null),
    };
    const invalid = {
      getItem: () => 'invalid-theme',
    };
    const throwing = {
      getItem: () => {
        throw new Error('storage blocked');
      },
    };

    expect(readStoredThemePreference(validDark)).toBe('dark');
    expect(readStoredThemePreference(invalid)).toBe('system');
    expect(readStoredThemePreference(throwing)).toBe('system');
    expect(readStoredThemePreference(null)).toBe('system');
  });

  it('mantiene ANTI_FOUC_THEME_SCRIPT como IIFE estático sin interpolaciones ni APIs peligrosas', () => {
    expect(ANTI_FOUC_THEME_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(ANTI_FOUC_THEME_SCRIPT).not.toContain('${');
    expect(ANTI_FOUC_THEME_SCRIPT).not.toMatch(/\beval\b|\bfetch\b|document\.cookie/);
  });
});
