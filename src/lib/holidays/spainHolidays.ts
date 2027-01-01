import { z } from 'zod';
import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';

export const SPAIN_HOLIDAY_REGION_STORAGE_KEY = 'daybook:holiday-region';

export const spainRegionCodeSchema = z.enum([
  'ES-NAT',
  'ES-AN',
  'ES-AR',
  'ES-AS',
  'ES-IB',
  'ES-CN',
  'ES-CB',
  'ES-CL',
  'ES-CM',
  'ES-CT',
  'ES-VC',
  'ES-EX',
  'ES-GA',
  'ES-MD',
  'ES-MC',
  'ES-NC',
  'ES-PV',
  'ES-RI',
  'ES-CE',
  'ES-ML',
]);

export type SpainRegionCode = z.infer<typeof spainRegionCodeSchema>;

export interface SpainRegionOption {
  code: SpainRegionCode;
  name: string;
}

export const SPAIN_REGIONS: readonly SpainRegionOption[] = [
  { code: 'ES-NAT', name: 'Solo festivos nacionales' },
  { code: 'ES-AN', name: 'Andalucía' },
  { code: 'ES-AR', name: 'Aragón' },
  { code: 'ES-AS', name: 'Principado de Asturias' },
  { code: 'ES-IB', name: 'Illes Balears' },
  { code: 'ES-CN', name: 'Canarias' },
  { code: 'ES-CB', name: 'Cantabria' },
  { code: 'ES-CL', name: 'Castilla y León' },
  { code: 'ES-CM', name: 'Castilla-La Mancha' },
  { code: 'ES-CT', name: 'Cataluña' },
  { code: 'ES-VC', name: 'Comunitat Valenciana' },
  { code: 'ES-EX', name: 'Extremadura' },
  { code: 'ES-GA', name: 'Galicia' },
  { code: 'ES-MD', name: 'Comunidad de Madrid' },
  { code: 'ES-MC', name: 'Región de Murcia' },
  { code: 'ES-NC', name: 'Comunidad Foral de Navarra' },
  { code: 'ES-PV', name: 'País Vasco' },
  { code: 'ES-RI', name: 'La Rioja' },
  { code: 'ES-CE', name: 'Ceuta' },
  { code: 'ES-ML', name: 'Melilla' },
] as const;

export type SpainHolidayScope = 'national' | 'regional';

export interface SpainHoliday {
  dateStr: string;
  name: string;
  scope: SpainHolidayScope;
}

export interface WorkedHolidayMatch {
  dateStr: string;
  holidayName: string;
  scope: SpainHolidayScope;
  eventId: string;
  eventTitle: string;
}

/**
 * Lee la región de festivos guardada en localStorage con validación Zod y fallback a `'ES-NAT'`.
 */
export function readStoredHolidayRegion(): SpainRegionCode {
  if (typeof window === 'undefined') return 'ES-NAT';
  try {
    const raw = window.localStorage.getItem(SPAIN_HOLIDAY_REGION_STORAGE_KEY);
    const parsed = spainRegionCodeSchema.safeParse(raw);
    return parsed.success ? parsed.data : 'ES-NAT';
  } catch {
    return 'ES-NAT';
  }
}

/**
 * Guarda la región de festivos seleccionada en localStorage tras validarla.
 */
