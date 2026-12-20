import { formatTimeInZone } from '@/lib/time';

export interface DashboardEventItem {
  id: string;
  calendar_id: string;
  title: string;
  start_time: string;
  end_time: string;
  notes?: string | null;
}

export interface DashboardCalendarMeta {
  name: string;
  color: string;
  category: string;
}

export interface DepartmentOnDutyCount {
  department: string;
  count: number;
}

export interface OnDutySummary {
  onDutyCount: number;
  activeEventIds: string[];
  byDepartment: DepartmentOnDutyCount[];
  nextChangeTime: string | null;
  nextChangeType: 'checkout' | 'checkin' | null;
}

/**
 * Extrae el nombre visible del empleado evitando duplicidades como "Turno Soto" + "Soto".
 */
export function extractEmployeeDisplayName(title: string, calendarName?: string | null): string {
  const cleanTitle = title.trim();
  const cleanCal = (calendarName ?? '').trim();

  const strippedPrefix = cleanTitle.replace(/^(turno|servicio|jornada)\s+/i, '').trim();
  if (cleanCal && strippedPrefix.toLowerCase() === cleanCal.toLowerCase()) {
    return cleanCal;
  }

  if (cleanCal && cleanTitle.toLowerCase() === cleanCal.toLowerCase()) {
    return cleanCal;
  }

  return strippedPrefix || cleanCal || cleanTitle || 'Personal';
}

/**
 * Genera hasta 2 iniciales en mayúsculas para el avatar del empleado.
 */
export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EQ';
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
}

/**
 * Devuelve una etiqueta corporativa limpia de departamento/área sin términos informales.
 */
export function getDepartmentLabel(category: string, title?: string): string {
  const lowerTitle = (title ?? '').toLowerCase();
  if (lowerTitle.includes('cocina')) return 'Cocina';
  if (lowerTitle.includes('sala') || lowerTitle.includes('camarer')) return 'Sala';
  if (lowerTitle.includes('barra')) return 'Barra';
  if (lowerTitle.includes('recepc')) return 'Recepción';
  if (lowerTitle.includes('piso') || lowerTitle.includes('limpieza')) return 'Pisos';

  if (category === 'work') return 'Operaciones';
  if (category === 'boxing') return 'Actividad';
  return 'Equipo';
}

/**
 * Calcula en tiempo real quién está en servicio ahora mismo y la hora del próximo relevo/salida.
 */
export function computeOnDutyNow(
  events: DashboardEventItem[],
  calendarMap: Map<string, DashboardCalendarMeta>,
  nowMs: number,
  timeZone: string,
): OnDutySummary {
  const activeEvents: DashboardEventItem[] = [];
  const upcomingEvents: DashboardEventItem[] = [];
  const deptCounts = new Map<string, number>();

  for (const ev of events) {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      continue;
    }

    if (startMs <= nowMs && nowMs < endMs) {
      activeEvents.push(ev);
      const cal = calendarMap.get(ev.calendar_id);
      const dept = getDepartmentLabel(cal?.category ?? 'work', ev.title);
      deptCounts.set(dept, (deptCounts.get(dept) ?? 0) + 1);
    } else if (nowMs < startMs) {
      upcomingEvents.push(ev);
    }
  }

  let nextChangeTime: string | null = null;
  let nextChangeType: 'checkout' | 'checkin' | null = null;

  if (activeEvents.length > 0) {
    const earliestEnd = [...activeEvents].sort(
      (a, b) => new Date(a.end_time).getTime() - new Date(b.end_time).getTime(),
    )[0];
    nextChangeTime = formatTimeInZone(earliestEnd.end_time, timeZone);
    nextChangeType = 'checkout';
  } else if (upcomingEvents.length > 0) {
    const earliestStart = [...upcomingEvents].sort(
      (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime(),
    )[0];
    nextChangeTime = formatTimeInZone(earliestStart.start_time, timeZone);
    nextChangeType = 'checkin';
  }

  const byDepartment = Array.from(deptCounts.entries())
    .map(([department, count]) => ({ department, count }))
    .sort((a, b) => b.count - a.count);

  return {
    onDutyCount: activeEvents.length,
    activeEventIds: activeEvents.map((ev) => ev.id),
    byDepartment,
    nextChangeTime,
    nextChangeType,
  };
}
