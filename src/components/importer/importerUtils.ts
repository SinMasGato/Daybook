import type {
  DocumentCalendarDraft,
  MedicationParsedItem,
  OvertimeParsedItem,
  QuickCaptureNoteDraft,
  ScheduleParsedItem,
} from '@/lib/ai/schemas';
import type { OrganizationWithRole } from '@/lib/services/organizationService';
import { getLocalDateParts } from '@/lib/time';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

export interface EditableScheduleRow extends ScheduleParsedItem {
  id: string;
  calendarId: string;
  selected: boolean;
}

export interface EditableMedicationRow extends MedicationParsedItem {
  id: string;
  scheduleTimesText: string;
}

export interface EditableOvertimeRow extends OvertimeParsedItem {
  id: string;
  hours: number;
  mins: number;
  isDuplicate: boolean;
  selected: boolean;
}

export interface EditableDocumentCalendarRow extends DocumentCalendarDraft {
  id: string;
  selected: boolean;
}

export interface EditableDocumentNoteRow extends Omit<QuickCaptureNoteDraft, 'category'> {
  id: string;
  selected: boolean;
}

export interface ParsedTargetBucket {
  kind: 'org' | 'own_work' | 'own_personal';
  orgId: string | null;
  category: 'work' | 'other';
}

export const WORK_COLOR_PALETTE = ['#1E3A8A', '#2563EB', '#0891B2', '#4F46E5'] as const;
export const PERSONAL_COLOR_PALETTE = ['#0D9488', '#D97706', '#059669', '#E11D48'] as const;

export const CONFIDENCE_LABELS: Record<'high' | 'medium' | 'low', { label: string; className: string }> = {
  high: { label: 'Alta', className: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30' },
  medium: { label: 'Media', className: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:border-amber-500/30' },
  low: { label: 'Baja', className: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30' },
};

export const MAX_DIMENSION_PX = 1600;
export const COMPRESS_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
export const MAX_FILES_PER_BATCH = 6;

export function resolveInitialTargetBucket(
  defaultScope: 'all' | 'org' | 'personal' | 'work',
  managedOrganizations: OrganizationWithRole[],
  activeOrgId?: string | null,
): string {
  if (defaultScope === 'personal') return 'own_personal';
  if (managedOrganizations.length > 0) {
    const preferred = activeOrgId
      ? managedOrganizations.find((org) => org.id === activeOrgId)
      : undefined;
    return `org:${(preferred ?? managedOrganizations[0]).id}`;
  }
  return 'own_work';
}

export function parseTargetBucket(bucket: string): ParsedTargetBucket {
  if (bucket === 'own_personal') {
    return { kind: 'own_personal', orgId: null, category: 'other' };
  }
  if (bucket.startsWith('org:')) {
    const orgId = bucket.slice(4);
    if (orgId) {
      return { kind: 'org', orgId, category: 'work' };
    }
  }
  return { kind: 'own_work', orgId: null, category: 'work' };
}

export function getCompatibleCalendarsForBucket(
  calendars: CalendarRow[],
  bucket: string,
): CalendarRow[] {
  const parsed = parseTargetBucket(bucket);
  if (parsed.kind === 'org' && parsed.orgId) {
    return calendars.filter((c) => c.organization_id === parsed.orgId);
  }
  if (parsed.kind === 'own_work') {
    return calendars.filter((c) => !c.organization_id && c.category === 'work');
  }
  return calendars.filter((c) => !c.organization_id && c.category !== 'work');
}

export function buildIsoWithLocalOffset(dateStr: string, timeStr: string, timeZone: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));

  const tzPart = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  })
    .formatToParts(approxUtc)
    .find((p) => p.type === 'timeZoneName')?.value;

  const match = tzPart?.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
  if (!match) {
    return `${dateStr}T${timeStr}:00Z`;
  }

  const sign = match[1];
  const offH = match[2].padStart(2, '0');
  const offM = (match[3] ?? '00').padStart(2, '0');
  return `${dateStr}T${timeStr}:00${sign}${offH}:${offM}`;
}

/**
 * Redimensiona y comprime imágenes grandes en cliente (máx 1600px, JPEG 0.85).
 * Si el navegador no puede decodificar el archivo (ej. HEIC), devuelve el original.
 */
