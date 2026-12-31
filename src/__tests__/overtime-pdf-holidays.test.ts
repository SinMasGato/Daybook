import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  buildHolidayEntriesPdfRows,
  buildHolidaySummaryPdfRows,
  exportOvertimePdf,
  formatHolidayDaysPdf,
  formatHolidayEntryTypeLabel,
} from '@/lib/export/pdfReport';
import type { HolidayBalanceLoadResult } from '@/lib/services/holidayBalanceService';

const pdfTextCalls: string[] = [];
const autoTableCalls: Array<Record<string, unknown>> = [];
const saveCalls: string[] = [];

vi.mock('jspdf', () => {
  return {
    jsPDF: class MockJsPdf {
      internal = {
        pageSize: {
          getWidth: () => 210,
          getHeight: () => 297,
        },
      };
      lastAutoTable?: { finalY?: number };

      setFillColor() {}
      setDrawColor() {}
      setTextColor() {}
      setFont() {}
      setFontSize() {}
      rect() {}
      roundedRect() {}
      addPage() {}
      setPage() {}
      getNumberOfPages() {
        return 1;
      }
      text(content: string | string[]) {
        if (Array.isArray(content)) {
          pdfTextCalls.push(...content);
        } else {
          pdfTextCalls.push(content);
        }
      }
      save(fileName: string) {
        saveCalls.push(fileName);
      }
    },
  };
});

vi.mock('jspdf-autotable', () => {
  return {
    default: (doc: { lastAutoTable?: { finalY?: number } }, options: Record<string, unknown>) => {
      autoTableCalls.push(options);
      const startY = typeof options.startY === 'number' ? options.startY : 54;
      doc.lastAutoTable = { finalY: startY + 25 };
    },
  };
});

function buildValidHolidayBalance(
  overrides?: Partial<HolidayBalanceLoadResult>,
): HolidayBalanceLoadResult {
  return {
    schemaPending: false,
    error: null,
    summary: {
      year: 2026,
      annualAllowanceDays: 22,
      vacationUsedDays: 5.5,
      vacationRemainingDays: 16.5,
      workedHolidayDays: 2,
      compensatedHolidayDays: 1,
      pendingHolidayCompensationDays: 1,
      sickLeaveDays: 0,
      justifiedAbsenceDays: 0,
    },
    entries: [
      {
        id: 'h-1',
        user_id: 'u-1',
        entry_date: '2026-08-10',
        entry_type: 'vacation',
        days: 0.5,
        label: 'Media\njornada\tverano',
        absence_hours: null,
        range_group_id: null,
        created_at: '2026-08-01T10:00:00.000Z',
        updated_at: '2026-08-01T10:00:00.000Z',
      },
      {
        id: 'h-2',
        user_id: 'u-1',
        entry_date: '2026-12-25',
        entry_type: 'worked_holiday',
        days: 1,
        label: null,
        absence_hours: null,
        range_group_id: null,
        created_at: '2026-12-25T10:00:00.000Z',
        updated_at: '2026-12-25T10:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

describe('helpers y exportación PDF de vacaciones y festivos', () => {
  beforeEach(() => {
    pdfTextCalls.length = 0;
    autoTableCalls.length = 0;
    saveCalls.length = 0;
  });

  it('formatea días enteros, medios días y valores no finitos', () => {
    expect(formatHolidayDaysPdf(22)).toBe('22');
    expect(formatHolidayDaysPdf(0)).toBe('0');
    expect(formatHolidayDaysPdf(0.5)).toBe('0.5');
    expect(formatHolidayDaysPdf(21.5)).toBe('21.5');
    expect(formatHolidayDaysPdf(Number.NaN)).toBe('0');
  });

  it('traduce exactamente las etiquetas de tipo de registro', () => {
    expect(formatHolidayEntryTypeLabel('vacation')).toBe('Vacaciones');
    expect(formatHolidayEntryTypeLabel('worked_holiday')).toBe('Festivo trabajado');
    expect(formatHolidayEntryTypeLabel('compensated_holiday')).toBe('Festivo compensado');
  });

  it('construye las 6 filas del resumen anual sin mezclar minutos de horas extras', () => {
    const rows = buildHolidaySummaryPdfRows(buildValidHolidayBalance().summary);
    expect(rows).toEqual([
      ['Vacaciones asignadas', '22 d'],
      ['Vacaciones disfrutadas', '5.5 d'],
      ['Vacaciones disponibles', '16.5 d'],
      ['Festivos trabajados', '2 d'],
      ['Festivos compensados', '1 d'],
      ['Festivos pendientes de compensar', '1 d'],
    ]);
  });

  it('ordena descendentemente por fecha, sanitiza notas y conserva medios días', () => {
    const rows = buildHolidayEntriesPdfRows(buildValidHolidayBalance().entries);
    expect(rows).toEqual([
      ['2026-12-25', 'Festivo trabajado', '1 d', '-'],
      ['2026-08-10', 'Vacaciones', '0.5 d', 'Media jornada verano'],
    ]);
  });

  it('mantiene retrocompatibilidad sin holidayBalance y no añade sección de vacaciones', async () => {
    await exportOvertimePdf({
      title: 'Daybook · Informe de Horas Extras',
      subtitle: 'Equipo',
      fileName: 'equipo.pdf',
      entries: [
        {
          entry_date: '2026-12-01',
          entry_type: 'earned',
          minutes: 60,
          status: 'approved',
          notes: 'Cierre',
        },
      ],
    });

    expect(autoTableCalls).toHaveLength(1);
    expect(pdfTextCalls.some((text) => text.includes('Vacaciones y festivos'))).toBe(false);
    expect(saveCalls).toEqual(['equipo.pdf']);
  });

  it('omite la sección y los 22 días por defecto cuando schemaPending es true', async () => {
    await exportOvertimePdf({
      title: 'Daybook · Informe de Horas Extras',
      subtitle: 'Personal',
      fileName: 'pending.pdf',
      entries: [
        {
          entry_date: '2026-12-01',
          entry_type: 'earned',
          minutes: 90,
          status: 'approved',
        },
      ],
      holidayBalance: buildValidHolidayBalance({
        schemaPending: true,
        entries: [],
      }),
    });

    expect(autoTableCalls).toHaveLength(1);
    expect(pdfTextCalls.some((text) => text.includes('Vacaciones y festivos'))).toBe(false);
    expect(pdfTextCalls.some((text) => text.includes('22'))).toBe(false);
  });

  it('incluye la sección anual aunque no haya horas extras registradas', async () => {
    await exportOvertimePdf({
      title: 'Daybook · Informe de Horas Extras',
      subtitle: 'Personal',
      fileName: 'solo-vacaciones.pdf',
      entries: [],
      holidayBalance: buildValidHolidayBalance(),
    });

    expect(autoTableCalls).toHaveLength(2);
    expect(autoTableCalls[0]?.body).toEqual([
      ['-', '-', '0h 00m', '-', 'Sin registros de horas extras'],
    ]);
    expect(pdfTextCalls.some((text) => text === 'Vacaciones y festivos (2026)')).toBe(true);
    expect(
      pdfTextCalls.some((text) =>
        text.includes('Resumen anual independiente · No se suma ni convierte a horas extras'),
      ),
    ).toBe(true);
    expect(saveCalls).toEqual(['solo-vacaciones.pdf']);
  });
});
