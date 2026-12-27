import { describe, expect, it } from 'vitest';
import {
  buildBackupEventRows,
  buildMedicationAdherencePdfRows,
  exportPersonalNotesPdf,
  filterActiveBackupEvents,
  buildOvertimePdfRows,
  formatLoggedTimestampEs,
  formatOvertimeStatusLabel,
  sanitizePdfText,
} from '../lib/export/pdfReport';

describe('pdfReport helpers', () => {
  it('limpia caracteres de control y valores vacíos', () => {
    expect(sanitizePdfText('  Cierre\n\tde   caja \u0007 ')).toBe('Cierre de caja');
    expect(sanitizePdfText(null)).toBe('-');
    expect(sanitizePdfText('   ', 'N/A')).toBe('N/A');
  });

  it('traduce estados de horas extras correctamente', () => {
    expect(formatOvertimeStatusLabel('pending')).toBe('Pendiente');
    expect(formatOvertimeStatusLabel('rejected')).toBe('Rechazada');
    expect(formatOvertimeStatusLabel('approved')).toBe('Aprobada');
    expect(formatOvertimeStatusLabel(undefined)).toBe('Aprobada');
  });

  it('construye filas de horas extras con signo y duración formateada', () => {
    const rows = buildOvertimePdfRows([
      {
        entry_date: '2026-12-20',
        entry_type: 'earned',
        minutes: 90,
        status: 'pending',
        notes: 'Inventario cocina',
      },
      {
        entry_date: '2026-12-19',
        entry_type: 'used',
        minutes: 45,
        status: 'approved',
        notes: null,
      },
    ]);

    expect(rows).toEqual([
      ['2026-12-20', 'Ganadas', '+1h 30m', 'Pendiente', 'Inventario cocina'],
      ['2026-12-19', 'Disfrutadas', '-0h 45m', 'Aprobada', '-'],
    ]);
  });

  it('construye filas de eventos con fecha y hora local', () => {
    const calMap = new Map([['cal-1', { name: 'Toñin' }]]);
    const rows = buildBackupEventRows(
      [
        {
          calendar_id: 'cal-1',
          title: 'Turno tarde',
          start_time: '2026-12-20T15:00:00Z',
          end_time: '2026-12-20T22:00:00Z',
          notes: 'Barra',
        },
      ],
      calMap,
      'Europe/Madrid',
    );

    expect(rows).toEqual([['2026-12-20', '16:00 - 23:00', 'Turno tarde', 'Toñin', 'Barra']]);
  });

  it('formatea el sello de registro y lo incluye junto a previsto vs real en filas PDF', () => {
    const stamp = formatLoggedTimestampEs('2026-12-12T22:20:00Z', 'Europe/Madrid');
    expect(stamp).toMatch(/^Apuntado el .* a las 23:20$/);
    expect(formatLoggedTimestampEs(null, 'Europe/Madrid')).toBe('');
    expect(formatLoggedTimestampEs('fecha-invalida', 'Europe/Madrid')).toBe('');

    const rows = buildOvertimePdfRows(
      [
        {
          entry_date: '2026-12-12',
          entry_type: 'earned',
          minutes: 60,
          status: 'approved',
          notes: 'Cierre sala',
          created_at: '2026-12-12T22:20:00Z',
          planned_vs_actual: 'Previsto 16:00-22:00 / Real 16:00-23:00',
        },
      ],
      'Europe/Madrid',
    );

    expect(rows[0][4]).toContain('Cierre sala');
    expect(rows[0][4]).toContain('Previsto 16:00-22:00 / Real 16:00-23:00');
    expect(rows[0][4]).toContain('a las 23:20');
  });

  it('construye filas de adherencia sanitizando caracteres de control y formatos', () => {
    const rows = buildMedicationAdherencePdfRows({
      startDateStr: '2026-12-21',
      endDateStr: '2026-12-27',
      windowDays: 7,
      totalScheduled: 14,
      totalTaken: 10,
      overallPct: 71,
      items: [
        {
          id: 'm1',
          name: 'Ibuprofeno\n\u0007 600',
          dosage: '1\tcomp.',
          active: true,
          scheduledSlots: 14,
          takenSlots: 10,
          adherencePct: 71,
        },
        {
          id: 'm2',
          name: 'Suplemento',
          dosage: null,
          active: true,
          scheduledSlots: 0,
          takenSlots: 0,
          adherencePct: null,
        },
        {
          id: 'm3',
          name: 'Antibiótico',
          dosage: '500mg',
          active: false,
          scheduledSlots: 0,
          takenSlots: 2,
          adherencePct: null,
        },
      ],
    });

    expect(rows).toEqual([
      ['Ibuprofeno 600', '1 comp.', 'Activa', '10/14', '71%'],
      ['Suplemento', '-', 'Activa', '0/0', 'Sin pauta'],
      ['Antibiótico', '500mg', 'Pausada', '2 reg.', 'Histórico'],
    ]);
    expect(typeof exportPersonalNotesPdf).toBe('function');
  });

  it('filtra eventos de papelera y de otros usuarios en filterActiveBackupEvents', () => {
    const activeCalIds = new Set(['cal-activo']);
    const filtered = filterActiveBackupEvents(
      [
        { calendar_id: 'cal-activo', user_id: 'user-1', title: 'Propio activo' },
        { calendar_id: 'cal-papelera', user_id: 'user-1', title: 'En papelera' },
        { calendar_id: 'cal-activo', user_id: 'user-2', title: 'Ajeno' },
        { calendar_id: 'cal-activo', user_id: null, title: 'Sin user_id' },
      ],
      activeCalIds,
      'user-1',
    );

    expect(filtered.map((e) => e.title)).toEqual(['Propio activo', 'Sin user_id']);
  });
});