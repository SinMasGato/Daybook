import { computeOvertimeSummary } from '@/lib/services/overtimeService';
import {
  PERSONAL_NOTE_CATEGORY_LABELS,
  PERSONAL_NOTE_TAG_LABELS,
} from '@/lib/services/personalNotesService';
import type { MonthlyPayrollRow, PayrollExportMeta } from '@/lib/services/payrollExportService';
import type { PersonalNoteCategory, PersonalNoteTag } from '@/types/database';
import type { MedicationAdherenceSummary } from '@/lib/services/medicationAdherenceService';
import type {
  AnnualHolidaySummary,
  HolidayBalanceLoadResult,
  LeaveHolidayEntryRow,
} from '@/lib/services/holidayBalanceService';
import type { LeaveHolidayEntryType } from '@/types/database';
import {
  formatMinutesToHoursMinutes,
  formatShortDateEs,
  formatTimeInZone,
  getLocalDateParts,
} from '@/lib/time';

export interface OvertimePdfRow {
  entry_date: string;
  entry_type: 'earned' | 'used';
  minutes: number;
  status?: string;
  notes?: string | null;
  created_at?: string | null;
  planned_vs_actual?: string | null;
  voided_at?: string | null;
}

export interface CalendarPdfInfo {
  id: string;
  name: string;
  category: string;
  organization_id?: string | null;
}

export interface EventPdfRow {
  calendar_id: string;
  title: string;
  start_time: string;
  end_time: string;
  notes?: string | null;
}

export interface PersonalNotePdfRow {
  note_date: string;
  category: PersonalNoteCategory;
  note_tag?: PersonalNoteTag | null;
  title: string;
  content?: string | null;
}

const BRAND_BLUE: [number, number, number] = [15, 23, 42];
const SLATE_TEXT: [number, number, number] = [15, 23, 42];
const MUTED_TEXT: [number, number, number] = [100, 116, 139];
const SURFACE_BG: [number, number, number] = [248, 250, 252];

/**
 * Limpia caracteres de control y espacios sobrantes antes de escribir en el PDF.
 */
export function sanitizePdfText(value: string | null | undefined, fallback = '-'): string {
  if (!value) return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

export function formatOvertimeStatusLabel(status: string | undefined): string {
  if (status === 'pending') return 'Pendiente';
  if (status === 'rejected') return 'Rechazada';
  return 'Aprobada';
}

/**
 * Formatea la marca de tiempo de registro en español: "Apuntado el 12 dic a las 23:20".
 */
export function formatLoggedTimestampEs(
  iso: string | null | undefined,
  timeZone = 'Europe/Madrid',
): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  const local = getLocalDateParts(parsed, timeZone);
  const shortDate = formatShortDateEs(local.dateStr);
  const timeStr = formatTimeInZone(iso, timeZone);
  return `Apuntado el ${shortDate} a las ${timeStr}`;
}

export function buildOvertimePdfRows(
  entries: OvertimePdfRow[],
  timeZone = 'Europe/Madrid',
): string[][] {
  return entries.map((entry) => {
    const isEarned = entry.entry_type === 'earned';
    const sign = isEarned ? '+' : '-';
    const detailParts: string[] = [];
    if (entry.notes?.trim()) detailParts.push(entry.notes.trim());
    if (entry.planned_vs_actual?.trim()) detailParts.push(entry.planned_vs_actual.trim());
    const loggedLabel = formatLoggedTimestampEs(entry.created_at, timeZone);
    if (loggedLabel) detailParts.push(loggedLabel);
    const notesText = detailParts.length > 0 ? detailParts.join(' · ') : undefined;
    return [
      entry.entry_date,
      isEarned ? 'Ganadas' : 'Disfrutadas',
      `${sign}${formatMinutesToHoursMinutes(entry.minutes)}`,
      formatOvertimeStatusLabel(entry.status),
      sanitizePdfText(notesText),
    ];
  });
}

export function buildBackupEventRows(
  events: EventPdfRow[],
  calendarMap: Map<string, { name: string }>,
  timeZone: string,
): string[][] {
  return events.map((ev) => {
    const localStart = getLocalDateParts(new Date(ev.start_time), timeZone);
    const startLabel = formatTimeInZone(ev.start_time, timeZone);
    const endLabel = formatTimeInZone(ev.end_time, timeZone);
    const calName = calendarMap.get(ev.calendar_id)?.name ?? 'Calendario';
    return [
      localStart.dateStr,
      `${startLabel} - ${endLabel}`,
      sanitizePdfText(ev.title),
      sanitizePdfText(calName),
      sanitizePdfText(ev.notes),
    ];
  });
}

