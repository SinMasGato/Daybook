'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, Loader2, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { addDaysToIsoDate, formatMinutesToHoursMinutes, getLocalDateParts } from '@/lib/time';
import type {
  MedicationParsedItem,
  OvertimeParsedItem,
  ParseMode,
  ScheduleParsedItem,
} from '@/lib/ai/schemas';
import type { Database } from '@/types/database';
import type { OrganizationWithRole } from '@/lib/services/organizationService';
import { matchRosterEmployee } from '@/lib/services/scheduleService';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

interface ScreenshotImporterProps {
  open: boolean;
  onClose: () => void;
  calendars: CalendarRow[];
  timezone: string;
  initialMode?: ParseMode;
  defaultScope?: 'all' | 'org' | 'personal';
  managedOrganizations?: OrganizationWithRole[];
  rosterName?: string | null;
}

interface EditableScheduleRow extends ScheduleParsedItem {
  id: string;
  calendarId: string;
  selected: boolean;
}

const WORK_COLOR_PALETTE = ['#1E3A8A', '#2563EB', '#0891B2', '#4F46E5'] as const;
const PERSONAL_COLOR_PALETTE = ['#059669', '#D97706', '#DB2777', '#7C3AED'] as const;

function resolveInitialTargetBucket(
  defaultScope: 'all' | 'org' | 'personal' | undefined,
  managedOrganizations: OrganizationWithRole[],
): string {
  if (defaultScope === 'personal') return 'own_personal';
  if (managedOrganizations.length > 0) return `org:${managedOrganizations[0].id}`;
  return 'own_work';
}

