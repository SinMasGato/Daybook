import { describe, expect, it } from 'vitest';
import {
  computeDailyShiftCoverage,
  formatWeeklyContractProgress,
  type DayShiftBlock,
  type WeeklyMatrixRow,
} from '@/lib/services/scheduleService';
import { buildWeeklyMatrixExportRows } from '@/lib/export/weeklyMatrixExport';
import type { EmployeeRow } from '@/lib/services/organizationService';

function makeEmployee(id: string, fullName: string, userId: string | null = id): EmployeeRow {
  return {
    id,
    organization_id: 'org-1',
    user_id: userId,
    department_id: 'dept-1',
    full_name: fullName,
    color: '#1E3A8A',
    legacy_calendar_id: null,
    is_active: true,
    external_provider: null,
    external_id: null,
    external_synced_at: null,
    created_at: '2026-01-01T00:00:00Z',
  };
}

describe('computeDailyShiftCoverage, formatWeeklyContractProgress y buildWeeklyMatrixExportRows', () => {
  it('calcula cobertura diaria separando mañana/mediodía, noche y turno partido sin duplicar totalCount', () => {
    const weekDates = ['2026-12-28', '2026-12-29'];
    const rows: WeeklyMatrixRow[] = [
      {
        employee: makeEmployee('e1', 'Ana', 'u1'),
        days: {
          '2026-12-28': {
            segments: [
              {
                id: 's1',
                title: 'Mañana',
                start_time: '2026-12-28T08:00:00.000Z',
                end_time: '2026-12-28T15:00:00.000Z',
                calendar_id: 'c1',
                organization_id: 'org-1',
                employee_id: 'e1',
                department_id: 'dept-1',
                shift_type: 'regular',
              },
            ],
            totalMinutes: 420,
            isSplit: false,
            isNight: false,
          } as unknown as DayShiftBlock,
          '2026-12-29': null,
        },
        totalMinutes: 420,
        restAlerts: [],
        department: null,
        weeklyAlert: null,
      },
      {
        employee: makeEmployee('e2', 'Luis', 'u2'),
        days: {
          '2026-12-28': {
            segments: [
              {
                id: 's2',
                title: 'Partido M',
                start_time: '2026-12-28T11:00:00.000Z',
                end_time: '2026-12-28T14:00:00.000Z',
                calendar_id: 'c1',
                organization_id: 'org-1',
                employee_id: 'e2',
                department_id: 'dept-1',
                shift_type: 'split',
              },
              {
                id: 's3',
                title: 'Partido N',
                start_time: '2026-12-28T18:00:00.000Z',
                end_time: '2026-12-28T22:00:00.000Z',
                calendar_id: 'c1',
                organization_id: 'org-1',
                employee_id: 'e2',
                department_id: 'dept-1',
                shift_type: 'split',
              },
            ],
            totalMinutes: 420,
            isSplit: true,
            isNight: false,
          } as unknown as DayShiftBlock,
          '2026-12-29': null,
        },
        totalMinutes: 420,
        restAlerts: [],
        department: null,
        weeklyAlert: null,
      },
    ];

    const coverage = computeDailyShiftCoverage(rows, weekDates, 'Europe/Madrid');
    expect(coverage[0]).toEqual({
      dateStr: '2026-12-28',
      middayCount: 2,
      nightCount: 1,
      totalCount: 2,
    });
    expect(coverage[1]).toEqual({
      dateStr: '2026-12-29',
      middayCount: 0,
      nightCount: 0,
      totalCount: 0,
    });

    const exportData = buildWeeklyMatrixExportRows({
      weekDates,
      rows,
      coverage,
      timeZone: 'Europe/Madrid',
      contractHoursByUserId: { u1: 40 },
    });

    expect(exportData.headers).toHaveLength(4);
    expect(exportData.bodyRows[0][0]).toBe('Ana');
    expect(exportData.bodyRows[0][2]).toBe('Libre');
    expect(exportData.bodyRows[0][3]).toBe('7h / 40h');
    expect(exportData.coverageRow).toEqual([
      'Cobertura (M / N)',
      'M:2 · N:1',
      'M:0 · N:0',
      '2 turnos',
    ]);
  });

  it('formatea el progreso semanal frente al contrato', () => {
    expect(formatWeeklyContractProgress(2160, 40)).toEqual({
      label: '36h / 40h',
      isOverContract: false,
    });
    expect(formatWeeklyContractProgress(2520, 40)).toEqual({
      label: '42h / 40h',
      isOverContract: true,
    });
    expect(formatWeeklyContractProgress(1800, null)).toEqual({
      label: '30h',
      isOverContract: false,
    });
  });
});