async function createEnterprisePdf(title: string, subtitle: string) {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Cabecera corporativa superior
  doc.setFillColor(...BRAND_BLUE);
  doc.rect(0, 0, pageWidth, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(sanitizePdfText(title), 14, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const generatedLabel = `Generado el ${new Date().toLocaleDateString('es-ES')} · ${sanitizePdfText(subtitle)}`;
  doc.text(generatedLabel, 14, 19);

  return { doc, autoTable, pageWidth };
}

function addPdfFooters(
  doc: Awaited<ReturnType<typeof createEnterprisePdf>>['doc'],
  footerLabel = 'Daybook · Informe operativo',
) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(sanitizePdfText(footerLabel, 'Daybook · Informe operativo'), 14, pageHeight - 8);
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - 14, pageHeight - 8, { align: 'right' });
  }
}

function getLastTableEndY(doc: unknown, fallbackY: number): number {
  const typed = doc as { lastAutoTable?: { finalY?: number } };
  return typeof typed.lastAutoTable?.finalY === 'number'
    ? typed.lastAutoTable.finalY
    : fallbackY;
}

function drawSummaryBox(
  doc: Awaited<ReturnType<typeof createEnterprisePdf>>['doc'],
  startY: number,
  cards: Array<{ label: string; value: string }>,
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const gap = 3;
  const boxWidth = (pageWidth - marginX * 2 - gap * (cards.length - 1)) / cards.length;

  cards.forEach((card, index) => {
    const x = marginX + index * (boxWidth + gap);
    doc.setFillColor(...SURFACE_BG);
    doc.setDrawColor(223, 225, 230);
    doc.roundedRect(x, startY, boxWidth, 16, 2, 2, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(sanitizePdfText(card.label), x + 3, startY + 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...SLATE_TEXT);
    doc.text(sanitizePdfText(card.value), x + 3, startY + 12.5);
  });

  return startY + 22;
}

/**
 * Formatea una cantidad de días para el PDF conservando medios días (p. ej. 0.5, 21.5).
 */
export function formatHolidayDaysPdf(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Traduce el tipo de registro de vacaciones/festivos a etiqueta legible en español.
 */
export function formatHolidayEntryTypeLabel(entryType: LeaveHolidayEntryType): string {
  if (entryType === 'worked_holiday') return 'Festivo trabajado';
  if (entryType === 'compensated_holiday') return 'Festivo compensado';
  return 'Vacaciones';
}

/**
 * Construye las 6 filas clave del resumen anual de vacaciones y festivos para el PDF.
 */
export function buildHolidaySummaryPdfRows(summary: AnnualHolidaySummary): string[][] {
  return [
    ['Vacaciones asignadas', `${formatHolidayDaysPdf(summary.annualAllowanceDays)} d`],
    ['Vacaciones disfrutadas', `${formatHolidayDaysPdf(summary.vacationUsedDays)} d`],
    ['Vacaciones disponibles', `${formatHolidayDaysPdf(summary.vacationRemainingDays)} d`],
    ['Festivos trabajados', `${formatHolidayDaysPdf(summary.workedHolidayDays)} d`],
    ['Festivos compensados', `${formatHolidayDaysPdf(summary.compensatedHolidayDays)} d`],
    [
      'Festivos pendientes de compensar',
      `${formatHolidayDaysPdf(summary.pendingHolidayCompensationDays)} d`,
    ],
  ];
}

/**
 * Construye las filas de registros de vacaciones y festivos ordenadas por fecha descendente
 * y sanitizadas antes de escribir en el PDF.
 */
export function buildHolidayEntriesPdfRows(
  entries: Array<Pick<LeaveHolidayEntryRow, 'entry_date' | 'entry_type' | 'days' | 'label'>>,
): string[][] {
  return [...entries]
    .filter(
      (entry) =>
        entry.entry_type === 'vacation' ||
        entry.entry_type === 'worked_holiday' ||
        entry.entry_type === 'compensated_holiday',
    )
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
    .map((entry) => [
      sanitizePdfText(entry.entry_date),
      formatHolidayEntryTypeLabel(entry.entry_type),
      `${formatHolidayDaysPdf(entry.days)} d`,
      sanitizePdfText(entry.label),
    ]);
}

/**
 * Formatea el tipo de ausencia en etiqueta neutra sin datos clínicos.
 */
export function formatAbsenceEntryTypeLabel(entryType: string): string {
  return entryType === 'sick_leave' ? 'Baja laboral / médica' : 'Ausencia justificada';
}

/**
 * Construye filas neutras de bajas y ausencias justificadas para PDF,
 * omitiendo el campo libre `label` por privacidad (RGPD Art. 9).
 */
export function buildAbsenceEntriesPdfRows(
  entries: Array<
    Pick<LeaveHolidayEntryRow, 'entry_date' | 'entry_type' | 'days'> & {
      absence_hours?: number | null;
    }
  >,
): string[][] {
  return [...entries]
    .filter(
      (entry) =>
        entry.entry_type === 'sick_leave' || entry.entry_type === 'justified_absence',
    )
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date))
    .map((entry) => [
      sanitizePdfText(entry.entry_date),
      formatAbsenceEntryTypeLabel(entry.entry_type),
      `${formatHolidayDaysPdf(entry.days)} d`,
      entry.absence_hours != null ? `${Number(entry.absence_hours)} h` : 'Según jornada',
    ]);
}

