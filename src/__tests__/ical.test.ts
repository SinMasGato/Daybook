import { describe, expect, it } from 'vitest';
import {
  buildIcalCalendar,
  escapeIcalText,
  filterIcalEventsForFeed,
  formatIcalUtcTimestamp,
  isCompanyManager,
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

  it('evalúa correctamente permisos de manager de empresa en isCompanyManager', () => {
    expect(isCompanyManager([{ role: 'manager', status: 'active', organizationMode: 'company' }])).toBe(true);
    expect(isCompanyManager([{ role: 'owner', status: 'active', organizationMode: null }])).toBe(true);
    expect(isCompanyManager([{ role: 'employee', status: 'active', organizationMode: 'company' }])).toBe(false);
    expect(isCompanyManager([{ role: 'manager', status: 'inactive', organizationMode: 'company' }])).toBe(false);
    expect(isCompanyManager([{ role: 'owner', status: 'active', organizationMode: 'coworker_group' }])).toBe(false);
  });

  it('deduplica, filtra calendarios inactivos, oculta notas ajenas y ordena en filterIcalEventsForFeed', () => {
    const activeCalendarIds = new Set(['cal-activo']);
    const result = filterIcalEventsForFeed({
      viewerUserId: 'user-1',
      activeCalendarIds,
      stripOtherUserNotes: true,
      events: [
        {
          id: 'ev-2',
          calendar_id: 'cal-activo',
          user_id: 'user-2',
          notes: 'Nota privada ajena',
          start_time: '2026-12-21T10:00:00Z',
        },
        {
          id: 'ev-1',
          calendar_id: 'cal-activo',
          user_id: 'user-1',
          notes: 'Mi nota',
          start_time: '2026-12-20T09:00:00Z',
        },
        {
          id: 'ev-1',
          calendar_id: 'cal-activo',
          user_id: 'user-1',
          notes: 'Duplicado',
          start_time: '2026-12-20T09:00:00Z',
        },
        {
          id: 'ev-trash',
          calendar_id: 'cal-papelera',
          user_id: 'user-1',
          notes: 'En papelera',
          start_time: '2026-12-19T08:00:00Z',
        },
      ],
    });

    expect(result.map((e) => e.id)).toEqual(['ev-1', 'ev-2']);
    expect(result[0].notes).toBe('Mi nota');
    expect(result[1].notes).toBeNull();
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