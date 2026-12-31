import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  DailyShiftCoverage,
  WeeklyMatrixRow,
} from '@/lib/services/scheduleService';
import { formatWeeklyContractProgress } from '@/lib/services/schedule/matrixAndComparison';
import { formatShortDateEs, formatTimeInZone } from '@/lib/time';

export interface WeeklyMatrixExportParams {
  organizationName: string;
  weekStartDate: string;
  weekDates: string[];
  rows: WeeklyMatrixRow[];
  coverage: DailyShiftCoverage[];
  timeZone: string;
  contractHoursByUserId?: Record<string, number>;
}

export interface WeeklyMatrixExportData {
  headers: string[];
  bodyRows: string[][];
  coverageRow: string[];
}

function sanitizePdfText(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
}

function formatDayHeader(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(dt);
  return `${weekday.replace('.', '')} ${String(d).padStart(2, '0')}`;
}

/**
 * Construye la estructura tabular compartida por las exportaciones PDF y PNG
 * del cuadrante semanal.
 */
export function buildWeeklyMatrixExportRows(
  params: Pick<
    WeeklyMatrixExportParams,
    'weekDates' | 'rows' | 'coverage' | 'timeZone' | 'contractHoursByUserId'
  >,
): WeeklyMatrixExportData {
  const { weekDates, rows, coverage, timeZone, contractHoursByUserId } = params;
  const headers = ['Empleado', ...weekDates.map(formatDayHeader), 'Total / Contrato'];

  const bodyRows = rows.map((row) => {
    const cells = weekDates.map((dateStr) => {
      const block = row.days[dateStr];
      if (!block || block.segments.length === 0) return 'Libre';
      return block.segments
        .map(
          (seg) =>
            `${formatTimeInZone(seg.start_time, timeZone)}-${formatTimeInZone(seg.end_time, timeZone)}`,
        )
        .join(' / ');
    });
    const contractHours = row.employee.user_id
      ? contractHoursByUserId?.[row.employee.user_id]
      : undefined;
    const progress = formatWeeklyContractProgress(row.totalMinutes, contractHours);
    return [row.employee.full_name, ...cells, progress.label];
  });

  const totalAssignments = coverage.reduce((sum, item) => sum + item.totalCount, 0);
  const coverageRow = [
    'Cobertura (M / N)',
    ...coverage.map((item) => `M:${item.middayCount} · N:${item.nightCount}`),
    `${totalAssignments} turnos`,
  ];

  return { headers, bodyRows, coverageRow };
}

/**
 * Exporta el cuadrante semanal a PDF apaisado (A4) con tabla de turnos y cobertura.
 */
export function exportWeeklyMatrixPdf(params: WeeklyMatrixExportParams): void {
  const doc = new jsPDF({ orientation: 'landscape', format: 'a4' });
  const { headers, bodyRows, coverageRow } = buildWeeklyMatrixExportRows(params);
  const weekEndDate = params.weekDates[params.weekDates.length - 1] ?? params.weekStartDate;

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(`Cuadrante semanal · ${params.organizationName}`), 14, 16);

  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(
    sanitizePdfText(
      `Semana del ${formatShortDateEs(params.weekStartDate)} al ${formatShortDateEs(weekEndDate)}`,
    ),
    14,
    22,
  );

  autoTable(doc, {
    startY: 27,
    head: [headers],
    body: [...bodyRows, coverageRow],
    styles: {
      fontSize: 8,
      cellPadding: 2.5,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.row.index === bodyRows.length) {
        hookData.cell.styles.fillColor = [241, 245, 249];
        hookData.cell.styles.fontStyle = 'bold';
      }
    },
    margin: { left: 14, right: 14 },
  });

  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    sanitizePdfText(`Generado el ${new Date().toLocaleDateString('es-ES')} · Daybook`),
    14,
    pageHeight - 8,
  );

  doc.save(`cuadrante-${params.weekStartDate}.pdf`);
}

/**
 * Exporta el cuadrante semanal a PNG de alta densidad sobre Canvas nativo
 * para compartirlo fácilmente por mensajería.
 */
export function exportWeeklyMatrixPng(params: WeeklyMatrixExportParams): void {
  const { headers, bodyRows, coverageRow } = buildWeeklyMatrixExportRows(params);
  const allRows = [...bodyRows, coverageRow];
  const weekEndDate = params.weekDates[params.weekDates.length - 1] ?? params.weekStartDate;

  const scale = 2;
  const padding = 24;
  const nameColWidth = 170;
  const dayColWidth = 112;
  const totalColWidth = 120;
  const rowHeight = 34;
  const headerHeight = 34;
  const titleHeight = 52;

  const width =
    padding * 2 + nameColWidth + params.weekDates.length * dayColWidth + totalColWidth;
  const height = padding * 2 + titleHeight + headerHeight + allRows.length * rowHeight + 24;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText(`Cuadrante semanal · ${params.organizationName}`, padding, padding + 18);

  ctx.fillStyle = '#475569';
  ctx.font = '12px sans-serif';
  ctx.fillText(
    `Semana del ${formatShortDateEs(params.weekStartDate)} al ${formatShortDateEs(weekEndDate)}`,
    padding,
    padding + 38,
  );

  const tableTop = padding + titleHeight;
  const colWidths = [
    nameColWidth,
    ...params.weekDates.map(() => dayColWidth),
    totalColWidth,
  ];

  const drawRow = (
    cells: string[],
    y: number,
    h: number,
    bg: string,
    fg: string,
    bold: boolean,
  ) => {
    ctx.fillStyle = bg;
    ctx.fillRect(padding, y, width - padding * 2, h);
    ctx.strokeStyle = '#E2E8F0';
    ctx.strokeRect(padding, y, width - padding * 2, h);

    let x = padding;
    ctx.fillStyle = fg;
    ctx.font = `${bold ? 'bold ' : ''}11px sans-serif`;
    cells.forEach((text, idx) => {
      const colW = colWidths[idx] ?? dayColWidth;
      ctx.fillText(text.slice(0, 22), x + 8, y + h / 2 + 4);
      x += colW;
    });
  };

  drawRow(headers, tableTop, headerHeight, '#1E3A8A', '#FFFFFF', true);
  allRows.forEach((rowCells, idx) => {
    const isCoverage = idx === allRows.length - 1;
    const y = tableTop + headerHeight + idx * rowHeight;
    drawRow(
      rowCells,
      y,
      rowHeight,
      isCoverage ? '#F1F5F9' : idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC',
      '#0F172A',
      isCoverage,
    );
  });

  const link = document.createElement('a');
  link.download = `cuadrante-${params.weekStartDate}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