export async function exportOvertimePdf(params: {
  title: string;
  subtitle: string;
  fileName: string;
  entries: OvertimePdfRow[];
  timeZone?: string;
  holidayBalance?: HolidayBalanceLoadResult | null;
  includeAbsencesSummary?: boolean;
}) {
  const { doc, autoTable } = await createEnterprisePdf(params.title, params.subtitle);
  const activeEntries = params.entries.filter((entry) => !entry.voided_at);
  const summary = computeOvertimeSummary(activeEntries);
  const netSign = summary.netMinutes > 0 ? '+' : '';
  const hasValidHolidaySection = Boolean(
    params.holidayBalance &&
      !params.holidayBalance.schemaPending &&
      !params.holidayBalance.error,
  );

  const nextY = drawSummaryBox(doc, 32, [
    { label: 'SALDO NETO', value: `${netSign}${formatMinutesToHoursMinutes(summary.netMinutes)}` },
    { label: 'HORAS GANADAS', value: `+${formatMinutesToHoursMinutes(summary.earnedMinutes)}` },
    { label: 'DISFRUTADAS', value: `-${formatMinutesToHoursMinutes(summary.usedMinutes)}` },
    { label: 'REGISTROS', value: String(activeEntries.length) },
  ]);

  const overtimeBody =
    activeEntries.length === 0 && hasValidHolidaySection
      ? [['-', '-', '0h 00m', '-', 'Sin registros de horas extras']]
      : buildOvertimePdfRows(activeEntries, params.timeZone ?? 'Europe/Madrid');

  autoTable(doc, {
    startY: nextY,
    head: [['Fecha', 'Tipo', 'Duración', 'Estado', 'Notas y registro']],
    body: overtimeBody,
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.5, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  if (hasValidHolidaySection && params.holidayBalance) {
    const holidaySummary = params.holidayBalance.summary;
    let holidaySectionY = getLastTableEndY(doc, nextY + 18) + 10;
    const pageHeight = doc.internal.pageSize.getHeight();
    if (holidaySectionY > pageHeight - 58) {
      doc.addPage();
      holidaySectionY = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...SLATE_TEXT);
    doc.text(`Vacaciones y festivos (${holidaySummary.year})`, 14, holidaySectionY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(
      'Resumen anual independiente · No se suma ni convierte a horas extras',
      14,
      holidaySectionY + 4.5,
    );

    const afterHolidayBoxY = drawSummaryBox(doc, holidaySectionY + 8, [
      {
        label: 'VAC. DISPONIBLES',
        value: `${formatHolidayDaysPdf(holidaySummary.vacationRemainingDays)} d`,
      },
      {
        label: 'VAC. USADAS / ASIG.',
        value: `${formatHolidayDaysPdf(holidaySummary.vacationUsedDays)} / ${formatHolidayDaysPdf(holidaySummary.annualAllowanceDays)} d`,
      },
      {
        label: 'FEST. TRABAJADOS',
        value: `${formatHolidayDaysPdf(holidaySummary.workedHolidayDays)} d`,
      },
      {
        label: 'FEST. PENDIENTES',
        value: `${formatHolidayDaysPdf(holidaySummary.pendingHolidayCompensationDays)} d`,
      },
    ]);

    const holidayRows = buildHolidayEntriesPdfRows(params.holidayBalance.entries);
    autoTable(doc, {
      startY: afterHolidayBoxY,
      head: [['Fecha', 'Tipo', 'Días', 'Nota']],
      body:
        holidayRows.length > 0
          ? holidayRows
          : [['-', '-', '-', `Sin registros de vacaciones o festivos en ${holidaySummary.year}`]],
      theme: 'striped',
      headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
      bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
      alternateRowStyles: { fillColor: SURFACE_BG },
      styles: { cellPadding: 2.5, overflow: 'linebreak' },
      margin: { left: 14, right: 14, bottom: 16 },
    });

    if (params.includeAbsencesSummary) {
      const absenceRows = buildAbsenceEntriesPdfRows(params.holidayBalance.entries);
      if (absenceRows.length > 0) {
        const lastTable = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
        let absY = (lastTable?.finalY ?? 80) + 10;
        if (absY > doc.internal.pageSize.getHeight() - 45) {
          doc.addPage();
          absY = 20;
        }
        doc.setFontSize(11);
        doc.setTextColor(...SLATE_TEXT);
        doc.text('Bajas y ausencias justificadas', 14, absY);
        autoTable(doc, {
          startY: absY + 4,
          head: [['Fecha', 'Tipo', 'Días', 'Horas']],
          body: absenceRows,
          theme: 'striped',
          headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
          bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
          alternateRowStyles: { fillColor: SURFACE_BG },
          styles: { cellPadding: 2.5, overflow: 'linebreak' },
          margin: { left: 14, right: 14, bottom: 16 },
        });
      }
    }
  }

  addPdfFooters(doc);
  doc.save(params.fileName);
}

export async function exportDashboardSummaryPdf(params: {
  dateStr: string;
  timeZone: string;
  userEmail: string;
  todayEvents: EventPdfRow[];
  calendars: CalendarPdfInfo[];
  netMinutes: number;
  earnedMinutes: number;
  usedMinutes: number;
}) {
  const { doc, autoTable } = await createEnterprisePdf(
    'Daybook · Parte Diario de Operaciones',
    `${params.dateStr} · ${params.userEmail}`,
  );

  const calendarMap = new Map(params.calendars.map((c) => [c.id, { name: c.name }]));
  const plannedMinutes = params.todayEvents.reduce((total, ev) => {
    const startMs = new Date(ev.start_time).getTime();
    const endMs = new Date(ev.end_time).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return total;
    return total + Math.round((endMs - startMs) / 60000);
  }, 0);

  const netSign = params.netMinutes > 0 ? '+' : '';
  const nextY = drawSummaryBox(doc, 32, [
    { label: 'TURNOS HOY', value: String(params.todayEvents.length) },
    { label: 'COBERTURA HOY', value: formatMinutesToHoursMinutes(plannedMinutes) },
    { label: 'BOLSA NETA', value: `${netSign}${formatMinutesToHoursMinutes(params.netMinutes)}` },
    {
      label: 'GANADAS / USADAS',
      value: `+${formatMinutesToHoursMinutes(params.earnedMinutes)} / -${formatMinutesToHoursMinutes(params.usedMinutes)}`,
    },
  ]);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SLATE_TEXT);
  doc.text('Turnos programados para hoy', 14, nextY + 2);

  const eventRows = buildBackupEventRows(params.todayEvents, calendarMap, params.timeZone);
  autoTable(doc, {
    startY: nextY + 6,
    head: [['Fecha', 'Horario', 'Turno / Actividad', 'Calendario', 'Notas']],
    body: eventRows.length > 0 ? eventRows : [[params.dateStr, '-', 'Sin turnos programados', '-', '-']],
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.5, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  addPdfFooters(doc);
  doc.save(`daybook-resumen-${params.dateStr}.pdf`);
}

export async function exportFullBackupPdf(params: {
  userEmail: string;
  timeZone: string;
  calendars: CalendarPdfInfo[];
  events: EventPdfRow[];
  overtimeEntries: OvertimePdfRow[];
  fileName: string;
}) {
  const { doc, autoTable } = await createEnterprisePdf(
    'Daybook · Informe Completo de Datos',
    `${params.userEmail} (${params.timeZone})`,
  );

  const calendarMap = new Map(params.calendars.map((c) => [c.id, { name: c.name }]));
  const summary = computeOvertimeSummary(params.overtimeEntries);
  const netSign = summary.netMinutes > 0 ? '+' : '';

  const afterCardsY = drawSummaryBox(doc, 32, [
    { label: 'CALENDARIOS', value: String(params.calendars.length) },
    { label: 'TURNOS / EVENTOS', value: String(params.events.length) },
    { label: 'APUNTES HORAS', value: String(params.overtimeEntries.length) },
    { label: 'SALDO NETO', value: `${netSign}${formatMinutesToHoursMinutes(summary.netMinutes)}` },
  ]);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SLATE_TEXT);
  doc.text('1. Calendarios configurados', 14, afterCardsY + 2);

  autoTable(doc, {
    startY: afterCardsY + 5,
    head: [['Nombre', 'Categoría', 'Ámbito']],
    body:
      params.calendars.length > 0
        ? params.calendars.map((c) => [
            sanitizePdfText(c.name),
            c.category === 'work' ? 'Operaciones' : c.category === 'boxing' ? 'Actividad' : 'General',
            c.organization_id ? 'Empresa' : 'Personal',
          ])
        : [['Sin calendarios', '-', '-']],
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  const afterCalY = getLastTableEndY(doc, afterCardsY + 20) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SLATE_TEXT);
  doc.text('2. Turnos y eventos', 14, afterCalY);

  const eventRows = buildBackupEventRows(params.events, calendarMap, params.timeZone);
  autoTable(doc, {
    startY: afterCalY + 3,
    head: [['Fecha', 'Horario', 'Título', 'Calendario', 'Notas']],
    body: eventRows.length > 0 ? eventRows : [['-', '-', 'Sin eventos registrados', '-', '-']],
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.3, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  const afterEventsY = getLastTableEndY(doc, afterCalY + 20) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...SLATE_TEXT);
  doc.text('3. Bolsa de horas extras', 14, afterEventsY);

  const overtimeRows = buildOvertimePdfRows(params.overtimeEntries);
  autoTable(doc, {
    startY: afterEventsY + 3,
    head: [['Fecha', 'Tipo', 'Duración', 'Estado', 'Notas']],
    body: overtimeRows.length > 0 ? overtimeRows : [['-', '-', 'Sin apuntes de horas', '-', '-']],
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.3, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  addPdfFooters(doc);
  doc.save(params.fileName);
}

export async function exportPayrollMonthlyPdf(params: {
  meta: PayrollExportMeta;
  rows: MonthlyPayrollRow[];
  fileName: string;
}) {
  const { meta, rows, fileName } = params;
  const sealSubtitle = `Emitido el ${meta.issuedAtLabel} por ${meta.issuerName} (${meta.issuerRoleLabel}) · Excluye registros anulados`;
  const { doc, autoTable } = await createEnterprisePdf(
    `${meta.organizationName} · Informe para Gestoría (${meta.monthLabel})`,
    sealSubtitle,
  );

  const totalPlanned = rows.reduce((sum, row) => sum + row.plannedMinutes, 0);
  const totalClocked = rows.reduce((sum, row) => sum + row.clockedMinutes, 0);
  const totalApprovedEarned = rows.reduce((sum, row) => sum + row.approvedEarnedMinutes, 0);
  const totalNet = rows.reduce((sum, row) => sum + row.netApprovedMinutes, 0);
  const netSign = totalNet > 0 ? '+' : totalNet < 0 ? '-' : '';

  const nextY = drawSummaryBox(doc, 32, [
    { label: 'PLANIFICADAS', value: formatMinutesToHoursMinutes(totalPlanned) },
    { label: 'FICHADAS', value: formatMinutesToHoursMinutes(totalClocked) },
    { label: 'EXTRAS APROBADAS', value: `+${formatMinutesToHoursMinutes(totalApprovedEarned)}` },
    { label: 'SALDO NETO', value: `${netSign}${formatMinutesToHoursMinutes(Math.abs(totalNet))}` },
  ]);

  const tableBody =
    rows.length > 0
      ? rows.map((row) => {
          const rowNetSign = row.netApprovedMinutes > 0 ? '+' : row.netApprovedMinutes < 0 ? '-' : '';
          return [
            sanitizePdfText(row.fullName),
            sanitizePdfText(row.departmentName),
            formatMinutesToHoursMinutes(row.plannedMinutes),
            formatMinutesToHoursMinutes(row.clockedMinutes),
            `+${formatMinutesToHoursMinutes(row.approvedEarnedMinutes)}`,
            `-${formatMinutesToHoursMinutes(row.approvedUsedMinutes)}`,
            `${rowNetSign}${formatMinutesToHoursMinutes(Math.abs(row.netApprovedMinutes))}`,
          ];
        })
      : [['Sin datos para el periodo seleccionado', '-', '-', '-', '-', '-', '-']];

  autoTable(doc, {
    startY: nextY,
    head: [['Empleado', 'Departamento', 'Planif.', 'Fichadas', 'Extras', 'Disfr.', 'Neto']],
    body: tableBody,
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 8.5 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.5, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 18 },
  });

  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(sanitizePdfText(sealSubtitle), 14, pageHeight - 8);
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - 14, pageHeight - 8, { align: 'right' });
  }

  doc.save(fileName);
}

/**
 * Construye las filas de la bitácora privada ordenadas por fecha descendente y sanitizadas para PDF.
 */
export function buildPersonalNotesPdfRows(
  notes: PersonalNotePdfRow[],
  options?: { includeTagColumn?: boolean },
): string[][] {
  const includeTagColumn = options?.includeTagColumn ?? false;
  return [...notes]
    .sort((a, b) => b.note_date.localeCompare(a.note_date))
    .map((note) => {
      const categoryLabel = PERSONAL_NOTE_CATEGORY_LABELS[note.category] ?? 'Nota del día';
      if (includeTagColumn) {
        const tagLabel = PERSONAL_NOTE_TAG_LABELS[note.note_tag ?? 'general'] ?? 'General';
        return [
          note.note_date,
          categoryLabel,
          tagLabel,
          sanitizePdfText(note.title),
          sanitizePdfText(note.content),
        ];
      }
      return [
        note.note_date,
        categoryLabel,
        sanitizePdfText(note.title),
        sanitizePdfText(note.content),
      ];
    });
}

/**
 * Exporta la bitácora privada personal en PDF con cabecera neutra (sin email ni datos de empresa).
 */
export function buildMedicationAdherencePdfRows(summary: MedicationAdherenceSummary): string[][] {
  return summary.items.map((item) => {
    const statusLabel = item.active ? 'Activa' : 'Pausada';
    const slotsLabel = item.active
      ? `${item.takenSlots}/${item.scheduledSlots}`
      : `${item.takenSlots} reg.`;
    const pctLabel =
      item.adherencePct !== null
        ? `${item.adherencePct}%`
        : item.active
          ? 'Sin pauta'
          : 'Histórico';
    return [
      sanitizePdfText(item.name),
      sanitizePdfText(item.dosage),
      statusLabel,
      slotsLabel,
      pctLabel,
    ];
  });
}

export async function exportPersonalNotesPdf(params: {
  notes: PersonalNotePdfRow[];
  fileName: string;
  adherenceSummary?: MedicationAdherenceSummary;
  filterSummaryLabel?: string;
}) {
  const subtitle = params.filterSummaryLabel
    ? `Documento confidencial de uso personal · ${sanitizePdfText(params.filterSummaryLabel)}`
    : 'Documento confidencial de uso personal';

  const { doc, autoTable } = await createEnterprisePdf(
    'Daybook · Bitácora Privada Personal',
    subtitle,
  );

  const counts: Record<PersonalNoteCategory, number> = {
    appointment: 0,
    symptom: 0,
    reminder: 0,
    note: 0,
  };
  for (const item of params.notes) {
    counts[item.category] = (counts[item.category] ?? 0) + 1;
  }

  const nextY = drawSummaryBox(doc, 32, [
    { label: 'CITAS MÉDICAS', value: String(counts.appointment) },
    { label: 'SÍNTOMAS / ESTADO', value: String(counts.symptom) },
    { label: 'RECORDATORIOS', value: String(counts.reminder) },
    { label: 'NOTAS DEL DÍA', value: String(counts.note) },
  ]);

  let tableStartY = nextY;

  if (params.adherenceSummary) {
    const summary = params.adherenceSummary;
    const adherenceRows = buildMedicationAdherencePdfRows(summary);
    const overallLabel =
      summary.overallPct !== null
        ? `Global: ${summary.overallPct}% (${summary.totalTaken}/${summary.totalScheduled} tomas)`
        : 'Sin pautas activas';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...SLATE_TEXT);
    doc.text('Adherencia de medicación (últimos 7 días)', 14, tableStartY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED_TEXT);
    doc.text(
      `${formatShortDateEs(summary.startDateStr)} - ${formatShortDateEs(summary.endDateStr)} · ${overallLabel}`,
      14,
      tableStartY + 4.5,
    );

    autoTable(doc, {
      startY: tableStartY + 7,
      head: [['Medicación', 'Dosis', 'Estado', 'Tomas (7d)', 'Adherencia']],
      body:
        adherenceRows.length > 0
          ? adherenceRows
          : [['Sin medicación registrada en este periodo', '-', '-', '-', '-']],
      theme: 'striped',
      headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
      bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
      alternateRowStyles: { fillColor: SURFACE_BG },
      styles: { cellPadding: 2.5, overflow: 'linebreak' },
      margin: { left: 14, right: 14, bottom: 16 },
    });

    tableStartY = getLastTableEndY(doc, tableStartY + 20) + 9;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...SLATE_TEXT);
    doc.text('Bitácora de salud, citas y notas', 14, tableStartY);
    tableStartY += 3;
  }

  const rows = buildPersonalNotesPdfRows(params.notes, { includeTagColumn: true });

  autoTable(doc, {
    startY: tableStartY,
    head: [['Fecha', 'Tipo', 'Etiqueta', 'Título', 'Detalle']],
    body: rows.length > 0 ? rows : [['-', '-', '-', 'Sin apuntes registrados', '-']],
    theme: 'striped',
    headStyles: { fillColor: SLATE_TEXT, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.5, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 16 },
  });

  addPdfFooters(doc, 'Documento confidencial de uso personal');
  doc.save(params.fileName);
}

/**
 * Filtra eventos para copias de seguridad dejando solo los pertenecientes a calendarios
 * activos (no en papelera) y, si se indica `ownerUserId`, propios del usuario.
 */
export function filterActiveBackupEvents<T extends { calendar_id: string; user_id?: string | null }>(
  events: T[],
  activeCalendarIds: ReadonlySet<string>,
  ownerUserId?: string,
): T[] {
  return events.filter((ev) => {
    if (!activeCalendarIds.has(ev.calendar_id)) return false;
    if (ownerUserId && ev.user_id && ev.user_id !== ownerUserId) return false;
    return true;
  });
}

export interface TimesheetPdfEntry {
  id: string;
  clock_in: string;
  clock_out: string | null;
  worked_minutes: number | null;
  break_minutes_accumulated?: number | null;
  overtime_generated_minutes?: number | null;
  status?: string;
}

export interface TimesheetPdfSummary {
  totalDays: number;
  totalWorkedMinutes: number;
  totalBreakMinutes: number;
  totalOvertimeMinutes: number;
  openCount: number;
}

/**
 * Resume totales de fichajes para la hoja mensual de registro horario.
 */
export function summarizeTimesheetEntries(
  entries: TimesheetPdfEntry[],
  timeZone = 'Europe/Madrid',
): TimesheetPdfSummary {
  const days = new Set<string>();
  let totalWorkedMinutes = 0;
  let totalBreakMinutes = 0;
  let totalOvertimeMinutes = 0;
  let openCount = 0;

  for (const entry of entries) {
    const localDate = getLocalDateParts(new Date(entry.clock_in), timeZone).dateStr;
    days.add(localDate);
    totalWorkedMinutes += entry.worked_minutes ?? 0;
    totalBreakMinutes += entry.break_minutes_accumulated ?? 0;
    totalOvertimeMinutes += entry.overtime_generated_minutes ?? 0;
    if (entry.clock_out === null) openCount += 1;
  }

  return {
    totalDays: days.size,
    totalWorkedMinutes,
    totalBreakMinutes,
    totalOvertimeMinutes,
    openCount,
  };
}

/**
 * Construye las filas tabulares del registro horario mensual ordenadas cronológicamente.
 */
export function buildMonthlyTimesheetPdfRows(params: {
  entries: TimesheetPdfEntry[];
  timeZone?: string;
}): string[][] {
  const timeZone = params.timeZone ?? 'Europe/Madrid';
  const sorted = [...params.entries].sort(
    (a, b) => new Date(a.clock_in).getTime() - new Date(b.clock_in).getTime(),
  );

  return sorted.map((entry) => {
    const dateStr = getLocalDateParts(new Date(entry.clock_in), timeZone).dateStr;
    const shortDate = formatShortDateEs(dateStr);
    const inTime = formatTimeInZone(entry.clock_in, timeZone);
    const outTime = entry.clock_out ? formatTimeInZone(entry.clock_out, timeZone) : 'Abierto';
    const breakMin = entry.break_minutes_accumulated ?? 0;
    const breakLabel = `${breakMin}m`;
    const workedLabel =
      entry.worked_minutes !== null && entry.worked_minutes !== undefined
        ? formatMinutesToHoursMinutes(entry.worked_minutes)
        : '-';
    const extraMin = entry.overtime_generated_minutes ?? 0;
    const extraSuffix = extraMin > 0 ? ` · +${extraMin}m` : '';
    const statusLabel =
      entry.clock_out === null
        ? 'En curso'
        : entry.status === 'adjusted'
          ? `Ajustado${extraSuffix}`
          : `Cerrado${extraSuffix}`;

    return [
      sanitizePdfText(shortDate),
      sanitizePdfText(inTime),
      sanitizePdfText(outTime),
      sanitizePdfText(breakLabel),
      sanitizePdfText(workedLabel),
      sanitizePdfText(statusLabel),
    ];
  });
}

/**
 * Exporta la hoja mensual de registro horario lista para firmar (art. 34.9 ET / RDL 8/2019).
 */
export async function exportMonthlyTimesheetPdf(params: {
  title?: string;
  organizationName?: string | null;
  workerLabel: string;
  periodLabel: string;
  entries: TimesheetPdfEntry[];
  timeZone?: string;
  fileName: string;
}): Promise<void> {
  const timeZone = params.timeZone ?? 'Europe/Madrid';
  const subtitleParts = [
    'Registro diario de jornada (art. 34.9 ET / RDL 8/2019)',
    params.organizationName ? sanitizePdfText(params.organizationName) : null,
    sanitizePdfText(params.workerLabel),
    sanitizePdfText(params.periodLabel),
  ].filter(Boolean);
  const { doc, autoTable } = await createEnterprisePdf(
    params.title ?? 'Registro horario mensual',
    subtitleParts.join(' · '),
  );

  const summary = summarizeTimesheetEntries(params.entries, timeZone);
  let y = drawSummaryBox(doc, 46, [
    { label: 'DÍAS FICHADOS', value: String(summary.totalDays) },
    { label: 'TOTAL NETO', value: formatMinutesToHoursMinutes(summary.totalWorkedMinutes) },
    { label: 'PAUSAS ACUM.', value: `${summary.totalBreakMinutes}m` },
    { label: 'HORAS EXTRAS', value: formatMinutesToHoursMinutes(summary.totalOvertimeMinutes) },
  ]);

  const rows = buildMonthlyTimesheetPdfRows({ entries: params.entries, timeZone });
  autoTable(doc, {
    startY: y + 4,
    head: [['Fecha', 'Entrada', 'Salida', 'Pausa', 'Total neto', 'Estado / Extra']],
    body: rows.length > 0 ? rows : [['Sin fichajes en el periodo', '-', '-', '-', '-', '-']],
    headStyles: { fillColor: BRAND_BLUE, textColor: 255, fontSize: 9 },
    bodyStyles: { textColor: SLATE_TEXT, fontSize: 8.5 },
    alternateRowStyles: { fillColor: SURFACE_BG },
    styles: { cellPadding: 2.5, overflow: 'linebreak' },
    margin: { left: 14, right: 14, bottom: 20 },
  });

  y = getLastTableEndY(doc, y + 20) + 12;
  const pageHeight = doc.internal.pageSize.getHeight();
  if (y > pageHeight - 52) {
    doc.addPage();
    y = 24;
  }

  doc.setDrawColor(148, 163, 184);
  doc.setFontSize(9);
  doc.setTextColor(...SLATE_TEXT);
  doc.text('Lugar y fecha: ___________________________________________', 14, y);

  const boxY = y + 8;
  doc.rect(14, boxY, 85, 28);
  doc.text('Firma de la empresa / representante', 18, boxY + 6);

  doc.rect(110, boxY, 85, 28);
  doc.text('Firma del trabajador/a', 114, boxY + 6);

  addPdfFooters(doc, 'Registro diario de jornada · Daybook');
  doc.save(params.fileName);
}