export async function prepareImageForUpload(file: File): Promise<File> {
  const isHeavyFormat = file.type === 'image/png' || file.type === 'image/webp';
  if (file.size <= COMPRESS_THRESHOLD_BYTES && !isHeavyFormat) {
    return file;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('No se pudo decodificar la imagen.'));
        image.src = objectUrl;
      });

      const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      ctx.drawImage(img, 0, 0, width, height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.85),
      );
      if (!blob) return file;

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'captura';
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}

export const compressImageFile = prepareImageForUpload;

export interface ExistingScheduleEventRow {
  id: string;
  calendar_id: string;
  employee_id?: string | null;
  organization_id?: string | null;
  title: string;
  start_time: string;
  end_time: string;
}

export type ScheduleDiffStatus = 'added' | 'changed' | 'unchanged';

export interface ScheduleDiffEntry {
  rowId: string;
  status: ScheduleDiffStatus;
  existingEventId: string | null;
  previousLabel: string | null;
}

export interface RemovedScheduleCandidate {
  id: string;
  calendarId: string;
  dateStr: string;
  startTime: string;
  endTime: string;
  title: string;
  label: string;
}

export interface ScheduleImportDiffResult {
  byRowId: Record<string, ScheduleDiffEntry>;
  counts: {
    added: number;
    changed: number;
    unchanged: number;
    removed: number;
  };
  removedCandidates: RemovedScheduleCandidate[];
}

export type ScheduleSaveStrategy = 'apply_diff' | 'skip_duplicates' | 'replace';

export function resolveRowTargetCalendarId(params: {
  row: Pick<EditableScheduleRow, 'calendarId' | 'personName'>;
  compatibleCalendars: CalendarRow[];
}): string | null {
  const { row, compatibleCalendars } = params;
  const lower = row.personName?.trim().toLowerCase();
  if (lower) {
    const matchByName = compatibleCalendars.find((c) => {
      const cLower = c.name.trim().toLowerCase();
      return (
        cLower === lower ||
        cLower === `trabajo · ${lower}` ||
        cLower === `trabajo - ${lower}`
      );
    });
    if (matchByName) return matchByName.id;
  }

  if (row.calendarId && compatibleCalendars.some((c) => c.id === row.calendarId)) {
    return row.calendarId;
  }

  return null;
}

