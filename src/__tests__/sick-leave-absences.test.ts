import { describe, expect, it } from 'vitest';
import {
  computeAnnualHolidaySummary,
  expandDateRangeIso,
} from '@/lib/services/holidayBalanceService';
import { computePeriodPlannedVsActualPayroll } from '@/lib/services/overtimeService';
import { computeWeeklyWorkCardSummary } from '@/lib/services/schedule/matrixAndComparison';
import { evaluateRestCompliance } from '@/lib/services/schedule/restCompliance';
import { isUserOnAbsenceDate } from '@/lib/cron/reminders';
import {
  buildAbsenceEntriesPdfRows,
  buildHolidayEntriesPdfRows,
} from '@/lib/export/pdfReport';

describe('bajas laborales y ausencias justificadas', () => {
  it('expandDateRangeIso expande 1 día, varios días, cruce de año y respeta tope de 60 días', () => {
    expect(expandDateRangeIso('2026-12-31', '2026-12-31')).toEqual(['2026-12-31']);
    expect(expandDateRangeIso('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(expandDateRangeIso('2026-01-01', '2026-03-01', 60)).toHaveLength(60);
    expect(expandDateRangeIso('2026-01-01', '2026-03-02', 60)).toEqual([]);
  });

  it('computeAnnualHolidaySummary no resta vacaciones ni altera festivos con bajas/ausencias', () => {
    const summary = computeAnnualHolidaySummary({
      year: 2026,
      annualAllowanceDays: 22,
      entries: [
        { entry_date: '2026-05-01', entry_type: 'vacation', days: 2 },
        { entry_date: '2026-05-04', entry_type: 'worked_holiday', days: 1 },
        { entry_date: '2026-05-10', entry_type: 'sick_leave', days: 3 },
        { entry_date: '2026-05-15', entry_type: 'justified_absence', days: 1 },
      ],
    });

    expect(summary.vacationUsedDays).toBe(2);
    expect(summary.vacationRemainingDays).toBe(20);
    expect(summary.workedHolidayDays).toBe(1);
    expect(summary.sickLeaveDays).toBe(3);
    expect(summary.justifiedAbsenceDays).toBe(1);
  });

  it('computePeriodPlannedVsActualPayroll aplica prioridad de horas, excluye días de baja de plannedMinutes y calcula effectiveContractMinutes', () => {
    const summary = computePeriodPlannedVsActualPayroll({
      todayDateStr: '2026-11-15',
      timeZone: 'Europe/Madrid',
      payrollCutoffDay: 1,
      weeklyContractHours: 40,
      workEvents: [
        {
          id: 'ev-1',
          title: 'Turno normal',
          start_time: '2026-11-10T08:00:00Z',
          end_time: '2026-11-10T16:00:00Z',
          break_minutes: 0,
          organization_id: 'org-1',
        },
        {
          id: 'ev-2',
          title: 'Turno día de baja',
          start_time: '2026-11-11T08:00:00Z',
          end_time: '2026-11-11T14:00:00Z',
          break_minutes: 0,
          organization_id: 'org-1',
        },
      ],
      clockEntries: [],
      overtimeEntries: [],
      absenceEntries: [
        // 1) Sin absence_hours pero con turno planificado de 6h (360m)
        { entry_date: '2026-11-11', entry_type: 'sick_leave', days: 1, absence_hours: null },
        // 2) Con absence_hours explícito (4h = 240m)
        { entry_date: '2026-11-12', entry_type: 'justified_absence', days: 0.5, absence_hours: 4 },
        // 3) Sin absence_hours ni turno planificado -> weeklyContractHours / 5 * days (8h = 480m)
        { entry_date: '2026-11-13', entry_type: 'sick_leave', days: 1, absence_hours: null },
      ],
    });

    expect(summary).not.toBeNull();
    expect(summary?.plannedMinutes).toBe(480); // Solo ev-1
    expect(summary?.sickLeaveDays).toBe(2);
    expect(summary?.sickLeaveMinutes).toBe(360 + 480);
    expect(summary?.justifiedAbsenceDays).toBe(0.5);
    expect(summary?.justifiedAbsenceMinutes).toBe(240);
    expect(summary?.effectiveContractMinutes).toBe(
      Math.max(0, (summary?.contractMinutes ?? 0) - (360 + 480) - 240),
    );
  });

  it('computeWeeklyWorkCardSummary y evaluateRestCompliance omiten días en absenceDates', () => {
    const absenceDates = new Set(['2026-11-10']);
    const weekly = computeWeeklyWorkCardSummary({
      events: [
        {
          employee_id: 'emp-1',
          title: 'Turno baja',
          start_time: '2026-11-10T08:00:00Z',
          end_time: '2026-11-10T16:00:00Z',
          break_minutes: 0,
        },
        {
          employee_id: 'emp-1',
          title: 'Turno activo',
          start_time: '2026-11-11T08:00:00Z',
          end_time: '2026-11-11T12:00:00Z',
          break_minutes: 0,
        },
      ],
      myEmployeeIds: new Set(['emp-1']),
      now: new Date('2026-11-11T10:00:00Z'),
      timeZone: 'Europe/Madrid',
      absenceDates,
    });
    expect(weekly.plannedMinutesThisWeek).toBe(240);

    const alerts = evaluateRestCompliance(
      [
        {
          employeeId: 'emp-1',
          localDate: '2026-11-10',
          workdayStartMs: Date.parse('2026-11-10T14:00:00Z'),
          workdayEndMs: Date.parse('2026-11-10T22:00:00Z'),
          segments: [],
          totalMinutes: 480,
          nightMinutes: 0,
          isSplit: false,
          isNight: false,
          matrixCode: 'T',
          displayLabel: 'Turno',
        },
        {
          employeeId: 'emp-1',
          localDate: '2026-11-11',
          workdayStartMs: Date.parse('2026-11-11T06:00:00Z'),
          workdayEndMs: Date.parse('2026-11-11T14:00:00Z'),
          segments: [],
          totalMinutes: 480,
          nightMinutes: 0,
          isSplit: false,
          isNight: false,
          matrixCode: 'T',
          displayLabel: 'Turno',
        },
      ],
      720,
      absenceDates,
    );
    expect(alerts).toHaveLength(0);
  });

  it('isUserOnAbsenceDate detecta fechas de baja o ausencia justificada', () => {
    const entries = [{ entry_date: '2026-11-10', entry_type: 'sick_leave' }];
    expect(isUserOnAbsenceDate(entries, '2026-11-10')).toBe(true);
    expect(isUserOnAbsenceDate(entries, '2026-11-11')).toBe(false);
  });

  it('buildHolidayEntriesPdfRows excluye bajas y buildAbsenceEntriesPdfRows omite label clínico (RGPD)', () => {
    const entries = [
      {
        entry_date: '2026-11-05',
        entry_type: 'vacation' as const,
        days: 1,
        label: 'Vacaciones',
        absence_hours: null,
      },
      {
        entry_date: '2026-11-10',
        entry_type: 'sick_leave' as const,
        days: 1,
        label: 'Diagnóstico confidencial',
        absence_hours: 8,
      },
    ];

    const holidayRows = buildHolidayEntriesPdfRows(entries);
    expect(holidayRows).toHaveLength(1);
    expect(holidayRows[0][1]).toBe('Vacaciones');

    const absenceRows = buildAbsenceEntriesPdfRows(entries);
    expect(absenceRows).toHaveLength(1);
    expect(absenceRows[0]).toEqual(['2026-11-10', 'Baja laboral / médica', '1 d', '8 h']);
    expect(absenceRows[0].join(' ')).not.toContain('Diagnóstico confidencial');
  });
});