function parseTargetBucket(bucket: string): {
  kind: 'org' | 'own_work' | 'own_personal';
  orgId: string | null;
  category: 'work' | 'other';
} {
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

function getCompatibleCalendarsForBucket(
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

interface EditableMedicationRow extends MedicationParsedItem {
  id: string;
  scheduleTimesText: string;
}

interface EditableOvertimeRow extends OvertimeParsedItem {
  id: string;
  hours: number;
  mins: number;
  isDuplicate: boolean;
  selected: boolean;
}

const CONFIDENCE_LABELS: Record<'high' | 'medium' | 'low', { label: string; className: string }> = {
  high: { label: 'Alta', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  medium: { label: 'Media', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  low: { label: 'Baja', className: 'bg-rose-50 text-rose-700 border-rose-200' },
};

const MAX_DIMENSION_PX = 1600;
const COMPRESS_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
const MAX_FILES_PER_BATCH = 6;

function buildIsoWithLocalOffset(dateStr: string, timeStr: string, timeZone: string): string {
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
async function prepareImageForUpload(file: File): Promise<File> {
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

export function ScreenshotImporter({
  open,
  onClose,
  calendars,
  timezone,
  initialMode = 'schedule',
  defaultScope = 'all',
  managedOrganizations = [],
  rosterName = null,
}: ScreenshotImporterProps) {
  const router = useRouter();
  const [mode, setMode] = useState<ParseMode>(initialMode);
  const [prevOpen, setPrevOpen] = useState(open);
  const [targetBucket, setTargetBucket] = useState<string>(() =>
    resolveInitialTargetBucket(defaultScope, managedOrganizations),
  );
  const [files, setFiles] = useState<File[]>([]);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [scheduleRows, setScheduleRows] = useState<EditableScheduleRow[]>([]);
  const [medRows, setMedRows] = useState<EditableMedicationRow[]>([]);
  const [overtimeRows, setOvertimeRows] = useState<EditableOvertimeRow[]>([]);
  const [existingScheduleCount, setExistingScheduleCount] = useState(0);
  const [scheduleSaveStrategy, setScheduleSaveStrategy] = useState<'skip_duplicates' | 'replace'>('skip_duplicates');
  const [existingScheduleEvents, setExistingScheduleEvents] = useState<
    Array<{ id: string; calendar_id: string; title: string; start_time: string }>
  >([]);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setMode(initialMode);
      setTargetBucket(resolveInitialTargetBucket(defaultScope, managedOrganizations));
    }
  }

  if (!open) return null;

  const parsedTarget = parseTargetBucket(targetBucket);
  const compatibleCalendars = getCompatibleCalendarsForBucket(calendars, targetBucket);
  const targetOrgName =
    parsedTarget.kind === 'org' && parsedTarget.orgId
      ? managedOrganizations.find((o) => o.id === parsedTarget.orgId)?.name ?? 'Equipo'
      : null;
  const targetDestinationLabel =
    parsedTarget.kind === 'own_work'
      ? 'Trabajo (propio)'
      : parsedTarget.kind === 'own_personal'
        ? 'Personal'
        : `Trabajo compartido · ${targetOrgName}`;

  function resetAndClose() {
    setFiles([]);
    setProgressLabel(null);
    setStep('upload');
    setAnalyzing(false);
    setSaving(false);
    setError(null);
    setWarnings([]);
    setScheduleRows([]);
    setMedRows([]);
    setOvertimeRows([]);
    setExistingScheduleCount(0);
    setExistingScheduleEvents([]);
    setScheduleSaveStrategy('skip_duplicates');
    onClose();
  }

  function pickDefaultCalendarId(
    category: 'work' | 'boxing',
    bucket: string = targetBucket,
  ): string {
    const bucketCalendars = getCompatibleCalendarsForBucket(calendars, bucket);
    if (bucketCalendars.length === 0) return '';
    const parsed = parseTargetBucket(bucket);
    if (parsed.kind === 'own_personal') {
      const match = bucketCalendars.find((c) => c.category === category);
      return match?.id ?? bucketCalendars[0]?.id ?? '';
    }
    const workMatch = bucketCalendars.find((c) => c.category === 'work');
    return workMatch?.id ?? bucketCalendars[0]?.id ?? '';
  }

  function handleTargetBucketChange(nextBucket: string) {
    setTargetBucket(nextBucket);
    setScheduleRows((prev) =>
      prev.map((row) => ({
        ...row,
        calendarId: pickDefaultCalendarId(row.suggestedCategory, nextBucket),
      })),
    );
  }

  function handleAddFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}::${f.size}`));
      const merged = [...prev];
      let exceeded = false;

      for (const candidate of incoming) {
        const key = `${candidate.name}::${candidate.size}`;
        if (seen.has(key)) continue;
        if (merged.length >= MAX_FILES_PER_BATCH) {
          exceeded = true;
          continue;
        }
        seen.add(key);
        merged.push(candidate);
      }

      if (exceeded) {
        setError(`Máximo ${MAX_FILES_PER_BATCH} imágenes por lote. Se añadieron las primeras.`);
      } else {
        setError(null);
      }

      return merged;
    });
  }

  function handleRemoveFile(index: number) {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    if (files.length === 0) {
      setError('Selecciona una o más capturas o fotos antes de analizar.');
      return;
    }

    setAnalyzing(true);
    setError(null);

    try {
      const referenceDate = getLocalDateParts(new Date(), timezone).dateStr;
      const combinedItems: Array<ScheduleParsedItem | MedicationParsedItem | OvertimeParsedItem> = [];
      const combinedWarnings: string[] = [];
      let succeededCount = 0;

      for (let i = 0; i < files.length; i += 1) {
        const currentFile = files[i];
        setProgressLabel(`Analizando ${i + 1} de ${files.length}...`);

        try {
          const preparedFile = await prepareImageForUpload(currentFile);
          const formData = new FormData();
          formData.append('mode', mode);
          formData.append('referenceDate', referenceDate);
          formData.append('file', preparedFile);

          const response = await fetch('/api/ai/parse-screenshot', {
            method: 'POST',
            body: formData,
          });

          const payload = (await response.json()) as {
            error?: string;
            items?: ScheduleParsedItem[] | MedicationParsedItem[] | OvertimeParsedItem[];
            warnings?: string[];
          };

          if (!response.ok) {
            combinedWarnings.push(
              `${currentFile.name}: ${payload.error ?? 'No se pudo analizar la captura.'}`,
            );
            continue;
          }

          succeededCount += 1;
          if (payload.items && payload.items.length > 0) {
            combinedItems.push(...payload.items);
          }
          if (payload.warnings && payload.warnings.length > 0) {
            for (const warning of payload.warnings) {
              combinedWarnings.push(
                files.length > 1 ? `${currentFile.name}: ${warning}` : warning,
              );
            }
          }
        } catch {
          combinedWarnings.push(`${currentFile.name}: Error de conexión al analizar la imagen.`);
        }
      }

      if (succeededCount === 0) {
        setError(
          combinedWarnings[0] ?? 'No se pudo analizar ninguna de las imágenes seleccionadas.',
        );
        return;
      }

      setWarnings(combinedWarnings);

      if (mode === 'schedule') {
        const items = combinedItems as ScheduleParsedItem[];
        setScheduleRows(
          items.map((item, idx) => ({
            ...item,
            id: `${Date.now()}-${idx}`,
            calendarId: pickDefaultCalendarId(item.suggestedCategory),
            selected: true,
          })),
        );

        const dates = items.map((item) => item.date).sort();
        if (dates.length > 0) {
          const minDate = dates[0];
          const maxDate = addDaysToIsoDate(dates[dates.length - 1], 1);
          const supabase = createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (user) {
            const { data: existingEvents } = await supabase
              .from('events')
              .select('id, calendar_id, title, start_time')
              .eq('user_id', user.id)
              .gte('start_time', `${minDate}T00:00:00Z`)
              .lte('start_time', `${maxDate}T23:59:59Z`);
            const found = existingEvents ?? [];
            setExistingScheduleEvents(found);
            setExistingScheduleCount(found.length);
          }
        } else {
          setExistingScheduleEvents([]);
          setExistingScheduleCount(0);
        }
      } else if (mode === 'overtime') {
        const items = combinedItems as OvertimeParsedItem[];
        const duplicateKeys = new Set<string>();
        const uniqueDates = Array.from(new Set(items.map((item) => item.entryDate)));

        if (uniqueDates.length > 0) {
          const supabase = createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (user) {
            const { data: existing } = await supabase
              .from('overtime_entries')
              .select('entry_date, entry_type, minutes')
              .eq('user_id', user.id)
              .in('entry_date', uniqueDates);
            for (const row of existing ?? []) {
              duplicateKeys.add(`${row.entry_date}|${row.entry_type}|${row.minutes}`);
            }
          }
        }

        setOvertimeRows(
          items.map((item, idx) => {
            const key = `${item.entryDate}|${item.entryType}|${item.minutes}`;
            const isDuplicate = duplicateKeys.has(key);
            return {
              ...item,
              id: `${Date.now()}-${idx}`,
              hours: Math.floor(item.minutes / 60),
              mins: item.minutes % 60,
              isDuplicate,
              selected: !isDuplicate,
            };
          }),
        );
      } else {
        const items = combinedItems as MedicationParsedItem[];
        setMedRows(
          items.map((item, idx) => ({
            ...item,
            id: `${Date.now()}-${idx}`,
            scheduleTimesText: item.scheduleTimes.join(', '),
          })),
        );
      }

      setStep('review');
    } catch {
      setError('Error de conexión al analizar las imágenes.');
    } finally {
      setAnalyzing(false);
      setProgressLabel(null);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError(null);

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('Sesión expirada. Vuelve a iniciar sesión.');
        return;
      }

      if (mode === 'schedule') {
        const selectedRows = scheduleRows.filter((row) => row.selected);
        if (selectedRows.length === 0) {
          setError('No hay eventos seleccionados para guardar.');
          return;
        }

        // Mapa de calendarios existentes + recién creados por persona
        const knownCalendars = [...calendars];
        const bucketInfo = parseTargetBucket(targetBucket);
        const activePalette =
          bucketInfo.kind === 'own_personal' ? PERSONAL_COLOR_PALETTE : WORK_COLOR_PALETTE;
        const usedColors = new Set(knownCalendars.map((c) => c.color.toLowerCase()));
        let paletteIdx = 0;

        const nextPaletteColor = (): string => {
          for (let i = 0; i < activePalette.length; i++) {
            const candidate = activePalette[(paletteIdx + i) % activePalette.length];
            if (!usedColors.has(candidate.toLowerCase())) {
              paletteIdx = (paletteIdx + i + 1) % activePalette.length;
              usedColors.add(candidate.toLowerCase());
              return candidate;
            }
          }
          const fallback = activePalette[paletteIdx % activePalette.length];
          paletteIdx += 1;
          return fallback;
        };

        const isCalendarCompatible = (cal: CalendarRow | undefined): boolean => {
          if (!cal) return false;
          if (bucketInfo.kind === 'org') {
            return (cal.organization_id ?? null) === bucketInfo.orgId;
          }
          if (bucketInfo.kind === 'own_work') {
            return !cal.organization_id && cal.category === 'work';
          }
          return !cal.organization_id && cal.category !== 'work';
        };

        const resolvedCalendarByPerson = new Map<string, string>();
        const distinctPersons = Array.from(
          new Set(
            selectedRows
              .map((r) => r.personName?.trim())
              .filter((name): name is string => Boolean(name)),
          ),
        );

        const normalizedTargetOrgId = bucketInfo.orgId;
        const resolvedEmployeeByPerson = new Map<string, { id: string; department_id: string | null }>();

        for (const personName of distinctPersons) {
          const lower = personName.toLowerCase();
          const match = knownCalendars.find((c) => {
            if (!isCalendarCompatible(c)) return false;
            const cLower = c.name.trim().toLowerCase();
            return cLower === lower || cLower === `trabajo · ${lower}` || cLower === `trabajo - ${lower}`;
          });

          if (match) {
            resolvedCalendarByPerson.set(lower, match.id);
          } else {
            const { data: created, error: createCalError } = await supabase
              .from('calendars')
              .insert({
                user_id: user.id,
                organization_id: normalizedTargetOrgId,
                name: personName,
                category: bucketInfo.category,
                color: nextPaletteColor(),
                is_visible: true,
              })
              .select()
              .single();

            if (!createCalError && created) {
              knownCalendars.push(created);
              resolvedCalendarByPerson.set(lower, created.id);
            }
          }
        }

        // Sincronizar también en la tabla B2B employees si la migración 009 está aplicada.
        if (normalizedTargetOrgId && distinctPersons.length > 0) {
          try {
            const { data: existingEmps, error: empListError } = await supabase
              .from('employees')
              .select('id, full_name, department_id, legacy_calendar_id')
              .eq('organization_id', normalizedTargetOrgId);

            if (!empListError && existingEmps) {
              for (const personName of distinctPersons) {
                const lower = personName.toLowerCase();
                const matchedCalId = resolvedCalendarByPerson.get(lower) ?? null;
                const empMatch =
                  matchRosterEmployee(personName, existingEmps, rosterName) ??
                  existingEmps.find((e) => matchedCalId && e.legacy_calendar_id === matchedCalId) ??
                  null;
                if (empMatch) {
                  resolvedEmployeeByPerson.set(lower, {
                    id: empMatch.id,
                    department_id: empMatch.department_id,
                  });
                } else {
                  const matchedCal = knownCalendars.find((c) => c.id === matchedCalId);
                  const { data: createdEmp } = await supabase
                    .from('employees')
                    .insert({
                      organization_id: normalizedTargetOrgId,
                      full_name: personName,
                      color: matchedCal?.color ?? '#1E3A8A',
                      legacy_calendar_id: matchedCalId,
                      is_active: true,
                    })
                    .select('id, department_id')
                    .single();
                  if (createdEmp) {
                    resolvedEmployeeByPerson.set(lower, {
                      id: createdEmp.id,
                      department_id: createdEmp.department_id,
                    });
                  }
                }
              }
            }
          } catch {
            // Fallback silencioso si la migración 009 aún no está aplicada.
          }
        }

        // Detectar turnos partidos en el mismo lote (2+ tramos en la misma fecha y persona).
        const batchCountByPersonDate = new Map<string, number>();
        const splitGroupByPersonDate = new Map<string, string>();
        for (const row of selectedRows) {
          const personKey = (row.personName?.trim().toLowerCase() || row.calendarId || 'default');
          const key = `${personKey}__${row.date}`;
          batchCountByPersonDate.set(key, (batchCountByPersonDate.get(key) ?? 0) + 1);
        }
        for (const [key, count] of batchCountByPersonDate.entries()) {
          if (count > 1 && typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            splitGroupByPersonDate.set(key, crypto.randomUUID());
          }
        }

        // Asegura que cada evento caiga estrictamente en un calendario compatible con el apartado elegido.
        let fallbackCalendarId: string | null = null;
        const ensureFallbackCalendar = async (): Promise<string | null> => {
          if (fallbackCalendarId) return fallbackCalendarId;
          const existingCompatible = knownCalendars.find((c) => isCalendarCompatible(c));
          if (existingCompatible) {
            fallbackCalendarId = existingCompatible.id;
            return fallbackCalendarId;
          }
          const defaultName =
            bucketInfo.kind === 'own_work'
              ? 'Trabajo'
              : bucketInfo.kind === 'own_personal'
                ? 'Personal'
                : 'General';
          const { data: createdFallback, error: fallbackError } = await supabase
            .from('calendars')
            .insert({
              user_id: user.id,
              organization_id: normalizedTargetOrgId,
              name: defaultName,
              category: bucketInfo.category,
              color: nextPaletteColor(),
              is_visible: true,
            })
            .select()
            .single();
          if (!fallbackError && createdFallback) {
            knownCalendars.push(createdFallback);
            fallbackCalendarId = createdFallback.id;
          }
          return fallbackCalendarId;
        };

        const needsFallback = selectedRows.some((row) => {
          const personKey = row.personName?.trim().toLowerCase();
          const candidateId =
            (personKey ? resolvedCalendarByPerson.get(personKey) : undefined) ?? row.calendarId;
          return !isCalendarCompatible(knownCalendars.find((c) => c.id === candidateId));
        });
        if (needsFallback) {
          await ensureFallbackCalendar();
        }

        const inserts = selectedRows.map((row) => {
          const personKey = row.personName?.trim().toLowerCase();
          let calendarId =
            (personKey ? resolvedCalendarByPerson.get(personKey) : undefined) ?? row.calendarId;
          const resolvedCal = knownCalendars.find((c) => c.id === calendarId);
          if (!isCalendarCompatible(resolvedCal)) {
            calendarId = fallbackCalendarId ?? '';
          }
          if (!calendarId) {
            throw new Error('No se pudo asignar un calendario compatible para el destino elegido.');
          }
          const endDate =
            row.endTime <= row.startTime ? addDaysToIsoDate(row.date, 1) : row.date;
          const startIso = buildIsoWithLocalOffset(row.date, row.startTime, timezone);
          const endIso = buildIsoWithLocalOffset(endDate, row.endTime, timezone);
          const isOvernight = row.endTime <= row.startTime;
          const resolvedEmp = personKey ? resolvedEmployeeByPerson.get(personKey) : undefined;
          const groupKey = `${personKey || row.calendarId || 'default'}__${row.date}`;
          const splitGroupId = normalizedTargetOrgId
            ? (splitGroupByPersonDate.get(groupKey) ?? null)
            : null;
          const shiftType: 'regular' | 'split' | 'night' = !normalizedTargetOrgId
            ? 'regular'
            : splitGroupId
              ? 'split'
              : isOvernight
                ? 'night'
                : 'regular';
          return {
            user_id: user.id,
            organization_id: normalizedTargetOrgId,
            calendar_id: calendarId,
            employee_id: normalizedTargetOrgId ? (resolvedEmp?.id ?? null) : null,
            department_id: normalizedTargetOrgId ? (resolvedEmp?.department_id ?? null) : null,
            shift_type: shiftType,
            split_group_id: splitGroupId,
            title: row.title.trim(),
            start_time: startIso,
            end_time: endIso,
            notes: null,
          };
        });

        let finalInserts = inserts;
        if (existingScheduleEvents.length > 0) {
          const targetDates = new Set(selectedRows.map((r) => r.date));
          const targetCalIds = new Set(inserts.map((r) => r.calendar_id));
          const matchingExisting = existingScheduleEvents.filter((ev) => {
            const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
            return targetDates.has(evLocal.dateStr) && targetCalIds.has(ev.calendar_id);
          });

          if (scheduleSaveStrategy === 'replace' && matchingExisting.length > 0) {
            await supabase
              .from('events')
              .delete()
              .in(
                'id',
                matchingExisting.map((ev) => ev.id),
              );
          } else if (scheduleSaveStrategy === 'skip_duplicates' && matchingExisting.length > 0) {
            const existingKeys = new Set(
              matchingExisting.map((ev) => {
                const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
                return `${ev.calendar_id}|${evLocal.dateStr}|${evLocal.timeStr}|${ev.title.trim().toLowerCase()}`;
              }),
            );
            finalInserts = inserts.filter((ins) => {
              const insLocal = getLocalDateParts(new Date(ins.start_time), timezone);
              const key = `${ins.calendar_id}|${insLocal.dateStr}|${insLocal.timeStr}|${ins.title.toLowerCase()}`;
              return !existingKeys.has(key);
            });
          }
        }

        if (finalInserts.length > 0) {
          const { error: insertError } = await supabase.from('events').insert(finalInserts);
          if (insertError) {
            setError('No se pudieron guardar los eventos en el calendario.');
            return;
          }
        }
      } else if (mode === 'overtime') {
        const selectedRows = overtimeRows.filter((row) => row.selected);
        if (selectedRows.length === 0) {
          setError('No hay registros seleccionados para guardar.');
          return;
        }

        const normalizedTargetOrgId = parseTargetBucket(targetBucket).orgId;
        const inserts = selectedRows.map((row) => {
          const totalMinutes = Math.max(0, Math.trunc(row.hours)) * 60 + Math.max(0, Math.trunc(row.mins));
          if (totalMinutes < 1 || totalMinutes > 1440) {
            throw new Error('Cada registro debe tener entre 1 minuto y 24 horas.');
          }
          return {
            user_id: user.id,
            entry_date: row.entryDate,
            entry_type: row.entryType,
            minutes: totalMinutes,
            event_id: null,
            notes: row.notes?.trim() || null,
            ...(normalizedTargetOrgId
              ? { organization_id: normalizedTargetOrgId, status: 'pending' as const }
              : { organization_id: null }),
          };
        });

        const { error: insertError } = await supabase.from('overtime_entries').insert(inserts);
        if (insertError) {
          setError('No se pudieron guardar las horas extras.');
          return;
        }
      } else {
        if (medRows.length === 0) {
          setError('No hay medicamentos para guardar.');
          return;
        }

        const inserts = medRows.map((row) => {
          const times = row.scheduleTimesText
            .split(',')
            .map((t) => t.trim())
            .filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));

          if (times.length === 0) {
            throw new Error(`Añade al menos una hora válida (HH:MM) para "${row.name}".`);
          }

          const uniqueSortedTimes = Array.from(new Set(times)).sort();

          return {
            user_id: user.id,
            name: row.name.trim(),
            dosage: row.dosage?.trim() || null,
            schedule_times: uniqueSortedTimes,
            notes: row.notes?.trim() || null,
            active: true,
          };
        });

        const { error: insertError } = await supabase.from('medications').insert(inserts);
        if (insertError) {
          setError('No se pudieron guardar los medicamentos.');
          return;
        }
      }

      router.refresh();
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar los datos.');
    } finally {
      setSaving(false);
    }
  }

  const selectedScheduleRows = scheduleRows.filter((row) => row.selected);
  const detectedPersons = Array.from(
    new Set(
      scheduleRows
        .map((row) => row.personName?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  );

  const selectedOvertimeRows = overtimeRows.filter((row) => row.selected);
  const selectedOvertimeNetMinutes = selectedOvertimeRows.reduce((acc, row) => {
    const mins = Math.max(0, Math.trunc(row.hours)) * 60 + Math.max(0, Math.trunc(row.mins));
    return acc + (row.entryType === 'earned' ? mins : -mins);
  }, 0);
  const duplicateCount = overtimeRows.filter((row) => row.isDuplicate).length;

  const hasRows =
    mode === 'schedule'
      ? selectedScheduleRows.length > 0
      : mode === 'overtime'
        ? selectedOvertimeRows.length > 0
        : medRows.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-dialog-title"
      className="fixed inset-0 z-30 flex items-end justify-center bg-slate-900/40 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-[#E2E8F0] bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:pb-5">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 id="import-dialog-title" className="text-base font-bold text-[#0F172A]">
            Importar desde captura o foto
          </h2>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Cerrar"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        ) : null}

        {step === 'upload' ? (
          <form onSubmit={handleAnalyze} className="space-y-4">
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <p>
                <strong>Privacidad IA:</strong> sube solo recortes del cuadrante o tus horas. Con
                la capa gratuita de Google no subas DNI, nóminas ni recetas médicas.
              </p>
            </div>

            {mode === 'schedule' ? (
              <div>
                <label
                  htmlFor="import-target-bucket"
                  className="mb-1 block text-xs font-semibold text-[#64748B]"
                >
                  Guardar en
                </label>
                <select
                  id="import-target-bucket"
                  value={targetBucket}
                  onChange={(e) => handleTargetBucketChange(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base text-[#0F172A] outline-none focus:border-[#1E3A8A] focus:bg-white"
                >
                  {managedOrganizations.map((org) => (
                    <option key={org.id} value={`org:${org.id}`}>
                      Trabajo compartido · {org.name}
                    </option>
                  ))}
                  <option value="own_work">Trabajo (mi calendario de trabajo)</option>
                  <option value="own_personal">Personal (tiempo libre y citas)</option>
                </select>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('schedule')}
                className={`min-h-11 rounded-lg border px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  mode === 'schedule'
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                Horarios
              </button>
              <button
                type="button"
                onClick={() => setMode('overtime')}
                className={`min-h-11 rounded-lg border px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  mode === 'overtime'
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                Horas Extras
              </button>
            </div>

            <label className="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-4 py-8 text-center transition active:scale-[0.98] hover:border-[#1E3A8A]/50">
              <Upload className="mb-2 h-6 w-6 text-[#1E3A8A]" />
              <span className="text-base font-medium text-[#0F172A]">
                {files.length === 0
                  ? 'Toca para subir capturas o hacer fotos'
                  : files.length === 1
                    ? '1 imagen seleccionada (toca para añadir más)'
                    : `${files.length} imágenes seleccionadas (toca para añadir más)`}
              </span>
              <span className="mt-1 text-xs text-[#64748B]">
                JPG, PNG, WebP o HEIC · Hasta {MAX_FILES_PER_BATCH} imágenes por lote
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  handleAddFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>

            {files.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {files.map((item, idx) => (
                  <span
                    key={`${item.name}::${item.size}`}
                    className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-xs font-medium text-slate-700 shadow-xs"
                  >
                    <span className="truncate max-w-[180px]">{item.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveFile(idx)}
                      aria-label={`Quitar ${item.name}`}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-[#0F172A]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={analyzing || files.length === 0}
              className="inline-flex min-h-11 w-full select-none items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-3 text-base font-semibold text-white transition-all duration-150 hover:bg-[#1E3A8A] active:scale-[0.98] disabled:opacity-50"
            >
              {analyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {progressLabel ?? 'Analizando imágenes...'}
                </>
              ) : files.length > 1 ? (
                `Analizar ${files.length} imágenes`
              ) : (
                'Analizar imagen'
              )}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            {warnings.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4" />
                  Avisos de lectura
                </div>
                <ul className="list-disc space-y-0.5 pl-5 text-xs">
                  {warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {mode === 'schedule' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
                      parsedTarget.kind === 'own_personal'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-blue-50 text-[#1E3A8A]'
                    }`}
                  >
                    Destino: {targetDestinationLabel}
                  </span>
                  <span className="text-[#64748B]">
                    {compatibleCalendars.length === 0
                      ? 'Se creará el calendario automáticamente al guardar.'
                      : `${compatibleCalendars.length} ${compatibleCalendars.length === 1 ? 'calendario compatible' : 'calendarios compatibles'}`}
                  </span>
                </div>
                {existingScheduleCount > 0 ? (
                  <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    <p className="font-semibold">
                      Ya hay {existingScheduleCount}{' '}
                      {existingScheduleCount === 1 ? 'turno' : 'turnos'} en estas fechas: elige
                      cómo guardar
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setScheduleSaveStrategy('skip_duplicates')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          scheduleSaveStrategy === 'skip_duplicates'
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-amber-300 bg-white text-amber-900'
                        }`}
                      >
                        Añadir solo los nuevos (omitir duplicados)
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleSaveStrategy('replace')}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          scheduleSaveStrategy === 'replace'
                            ? 'border-rose-600 bg-rose-600 text-white'
                            : 'border-amber-300 bg-white text-amber-900'
                        }`}
                      >
                        Reemplazar los de esos días
                      </button>
                    </div>
                  </div>
                ) : null}

                {detectedPersons.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2">
                    <span className="mr-1 text-xs font-semibold text-[#64748B]">Personas:</span>
                    <button
                      type="button"
                      onClick={() =>
                        setScheduleRows((prev) => prev.map((item) => ({ ...item, selected: true })))
                      }
                      className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-100"
                    >
                      Todas
                    </button>
                    {detectedPersons.map((person) => {
                      const personRows = scheduleRows.filter(
                        (r) => r.personName?.trim() === person,
                      );
                      const allPersonSelected = personRows.every((r) => r.selected);
                      return (
                        <button
                          key={person}
                          type="button"
                          onClick={() =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.personName?.trim() === person
                                  ? { ...item, selected: !allPersonSelected }
                                  : item,
                              ),
                            )
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                            allPersonSelected
                              ? 'border-[#0F172A] bg-[#0F172A] text-white'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] hover:bg-slate-100'
                          }`}
                        >
                          {person} ({personRows.length})
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {scheduleRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  const isOvernight = row.endTime <= row.startTime;
                  return (
                    <div
                      key={row.id}
                      className={`space-y-2 rounded-xl border p-3 transition ${
                        !row.selected
                          ? 'border-[#E2E8F0] bg-slate-100/60 opacity-60'
                          : row.confidence !== 'high'
                            ? 'border-amber-200 bg-amber-50/70'
                            : 'border-[#E2E8F0] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                setScheduleRows((prev) =>
                                  prev.map((item) =>
                                    item.id === row.id
                                      ? { ...item, selected: e.target.checked }
                                      : item,
                                  ),
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-[#0F172A]"
                            />
                            Incluir
                          </label>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                          >
                            Confianza: {badge.label}
                          </span>
                          {row.personName ? (
                            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
                              {row.personName}
                            </span>
                          ) : null}
                          {isOvernight ? (
                            <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                              Cruza medianoche (+1d)
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setScheduleRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-[#64748B] hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, title: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Título"
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        />
                        <select
                          value={row.calendarId}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, calendarId: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        >
                          {compatibleCalendars.length === 0 ? (
                            <option value="">
                              {row.personName?.trim()
                                ? `Se creará "${row.personName.trim()}"`
                                : parsedTarget.kind === 'own_personal'
                                  ? 'Se creará "Personal"'
                                  : 'Se creará "Trabajo"'}
                            </option>
                          ) : null}
                          {compatibleCalendars.map((cal) => (
                            <option key={cal.id} value={cal.id}>
                              {cal.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="date"
                          value={row.date}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, date: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5 text-base tabular-nums text-[#0F172A] sm:text-sm"
                        />
                        <input
                          type="time"
                          value={row.startTime}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, startTime: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5 text-base tabular-nums text-[#0F172A] sm:text-sm"
                        />
                        <input
                          type="time"
                          value={row.endTime}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, endTime: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5 text-base tabular-nums text-[#0F172A] sm:text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {scheduleRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[#64748B]">
                    No se detectaron turnos. Vuelve atrás para probar otra imagen.
                  </p>
                ) : null}
              </div>
            ) : mode === 'overtime' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 text-sm text-emerald-900">
                  <span className="font-semibold tabular-nums">
                    Total a guardar: {selectedOvertimeNetMinutes > 0 ? '+' : ''}
                    {formatMinutesToHoursMinutes(selectedOvertimeNetMinutes)} (
                    {selectedOvertimeRows.length}{' '}
                    {selectedOvertimeRows.length === 1 ? 'apunte nuevo' : 'apuntes nuevos'})
                  </span>
                  {duplicateCount > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setOvertimeRows((prev) => prev.filter((item) => !item.isDuplicate))
                      }
                      className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-50"
                    >
                      Quitar duplicados ({duplicateCount})
                    </button>
                  ) : null}
                </div>

                {overtimeRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  return (
                    <div
                      key={row.id}
                      className={`space-y-2 rounded-xl border p-3 transition ${
                        row.isDuplicate && !row.selected
                          ? 'border-amber-200 bg-amber-50/40 opacity-80'
                          : 'border-[#E2E8F0] bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                setOvertimeRows((prev) =>
                                  prev.map((item) =>
                                    item.id === row.id
                                      ? { ...item, selected: e.target.checked }
                                      : item,
                                  ),
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-[#0F172A]"
                            />
                            Incluir
                          </label>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                          >
                            Confianza: {badge.label}
                          </span>
                          {row.isDuplicate ? (
                            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                              Ya registrado (duplicado)
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setOvertimeRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-[#64748B] hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="date"
                          value={row.entryDate}
                          onChange={(e) =>
                            setOvertimeRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, entryDate: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base tabular-nums text-[#0F172A] sm:text-sm"
                        />
                        <select
                          value={row.entryType}
                          onChange={(e) =>
                            setOvertimeRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, entryType: e.target.value as 'earned' | 'used' }
                                  : item,
                              ),
                            )
                          }
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        >
                          <option value="earned">Ganadas (+)</option>
                          <option value="used">Disfrutadas (-)</option>
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <label className="text-xs text-[#64748B]">
                          Horas
                          <input
                            type="number"
                            min={0}
                            max={24}
                            value={row.hours}
                            onChange={(e) =>
                              setOvertimeRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, hours: Math.max(0, Number(e.target.value) || 0) }
                                    : item,
                                ),
                              )
                            }
                            className="mt-1 min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base tabular-nums text-[#0F172A] sm:text-sm"
                          />
                        </label>
                        <label className="text-xs text-[#64748B]">
                          Minutos
                          <input
                            type="number"
                            min={0}
                            max={59}
                            value={row.mins}
                            onChange={(e) =>
                              setOvertimeRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, mins: Math.max(0, Math.min(59, Number(e.target.value) || 0)) }
                                    : item,
                                ),
                              )
                            }
                            className="mt-1 min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base tabular-nums text-[#0F172A] sm:text-sm"
                          />
                        </label>
                        <label className="col-span-2 text-xs text-[#64748B]">
                          Notas
                          <input
                            type="text"
                            value={row.notes ?? ''}
                            onChange={(e) =>
                              setOvertimeRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id ? { ...item, notes: e.target.value } : item,
                                ),
                              )
                            }
                            placeholder="Notas (opcional)"
                            className="mt-1 min-h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
                {overtimeRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[#64748B]">
                    No se detectaron horas extras. Vuelve atrás para probar otra imagen.
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3">
                {medRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  return (
                    <div
                      key={row.id}
                      className="space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          Confianza: {badge.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setMedRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-[#64748B] hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, name: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Medicamento"
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        />
                        <input
                          type="text"
                          value={row.dosage ?? ''}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, dosage: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Dosis (opcional)"
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.scheduleTimesText}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, scheduleTimesText: e.target.value }
                                  : item,
                              ),
                            )
                          }
                          placeholder="Horas HH:MM separadas por comas"
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        />
                        <input
                          type="text"
                          value={row.notes ?? ''}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, notes: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Notas (opcional)"
                          className="min-h-10 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-base text-[#0F172A] sm:text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {medRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-[#64748B]">
                    No se detectaron medicamentos. Vuelve atrás para probar otra imagen.
                  </p>
                ) : null}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setStep('upload')}
                disabled={saving}
                className="min-h-11 rounded-lg border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !hasRows}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1E3A8A] disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    Confirmar y guardar
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
