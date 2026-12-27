import type {
  MedicationParsedItem,
  OvertimeParsedItem,
  ScheduleParsedItem,
} from '@/lib/ai/schemas';
import type { OrganizationWithRole } from '@/lib/services/organizationService';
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

export interface ParsedTargetBucket {
  kind: 'org' | 'own_work' | 'own_personal';
  orgId: string | null;
  category: 'work' | 'other';
}

export const WORK_COLOR_PALETTE = ['#1E3A8A', '#2563EB', '#0891B2', '#4F46E5'] as const;
export const PERSONAL_COLOR_PALETTE = ['#0D9488', '#D97706', '#059669', '#E11D48'] as const;

export const CONFIDENCE_LABELS: Record<'high' | 'medium' | 'low', { label: string; className: string }> = {
  high: { label: 'Alta', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  medium: { label: 'Media', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  low: { label: 'Baja', className: 'bg-rose-50 text-rose-700 border-rose-200' },
};

export const MAX_DIMENSION_PX = 1600;
export const COMPRESS_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
export const MAX_FILES_PER_BATCH = 6;

export function resolveInitialTargetBucket(
  defaultScope: 'all' | 'org' | 'personal' | 'work',
  managedOrganizations: OrganizationWithRole[],
): string {
  if (defaultScope === 'personal') return 'own_personal';
  if (managedOrganizations.length > 0) return `org:${managedOrganizations[0].id}`;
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
