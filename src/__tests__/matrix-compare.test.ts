import { describe, expect, it } from 'vitest';
import {
  compareMatrixEmployeeRows,
  type DayShiftBlock,
  type WeeklyMatrixRow,
} from '@/lib/services/scheduleService';
import type { EmployeeRow } from '@/lib/services/organizationService';

const TZ = 'Europe/Madrid';
const WEEK_DATES = [
  '2026-12-28',
  '2026-12-29',
  '2026-12-30',
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-01-03',
];

function makeEmployee(id: string, full_name: string): EmployeeRow {
  return {
    id,
    organization_id: 'org-1',
    user_id: id === 'emp-1' ? 'user-1' : null,
    department_id: null,
    legacy_calendar_id: null,
    full_name,
    color: '#1E3A8A',
    is_active: true,
    external_provider: null,
    external_id: null,
    external_synced_at: null,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function makeBlock(
  employeeId: string,
  localDate: string,
  startIso: string,
  endIso: string,
): DayShiftBlock {
  return {
    employeeId,
    localDate,
    segments: [
      {
        id: `${employeeId}-${localDate}`,
        calendar_id: 'cal-1',
        organization_id: 'org-1',
        employee_id: employeeId,
        department_id: null,
        title: 'Turno',
        start_time: startIso,
        end_time: endIso,
        shift_type: null,
        split_group_id: null,
      },
    ],
    workdayStartMs: Date.parse(startIso),
    workdayEndMs: Date.parse(endIso),
    totalMinutes: Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000),
    nightMinutes: 0,
    isSplit: false,
    isNight: false,
    matrixCode: 'M',
    displayLabel: 'Turno',
  };
}

function makeRow(employee: EmployeeRow, days: Record<string, DayShiftBlock | null>): WeeklyMatrixRow {
  return {
    employee,
    department: null,
    days,
    totalMinutes: 0,
    restAlerts: [],
    weeklyAlert: null,
  };
}

describe('compareMatrixEmployeeRows', () => {
  it('detecta días libres en común, solapamientos horarios y diferencias', () => {
    const ownRow = makeRow(makeEmployee('emp-1', 'Ana'), {
      // Lunes 28: 09:00-17:00 CET
      '2026-12-28': makeBlock('emp-1', '2026-12-28', '2026-12-28T08:00:00Z', '2026-12-28T16:00:00Z'),
      // Martes 29: 09:00-13:00 CET (no solapa con 14:00-20:00)
      '2026-12-29': makeBlock('emp-1', '2026-12-29', '2026-12-29T08:00:00Z', '2026-12-29T12:00:00Z'),
      // Miércoles 30: libre ambos
      '2026-12-30': null,
      // Jueves 31: solo Ana trabaja
      '2026-12-31': makeBlock('emp-1', '2026-12-31', '2026-12-31T08:00:00Z', '2026-12-31T16:00:00Z'),
      '2027-01-01': null,
      '2027-01-02': null,
      '2027-01-03': null,
    });

    const compareRow = makeRow(makeEmployee('emp-2', 'Marta'), {
      // Lunes 28: 12:00-20:00 CET -> solapa 12:00–17:00 (300 min)
      '2026-12-28': makeBlock('emp-2', '2026-12-28', '2026-12-28T11:00:00Z', '2026-12-28T19:00:00Z'),
      // Martes 29: 14:00-20:00 CET -> diff
      '2026-12-29': makeBlock('emp-2', '2026-12-29', '2026-12-29T13:00:00Z', '2026-12-29T19:00:00Z'),
      '2026-12-30': null,
      '2026-12-31': null,
      '2027-01-01': null,
      '2027-01-02': null,
      '2027-01-03': null,
    });

    const result = compareMatrixEmployeeRows({
      ownRow,
      compareRow,
      weekDates: WEEK_DATES,
      timeZone: TZ,
    });

    expect(result.days['2026-12-28']).toEqual({
      dateStr: '2026-12-28',
      kind: 'overlap',
      overlapMinutes: 300,
      overlapRangeLabel: '12:00–17:00',
    });
    expect(result.days['2026-12-29'].kind).toBe('diff');
    expect(result.days['2026-12-30'].kind).toBe('bothOff');
    expect(result.days['2026-12-31'].kind).toBe('diff');
    expect(result.bothOffDates).toEqual(['2026-12-30', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(result.overlapDates).toEqual(['2026-12-28']);
    expect(result.totalOverlapMinutes).toBe(300);
  });
});