export function computeScheduleImportDiff(params: {
  incomingRows: EditableScheduleRow[];
  existingEvents: ExistingScheduleEventRow[];
  calendars: CalendarRow[];
  targetBucket: string;
  timeZone: string;
}): ScheduleImportDiffResult {
  const { incomingRows, existingEvents, calendars, targetBucket, timeZone } = params;
  const parsedTarget = parseTargetBucket(targetBucket);
  const compatibleCalendars = getCompatibleCalendarsForBucket(calendars, targetBucket);
  const expectedOrgId = parsedTarget.kind === 'org' ? parsedTarget.orgId : null;

  const byRowId: Record<string, ScheduleDiffEntry> = {};
  const affectedDates = new Set<string>();
  const affectedCalendarIds = new Set<string>();

  type IndexedIncoming = {
    row: EditableScheduleRow;
    resolvedCalId: string | null;
  };

  const indexedIncoming: IndexedIncoming[] = incomingRows.map((row) => {
    affectedDates.add(row.date);
    const resolvedCalId = resolveRowTargetCalendarId({ row, compatibleCalendars });
    if (resolvedCalId) affectedCalendarIds.add(resolvedCalId);
    return { row, resolvedCalId };
  });

  type IndexedExisting = {
    row: ExistingScheduleEventRow;
    dateStr: string;
    startTime: string;
    endTime: string;
    normalizedTitle: string;
  };

  // Aislamiento estricto por bucket (organization_id o null en propios).
  const scopedExisting: IndexedExisting[] = [];
  for (const ev of existingEvents) {
    const evOrgId = ev.organization_id ?? null;
    if (evOrgId !== expectedOrgId) continue;
    if (!affectedCalendarIds.has(ev.calendar_id)) continue;
    const startParts = getLocalDateParts(new Date(ev.start_time), timeZone);
    if (!affectedDates.has(startParts.dateStr)) continue;
    const endParts = getLocalDateParts(new Date(ev.end_time), timeZone);
    scopedExisting.push({
      row: ev,
      dateStr: startParts.dateStr,
      startTime: startParts.timeStr,
      endTime: endParts.timeStr,
      normalizedTitle: ev.title.trim().toLowerCase(),
    });
  }

  const incomingGroups = new Map<string, IndexedIncoming[]>();
  for (const item of indexedIncoming) {
    if (!item.resolvedCalId) {
      byRowId[item.row.id] = {
        rowId: item.row.id,
        status: 'added',
        existingEventId: null,
        previousLabel: null,
      };
      continue;
    }
    const key = `${item.resolvedCalId}|${item.row.date}`;
    const list = incomingGroups.get(key) ?? [];
    list.push(item);
    incomingGroups.set(key, list);
  }

  const existingGroups = new Map<string, IndexedExisting[]>();
  for (const ev of scopedExisting) {
    const key = `${ev.row.calendar_id}|${ev.dateStr}`;
    const list = existingGroups.get(key) ?? [];
    list.push(ev);
    existingGroups.set(key, list);
  }

  const matchedExistingIds = new Set<string>();

  for (const [key, incList] of incomingGroups.entries()) {
    const exList = [...(existingGroups.get(key) ?? [])].sort((a, b) =>
      a.startTime.localeCompare(b.startTime) || a.row.id.localeCompare(b.row.id),
    );
    const remainingIncoming: IndexedIncoming[] = [];

    // Paso 1: coincidencias exactas (unchanged).
    const usedExInGroup = new Set<string>();
    for (const inc of incList) {
      const incTitle = inc.row.title.trim().toLowerCase();
      const exactMatch = exList.find(
        (ex) =>
          !usedExInGroup.has(ex.row.id) &&
          ex.startTime === inc.row.startTime &&
          ex.endTime === inc.row.endTime &&
          ex.normalizedTitle === incTitle,
      );
      if (exactMatch) {
        usedExInGroup.add(exactMatch.row.id);
        matchedExistingIds.add(exactMatch.row.id);
        byRowId[inc.row.id] = {
          rowId: inc.row.id,
          status: 'unchanged',
          existingEventId: exactMatch.row.id,
          previousLabel: null,
        };
      } else {
        remainingIncoming.push(inc);
      }
    }

    // Paso 2: emparejar restantes por orden horario (changed).
    const remainingExisting = exList.filter((ex) => !usedExInGroup.has(ex.row.id));
    const sortedRemainingIncoming = [...remainingIncoming].sort((a, b) =>
      a.row.startTime.localeCompare(b.row.startTime) || a.row.id.localeCompare(b.row.id),
    );

    const pairs = Math.min(sortedRemainingIncoming.length, remainingExisting.length);
    for (let i = 0; i < pairs; i += 1) {
      const inc = sortedRemainingIncoming[i];
      const ex = remainingExisting[i];
      matchedExistingIds.add(ex.row.id);
      byRowId[inc.row.id] = {
        rowId: inc.row.id,
        status: 'changed',
        existingEventId: ex.row.id,
        previousLabel: `${ex.startTime}–${ex.endTime} · ${ex.row.title}`,
      };
    }

    // Paso 3: filas sobrantes (added).
    for (let i = pairs; i < sortedRemainingIncoming.length; i += 1) {
      const inc = sortedRemainingIncoming[i];
      byRowId[inc.row.id] = {
        rowId: inc.row.id,
        status: 'added',
        existingEventId: null,
        previousLabel: null,
      };
    }
  }

  const removedCandidates: RemovedScheduleCandidate[] = scopedExisting
    .filter((ex) => !matchedExistingIds.has(ex.row.id))
    .sort(
      (a, b) =>
        a.dateStr.localeCompare(b.dateStr) ||
        a.startTime.localeCompare(b.startTime) ||
        a.row.id.localeCompare(b.row.id),
    )
    .map((ex) => ({
      id: ex.row.id,
      calendarId: ex.row.calendar_id,
      dateStr: ex.dateStr,
      startTime: ex.startTime,
      endTime: ex.endTime,
      title: ex.row.title,
      label: `${ex.dateStr} · ${ex.startTime}–${ex.endTime} · ${ex.row.title}`,
    }));

  let added = 0;
  let changed = 0;
  let unchanged = 0;
  for (const row of incomingRows) {
    const entry = byRowId[row.id];
    if (!entry) continue;
    if (entry.status === 'added') added += 1;
    else if (entry.status === 'changed') changed += 1;
    else unchanged += 1;
  }

  return {
    byRowId,
    counts: {
      added,
      changed,
      unchanged,
      removed: removedCandidates.length,
    },
    removedCandidates,
  };
}
