'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, Loader2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { addDaysToIsoDate, getLocalDateParts } from '@/lib/time';
import type {
  DocumentCalendarDraft,
  MedicationParsedItem,
  OvertimeParsedItem,
  ParseMode,
  QuickCaptureNoteDraft,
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

import {
  MAX_FILES_PER_BATCH,
  PERSONAL_COLOR_PALETTE,
  WORK_COLOR_PALETTE,
  buildIsoWithLocalOffset,
  computeScheduleImportDiff,
  getCompatibleCalendarsForBucket,
  parseTargetBucket,
  prepareImageForUpload,
  resolveInitialTargetBucket,
  type EditableDocumentCalendarRow,
  type EditableDocumentNoteRow,
  type EditableMedicationRow,
  type EditableOvertimeRow,
  type EditableScheduleRow,
  type ExistingScheduleEventRow,
  type ScheduleSaveStrategy,
} from '@/components/importer/importerUtils';
import { ImporterPreviewLists } from '@/components/importer/ImporterPreviewLists';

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
  const [documentCalendarRows, setDocumentCalendarRows] = useState<EditableDocumentCalendarRow[]>([]);
  const [documentNoteRows, setDocumentNoteRows] = useState<EditableDocumentNoteRow[]>([]);
  const [existingScheduleCount, setExistingScheduleCount] = useState(0);
  const [scheduleSaveStrategy, setScheduleSaveStrategy] = useState<ScheduleSaveStrategy>('apply_diff');
  const [deleteRemovedCandidates, setDeleteRemovedCandidates] = useState(false);
  const [existingScheduleEvents, setExistingScheduleEvents] = useState<ExistingScheduleEventRow[]>([]);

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
    setDocumentCalendarRows([]);
    setDocumentNoteRows([]);
    setExistingScheduleCount(0);
    setExistingScheduleEvents([]);
    setScheduleSaveStrategy('apply_diff');
    setDeleteRemovedCandidates(false);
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

  async function fetchExistingScheduleEventsForBucket(
    dates: string[],
    bucket: string,
  ): Promise<ExistingScheduleEventRow[]> {
    if (dates.length === 0) return [];
    const sorted = [...dates].sort();
    const minDate = addDaysToIsoDate(sorted[0], -1);
    const maxDate = addDaysToIsoDate(sorted[sorted.length - 1], 1);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return [];

    const parsed = parseTargetBucket(bucket);
    let query = supabase
      .from('events')
      .select('id, calendar_id, employee_id, organization_id, title, start_time, end_time')
      .gte('start_time', `${minDate}T00:00:00Z`)
      .lte('start_time', `${maxDate}T23:59:59Z`);

    if (parsed.kind === 'org' && parsed.orgId) {
      query = query.eq('organization_id', parsed.orgId);
    } else {
      query = query.eq('user_id', user.id).is('organization_id', null);
    }

    const { data: existingEvents } = await query;
    return existingEvents ?? [];
  }

  function handleTargetBucketChange(nextBucket: string) {
    setTargetBucket(nextBucket);
    setDeleteRemovedCandidates(false);
    setScheduleRows((prev) =>
      prev.map((row) => ({
        ...row,
        calendarId: pickDefaultCalendarId(row.suggestedCategory, nextBucket),
      })),
    );
    if (step === 'review' && mode === 'schedule' && scheduleRows.length > 0) {
      const dates = scheduleRows.map((r) => r.date);
      void fetchExistingScheduleEventsForBucket(dates, nextBucket).then((found) => {
        setExistingScheduleEvents(found);
        setExistingScheduleCount(found.length);
      });
    }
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
      const combinedDocEvents: DocumentCalendarDraft[] = [];
      const combinedDocNotes: Array<Omit<QuickCaptureNoteDraft, 'category'>> = [];
      const combinedWarnings: string[] = [];
      let succeededCount = 0;

      for (let i = 0; i < files.length; i += 1) {
        const currentFile = files[i];
        setProgressLabel(`Analizando ${i + 1} de ${files.length}...`);

        try {
          const isPdf =
            currentFile.type === 'application/pdf' ||
            currentFile.name.toLowerCase().endsWith('.pdf');
          const preparedFile = isPdf
            ? currentFile
            : await prepareImageForUpload(currentFile);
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
            calendarEvents?: DocumentCalendarDraft[];
            personalNotes?: Array<Omit<QuickCaptureNoteDraft, 'category'>>;
            warnings?: string[];
          };

          if (!response.ok) {
            combinedWarnings.push(
              `${currentFile.name}: ${payload.error ?? 'No se pudo analizar la captura.'}`,
            );
            continue;
          }

          succeededCount += 1;
          if (mode === 'document') {
            if (Array.isArray(payload.calendarEvents)) {
              combinedDocEvents.push(...payload.calendarEvents);
            }
            if (Array.isArray(payload.personalNotes)) {
              combinedDocNotes.push(...payload.personalNotes);
            }
          } else if (payload.items && payload.items.length > 0) {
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
          const found = await fetchExistingScheduleEventsForBucket(dates, targetBucket);
          setExistingScheduleEvents(found);
          setExistingScheduleCount(found.length);
          setDeleteRemovedCandidates(false);
        } else {
          setExistingScheduleEvents([]);
          setExistingScheduleCount(0);
          setDeleteRemovedCandidates(false);
        }
      } else if (mode === 'document') {
        setDocumentCalendarRows(
          combinedDocEvents.map((item, idx) => ({
            ...item,
            id: `${Date.now()}-doc-ev-${idx}`,
            selected: true,
          })),
        );
        setDocumentNoteRows(
          combinedDocNotes.map((item, idx) => ({
            ...item,
            id: `${Date.now()}-doc-note-${idx}`,
            selected: true,
          })),
        );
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
        const idsToDelete: string[] = [];

        if (existingScheduleEvents.length > 0) {
          const targetDates = new Set(selectedRows.map((r) => r.date));
          const targetCalIds = new Set(inserts.map((r) => r.calendar_id));
          const matchingExisting = existingScheduleEvents.filter((ev) => {
            const evLocal = getLocalDateParts(new Date(ev.start_time), timezone);
            return targetDates.has(evLocal.dateStr) && targetCalIds.has(ev.calendar_id);
          });

          if (scheduleSaveStrategy === 'apply_diff') {
            const currentDiff = computeScheduleImportDiff({
              incomingRows: scheduleRows,
              existingEvents: existingScheduleEvents,
              calendars: knownCalendars,
              targetBucket,
              timeZone: timezone,
            });
            const allowedExistingIds = new Set(matchingExisting.map((ev) => ev.id));
            finalInserts = [];
            selectedRows.forEach((row, idx) => {
              const entry = currentDiff.byRowId[row.id];
              if (entry?.status === 'unchanged') {
                return;
              }
              if (entry?.status === 'changed' && entry.existingEventId && allowedExistingIds.has(entry.existingEventId)) {
                idsToDelete.push(entry.existingEventId);
              }
              finalInserts.push(inserts[idx]);
            });
            if (deleteRemovedCandidates) {
              for (const removed of currentDiff.removedCandidates) {
                if (allowedExistingIds.has(removed.id)) {
                  idsToDelete.push(removed.id);
                }
              }
            }
          } else if (scheduleSaveStrategy === 'replace' && matchingExisting.length > 0) {
            idsToDelete.push(...matchingExisting.map((ev) => ev.id));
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

        // Los payloads de inserción ya están preparados y validados antes de ejecutar cualquier DELETE.
        const uniqueDeleteIds = Array.from(new Set(idsToDelete));
        if (uniqueDeleteIds.length > 0) {
          let deleteQuery = supabase.from('events').delete().in('id', uniqueDeleteIds);
          if (normalizedTargetOrgId) {
            deleteQuery = deleteQuery.eq('organization_id', normalizedTargetOrgId);
          } else {
            deleteQuery = deleteQuery.eq('user_id', user.id).is('organization_id', null);
          }
          const { error: deleteError } = await deleteQuery;
          if (deleteError) {
            setError('No se pudieron actualizar los turnos existentes.');
            return;
          }
        }

        if (finalInserts.length > 0) {
          const { error: insertError } = await supabase.from('events').insert(finalInserts);
          if (insertError) {
            setError('No se pudieron guardar los eventos en el calendario.');
            return;
          }
        }
      } else if (mode === 'document') {
        const selectedEvents = documentCalendarRows.filter((row) => row.selected);
        const selectedNotes = documentNoteRows.filter((row) => row.selected);

        if (selectedEvents.length > 0) {
          const personalCalendar = getCompatibleCalendarsForBucket(calendars, 'own_personal')[0];
          const workCalendar =
            compatibleCalendars[0] ?? getCompatibleCalendarsForBucket(calendars, 'own_work')[0];

          const eventInserts = selectedEvents.map((row) => {
            const targetCalendar =
              row.category === 'personal' ? personalCalendar : workCalendar;

            if (!targetCalendar) {
              throw new Error(
                row.category === 'personal'
                  ? 'No tienes un calendario personal disponible para guardar eventos privados.'
                  : 'No tienes un calendario de trabajo disponible para guardar este evento.',
              );
            }

            const isAllDay = !row.startTime || !row.endTime;
            const startTime = row.startTime ?? '09:00';
            const endTime = row.endTime ?? '10:00';
            const endDate =
              !isAllDay && endTime <= startTime ? addDaysToIsoDate(row.date, 1) : row.date;

            return {
              calendar_id: targetCalendar.id,
              created_by: user.id,
              title: row.title,
              start_at: buildIsoWithLocalOffset(row.date, startTime, timezone),
              end_at: buildIsoWithLocalOffset(endDate, endTime, timezone),
              all_day: isAllDay,
              event_type: row.category === 'work' ? 'shift' : 'personal',
            };
          });
          const { error: evErr } = await supabase.from('events').insert(eventInserts);
          if (evErr) throw new Error(evErr.message);
        }

        if (selectedNotes.length > 0) {
          const noteInserts = selectedNotes.map((row) => ({
            user_id: user.id,
            title: row.title,
            content: row.content,
            category: 'general' as const,
            is_pinned: false,
          }));
          const { error: noteErr } = await supabase.from('personal_notes').insert(noteInserts);
          if (noteErr) throw new Error(noteErr.message);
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
  const scheduleDiff = computeScheduleImportDiff({
    incomingRows: scheduleRows,
    existingEvents: existingScheduleEvents,
    calendars,
    targetBucket,
    timeZone: timezone,
  });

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
        : mode === 'document'
          ? documentCalendarRows.some((r) => r.selected) || documentNoteRows.some((r) => r.selected)
          : medRows.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-dialog-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-border-subtle bg-surface-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl sm:pb-5">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 id="import-dialog-title" className="text-base font-bold text-ink">
            Importar desde captura o foto
          </h2>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Cerrar"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            {error}
          </div>
        ) : null}

        {step === 'upload' ? (
          <form onSubmit={handleAnalyze} className="space-y-4">
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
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
                  className="mb-1 block text-xs font-semibold text-ink-subtle"
                >
                  Guardar en
                </label>
                <select
                  id="import-target-bucket"
                  value={targetBucket}
                  onChange={(e) => handleTargetBucketChange(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card"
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
                    : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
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
                    : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
                }`}
              >
                Horas Extras
              </button>
              <button
                type="button"
                onClick={() => setMode('document')}
                className={`min-h-11 rounded-lg border px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                  mode === 'document'
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
                }`}
              >
                Documento / PDF
              </button>
            </div>

            <label className="flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border-subtle bg-surface-muted px-4 py-8 text-center transition active:scale-[0.98] hover:border-[#1E3A8A]/50">
              <Upload className="mb-2 h-6 w-6 text-brand-primary" />
              <span className="text-base font-medium text-ink">
                {files.length === 0
                  ? 'Toca para subir capturas o hacer fotos'
                  : files.length === 1
                    ? '1 imagen seleccionada (toca para añadir más)'
                    : `${files.length} imágenes seleccionadas (toca para añadir más)`}
              </span>
              <span className="mt-1 text-xs text-ink-subtle">
                JPG, PNG, WebP, HEIC o PDF (en memoria) · Hasta {MAX_FILES_PER_BATCH} archivos por lote
              </span>
              <input
                type="file"
                accept="image/*,application/pdf,.pdf"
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
                    className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-border-subtle bg-surface-card px-3 py-1 text-xs font-medium text-slate-700 shadow-xs"
                  >
                    <span className="truncate max-w-[180px]">{item.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveFile(idx)}
                      aria-label={`Quitar ${item.name}`}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-ink"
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
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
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

            <ImporterPreviewLists
              mode={mode}
              scheduleRows={scheduleRows}
              setScheduleRows={setScheduleRows}
              parsedTarget={parsedTarget}
              targetDestinationLabel={targetDestinationLabel}
              compatibleCalendars={compatibleCalendars}
              existingScheduleCount={existingScheduleCount}
              scheduleSaveStrategy={scheduleSaveStrategy}
              setScheduleSaveStrategy={setScheduleSaveStrategy}
              scheduleDiff={scheduleDiff}
              deleteRemovedCandidates={deleteRemovedCandidates}
              setDeleteRemovedCandidates={setDeleteRemovedCandidates}
              detectedPersons={detectedPersons}
              overtimeRows={overtimeRows}
              setOvertimeRows={setOvertimeRows}
              selectedOvertimeNetMinutes={selectedOvertimeNetMinutes}
              selectedOvertimeCount={selectedOvertimeRows.length}
              duplicateCount={duplicateCount}
              medRows={medRows}
              setMedRows={setMedRows}
              documentCalendarRows={documentCalendarRows}
              setDocumentCalendarRows={setDocumentCalendarRows}
              documentNoteRows={documentNoteRows}
              setDocumentNoteRows={setDocumentNoteRows}
            />

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setStep('upload')}
                disabled={saving}
                className="min-h-11 rounded-lg border border-border-subtle px-4 py-2.5 text-sm font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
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