export function writeStoredHolidayRegion(region: SpainRegionCode): void {
  if (typeof window === 'undefined') return;
  try {
    const parsed = spainRegionCodeSchema.safeParse(region);
    if (!parsed.success) return;
    window.localStorage.setItem(SPAIN_HOLIDAY_REGION_STORAGE_KEY, parsed.data);
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

/**
 * Calcula el Domingo de Pascua gregoriano mediante el algoritmo de Meeus/Jones/Butcher en UTC puro.
 * Verificado: 2025 -> 2025-04-20, 2026 -> 2026-04-05, 2027 -> 2027-03-28.
 */
export function computeGregorianEasterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

const REGIONS_WITH_EASTER_MONDAY = new Set<SpainRegionCode>([
  'ES-IB',
  'ES-CT',
  'ES-VC',
  'ES-NC',
  'ES-PV',
  'ES-RI',
]);

const REGIONS_WITHOUT_MAUNDY_THURSDAY = new Set<SpainRegionCode>([
  'ES-NAT',
  'ES-CT',
  'ES-VC',
]);

const REGIONAL_FIXED_HOLIDAYS: Partial<
  Record<SpainRegionCode, ReadonlyArray<{ monthDay: string; name: string }>>
> = {
  'ES-AN': [{ monthDay: '02-28', name: 'Día de Andalucía' }],
  'ES-AR': [{ monthDay: '04-23', name: 'San Jorge / Día de Aragón' }],
  'ES-AS': [{ monthDay: '09-08', name: 'Día de Asturias' }],
  'ES-IB': [{ monthDay: '03-01', name: 'Día de les Illes Balears' }],
  'ES-CN': [{ monthDay: '05-30', name: 'Día de Canarias' }],
  'ES-CB': [
    { monthDay: '07-28', name: 'Día de las Instituciones de Cantabria' },
    { monthDay: '09-15', name: 'La Bien Aparecida' },
  ],
  'ES-CL': [{ monthDay: '04-23', name: 'Día de Castilla y León' }],
  'ES-CM': [{ monthDay: '05-31', name: 'Día de Castilla-La Mancha' }],
  'ES-CT': [
    { monthDay: '06-24', name: 'Sant Joan' },
    { monthDay: '09-11', name: 'Diada Nacional de Catalunya' },
    { monthDay: '12-26', name: 'Sant Esteve' },
  ],
  'ES-VC': [{ monthDay: '10-09', name: 'Día de la Comunitat Valenciana' }],
  'ES-EX': [{ monthDay: '09-08', name: 'Día de Extremadura' }],
  'ES-GA': [
    { monthDay: '05-17', name: 'Día das Letras Galegas' },
    { monthDay: '07-25', name: 'Día Nacional de Galicia' },
  ],
  'ES-MD': [{ monthDay: '05-02', name: 'Día de la Comunidad de Madrid' }],
  'ES-MC': [{ monthDay: '06-09', name: 'Día de la Región de Murcia' }],
  'ES-NC': [{ monthDay: '12-03', name: 'Día de Navarra' }],
  'ES-RI': [{ monthDay: '06-09', name: 'Día de La Rioja' }],
};

/**
 * Devuelve los festivos nacionales y autonómicos base de España para un año y región.
 *
 * Nota oficial: los 2 festivos locales/municipales y los traslados al lunes por coincidencia
 * en domingo (por ejemplo, 15 de agosto de 2027) deben contrastarse con el BOE y el boletín
 * autonómico oficial de cada año. En `ES-CE` y `ES-ML` conviene revisar también el calendario
 * oficial autonómico anual.
 */
export function getSpainHolidaysForYear(
  year: number,
  region: SpainRegionCode = 'ES-NAT',
): SpainHoliday[] {
  const byDate = new Map<string, SpainHoliday>();

  const add = (dateStr: string, name: string, scope: SpainHolidayScope) => {
    if (!byDate.has(dateStr)) {
      byDate.set(dateStr, { dateStr, name, scope });
    }
  };

  // 9 festivos nacionales fijos
  add(`${year}-01-01`, 'Año Nuevo', 'national');
  add(`${year}-01-06`, 'Epifanía del Señor (Reyes)', 'national');
  add(`${year}-05-01`, 'Fiesta del Trabajo', 'national');
  add(`${year}-08-15`, 'Asunción de la Virgen', 'national');
  add(`${year}-10-12`, 'Fiesta Nacional de España', 'national');
  add(`${year}-11-01`, 'Todos los Santos', 'national');
  add(`${year}-12-06`, 'Día de la Constitución Española', 'national');
  add(`${year}-12-08`, 'Inmaculada Concepción', 'national');
  add(`${year}-12-25`, 'Natividad del Señor (Navidad)', 'national');

  // Semana Santa
  const easterSunday = computeGregorianEasterSunday(year);
  add(addDaysToIsoDate(easterSunday, -2), 'Viernes Santo', 'national');

  if (!REGIONS_WITHOUT_MAUNDY_THURSDAY.has(region)) {
    add(addDaysToIsoDate(easterSunday, -3), 'Jueves Santo', 'regional');
  }

  if (REGIONS_WITH_EASTER_MONDAY.has(region)) {
    add(addDaysToIsoDate(easterSunday, 1), 'Lunes de Pascua', 'regional');
  }

  // Días autonómicos fijos inequívocos
  const regionalFixed = REGIONAL_FIXED_HOLIDAYS[region];
  if (regionalFixed) {
    for (const item of regionalFixed) {
      add(`${year}-${item.monthDay}`, item.name, 'regional');
    }
  }

  return Array.from(byDate.values()).sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}

/**
 * Cruza turnos laborales con los festivos precargados usando la fecha local de inicio
 * (`getLocalDateParts(new Date(ev.start_time), timeZone).dateStr`) y omite los ya registrados.
 */
export function findWorkedShiftsOnHolidays(params: {
  events: ReadonlyArray<{ id: string; title: string; start_time: string }>;
  holidays: readonly SpainHoliday[];
  timeZone: string;
  alreadyRecordedHolidayDates: ReadonlySet<string>;
}): WorkedHolidayMatch[] {
  const holidayByDate = new Map<string, SpainHoliday>();
  for (const h of params.holidays) {
    holidayByDate.set(h.dateStr, h);
  }

  const matches: WorkedHolidayMatch[] = [];
  const seenDates = new Set<string>();

  for (const ev of params.events) {
    const localDate = getLocalDateParts(new Date(ev.start_time), params.timeZone).dateStr;
    if (params.alreadyRecordedHolidayDates.has(localDate)) continue;
    if (seenDates.has(localDate)) continue;

    const holiday = holidayByDate.get(localDate);
    if (!holiday) continue;

    seenDates.add(localDate);
    matches.push({
      dateStr: localDate,
      holidayName: holiday.name,
      scope: holiday.scope,
      eventId: ev.id,
      eventTitle: ev.title,
    });
  }

  return matches.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
}
