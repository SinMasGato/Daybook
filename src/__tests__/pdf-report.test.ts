import { describe, expect, it } from 'vitest';
import {
  buildBackupEventRows,
  buildOvertimePdfRows,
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
});
