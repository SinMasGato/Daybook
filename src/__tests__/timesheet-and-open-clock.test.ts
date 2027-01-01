import { describe, expect, it } from 'vitest';
import {
  buildMonthlyTimesheetPdfRows,
  summarizeTimesheetEntries,
  type TimesheetPdfEntry,
} from '@/lib/export/pdfReport';
import {
  buildOpenClockReminderPayload,
  isOpenClockEntryOverdue,
  OPEN_CLOCK_FREE_SHIFT_MS,
  OPEN_CLOCK_GRACE_MS,
} from '@/lib/cron/reminders';

describe('Hoja mensual de registro horario (PDF)', () => {
  it('resume totales de días, neto, pausas, extras y fichajes abiertos', () => {
    const entries: TimesheetPdfEntry[] = [
      {
        id: 'c1',
        clock_in: '2026-12-01T08:00:00.000Z',
        clock_out: '2026-12-01T16:30:00.000Z',
        worked_minutes: 480,
        break_minutes_accumulated: 30,
        overtime_generated_minutes: 30,
        status: 'closed',
      },
      {
        id: 'c2',
        clock_in: '2026-12-02T09:00:00.000Z',
        clock_out: null,
        worked_minutes: null,
        break_minutes_accumulated: 0,
        overtime_generated_minutes: 0,
        status: 'open',
      },
    ];

    expect(summarizeTimesheetEntries(entries, 'Europe/Madrid')).toEqual({
      totalDays: 2,
      totalWorkedMinutes: 480,
      totalBreakMinutes: 30,
      totalOvertimeMinutes: 30,
      openCount: 1,
    });
  });

  it('ordena cronológicamente, formatea Abierto/Ajustado y sanitiza texto', () => {
    const entries: TimesheetPdfEntry[] = [
      {
        id: 'c2',
        clock_in: '2026-12-02T09:00:00.000Z',
        clock_out: null,
        worked_minutes: null,
        break_minutes_accumulated: 0,
        overtime_generated_minutes: 0,
        status: 'open',
      },
      {
        id: 'c1',
        clock_in: '2026-12-01T08:00:00.000Z',
        clock_out: '2026-12-01T16:30:00.000Z',
        worked_minutes: 480,
        break_minutes_accumulated: 30,
        overtime_generated_minutes: 30,
        status: 'adjusted',
      },
    ];

    const rows = buildMonthlyTimesheetPdfRows({ entries, timeZone: 'Europe/Madrid' });
    expect(rows).toHaveLength(2);
    expect(rows[0][3]).toBe('30m');
    expect(rows[0][4]).toBe('8h 0m');
    expect(rows[0][5]).toBe('Ajustado · +30m');
    expect(rows[1][2]).toBe('Abierto');
    expect(rows[1][4]).toBe('-');
    expect(rows[1][5]).toBe('En curso');
  });
});

describe('Recordatorio Push de fichaje abierto', () => {
  it('evalúa correctamente si un fichaje abierto ha superado el margen', () => {
    const plannedEnd = '2026-12-31T14:00:00.000Z';
    const plannedEndMs = Date.parse(plannedEnd);

    expect(
      isOpenClockEntryOverdue(
        { clock_in: '2026-12-31T08:00:00.000Z', clock_out: '2026-12-31T14:00:00.000Z', planned_end: plannedEnd },
        plannedEndMs + OPEN_CLOCK_GRACE_MS + 60_000,
      ),
    ).toBe(false);

    expect(
      isOpenClockEntryOverdue(
        { clock_in: '2026-12-31T08:00:00.000Z', clock_out: null, planned_end: plannedEnd },
        plannedEndMs + 45 * 60_000,
      ),
    ).toBe(false);

    expect(
      isOpenClockEntryOverdue(
        { clock_in: '2026-12-31T08:00:00.000Z', clock_out: null, planned_end: plannedEnd },
        plannedEndMs + OPEN_CLOCK_GRACE_MS + 60_000,
      ),
    ).toBe(true);

    const freeStart = '2026-12-31T08:00:00.000Z';
    const freeStartMs = Date.parse(freeStart);
    expect(
      isOpenClockEntryOverdue(
        { clock_in: freeStart, clock_out: null, planned_end: null },
        freeStartMs + 12 * 60 * 60_000,
      ),
    ).toBe(false);
    expect(
      isOpenClockEntryOverdue(
        { clock_in: freeStart, clock_out: null, planned_end: null },
        freeStartMs + OPEN_CLOCK_FREE_SHIFT_MS,
      ),
    ).toBe(true);
  });

  it('construye payload normal y discreto sin filtrar hora', () => {
    const normal = buildOpenClockReminderPayload({ clockInTimeStr: '08:00', discrete: false });
    expect(normal.title).toContain('¿Olvidaste fichar la salida?');
    expect(normal.body).toContain('08:00');

    const discrete = buildOpenClockReminderPayload({ clockInTimeStr: '08:00', discrete: true });
    expect(discrete.title).toBe('Daybook');
    expect(discrete.body).not.toContain('08:00');
  });
});
