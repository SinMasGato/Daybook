import { z } from 'zod';

/**
 * Preferencia de tema seleccionable por el usuario.
 */
export type ThemePreference = 'system' | 'light' | 'dark' | 'night';

export const THEME_STORAGE_KEY = 'daybook:theme';
export const THEME_CHANGE_EVENT = 'daybook:theme-change';
export const THEME_PREFERENCE_SCHEMA = z.enum(['system', 'light', 'dark', 'night']);

/**
 * Devuelve true si la hora local (0-23) pertenece a la franja nocturna (22:00-07:00).
 */
export function isNightThemeHour(hour: number): boolean {
  return hour >= 22 || hour < 7;
}

/**
 * Resuelve el tema visual efectivo ('light' o 'dark') a partir de la preferencia
 * guardada y de si el sistema operativo prefiere modo oscuro.
 */
export function resolveEffectiveTheme(
  pref: ThemePreference,
  systemPrefersDark: boolean,
  currentHour?: number
): 'light' | 'dark' {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  if (pref === 'night') {
    const hour = currentHour !== undefined ? currentHour : new Date().getHours();
    return isNightThemeHour(hour) ? 'dark' : 'light';
  }
  return systemPrefersDark ? 'dark' : 'light';
}

/**
 * Lee de forma segura la preferencia de tema desde un Storage (por defecto localStorage).
 * Si no existe o contiene un valor inválido, devuelve 'system'.
 */
export function readStoredThemePreference(
  storage?: Pick<Storage, 'getItem'> | null
): ThemePreference {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!target) return 'system';
    const raw = target.getItem(THEME_STORAGE_KEY);
    const parsed = THEME_PREFERENCE_SCHEMA.safeParse(raw);
    return parsed.success ? parsed.data : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Aplica inmediatamente el tema efectivo al elemento raíz <html>.
 */
export function applyThemeToDocument(pref: ThemePreference): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const systemPrefersDark =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
  const effective = resolveEffectiveTheme(pref, systemPrefersDark);
  const isDark = effective === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = effective;
}

/**
 * Persiste la preferencia de tema en localStorage, la aplica al documento
 * y notifica al resto de componentes mediante THEME_CHANGE_EVENT.
 */
export function writeStoredThemePreference(pref: ThemePreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Ignoramos errores de cuota o modo privado restringido.
  }
  applyThemeToDocument(pref);
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

/**
 * Script IIFE 100 % estático para evitar FOUC (Flash of Unstyled Content) antes de hidratar React.
 * Cumple la CSP actual de src/lib/security/csp.ts porque script-src incluye 'unsafe-inline'
 * y no contiene interpolaciones dinámicas de usuario ni variables de entorno.
 */
export const ANTI_FOUC_THEME_SCRIPT =
  "(function(){try{var k='daybook:theme';var p=localStorage.getItem(k);var d=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;var h=new Date().getHours();var isDark=p==='dark'||(p==='night'&&(h>=22||h<7))||(p!=='light'&&p!=='night'&&d);document.documentElement.classList.toggle('dark',isDark);document.documentElement.style.colorScheme=isDark?'dark':'light';}catch(e){}})();";
