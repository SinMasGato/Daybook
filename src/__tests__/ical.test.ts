import { describe, expect, it } from 'vitest';
import {
  buildIcalCalendar,
  escapeIcalText,
  formatIcalUtcTimestamp,
  isValidIcalToken,
} from '@/lib/export/ical';

describe('ical export helpers', () => {
  it('valida longitud y formato seguro del token iCal', () => {
    expect(isValidIcalToken('a'.repeat(48))).toBe(true);
    expect(isValidIcalToken('valid_Token-1234567890_abcdef123456')).toBe(true);
    expect(isValidIcalToken('corto')).toBe(false);
    expect(isValidIcalToken('con espacios '.repeat(4))).toBe(false);
    expect(isValidIcalToken(null)).toBe(false);
  });

  it('escapa texto RFC 5545 y formatea timestamps UTC', () => {
    expect(escapeIcalText('Turno; Barra, Norte\nExtra\\1')).toBe('Turno\\; Barra\\, Norte\\nExtra\\\\1');
    expect(formatIcalUtcTimestamp('2026-12-20T15:30:00Z')).toBe('20261220T153000Z');
    expect(formatIcalUtcTimestamp('fecha-invalida')).toBeNull();
  });

  it('genera un calendario VCALENDAR válido con CRLF y eventos', () => {
    const ics = buildIcalCalendar({
      calendarName: 'Daybook · Padre',
      now: new Date('2026-12-20T10:00:00Z'),
      events: [
        {
          id: 'ev-1',
          title: 'Turno Toñin',
          calendarName: 'Toñin',
          notes: 'Cierre de cocina',
          start_time: '2026-12-20T15:00:00Z',
          end_time: '2026-12-20T22:00:00Z',
        },
      ],
    });

    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('X-WR-CALNAME:Daybook · Padre\r\n');
    expect(ics).toContain('UID:ev-1@daybook.app\r\n');
    expect(ics).toContain('SUMMARY:Turno Toñin (Toñin)\r\n');
    expect(ics).toContain('DESCRIPTION:Cierre de cocina\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
  });
});
