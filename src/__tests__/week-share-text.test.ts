import { describe, expect, it } from 'vitest';
import { buildWeekShareText } from '@/lib/export/weekShareText';

const TZ = 'Europe/Madrid';

describe('buildWeekShareText', () => {
  it('genera texto limpio de lunes a domingo con turno simple, partido y días libres', () => {
    const result = buildWeekShareText({
      weekStartDate: '2026-12-28',
      timeZone: TZ,
      organizationName: 'Restaurante\r\nCentral\t',
      events: [
        // Lunes 28: 09:00-17:00 CET (08:00-16:00Z) -> 8h
        { start_time: '2026-12-28T08:00:00Z', end_time: '2026-12-28T16:00:00Z' },
        // Martes 29 partido: 10:00-14:00 CET y 17:00-21:00 CET -> 8h
        { start_time: '2026-12-29T16:00:00Z', end_time: '2026-12-29T20:00:00Z' },
        { start_time: '2026-12-29T09:00:00Z', end_time: '2026-12-29T13:00:00Z' },
        // Fuera de semana o inválido: debe ignorarse
        { start_time: '2027-01-05T08:00:00Z', end_time: '2027-01-05T16:00:00Z' },
        { start_time: 'bad-date', end_time: '2026-12-30T16:00:00Z' },
      ],
    });

    expect(result.workDaysCount).toBe(2);
    expect(result.totalMinutes).toBe(960);
    expect(result.text).toContain('Mi horario · Restaurante Central (28 dic 2026 – 3 ene 2027)');
    expect(result.text).toContain('Lun 28: 09:00–17:00');
    expect(result.text).toContain('Mar 29: 10:00–14:00 / 17:00–21:00');
    expect(result.text).toContain('Mié 30: Libre');
    expect(result.text).toContain('Dom 3: Libre');
    expect(result.text).toContain('Total semanal: 16h');
    expect(result.text).not.toMatch(/Restaurante[\r\n\t]Central/);
  });

  it('acota organizationName a 80 caracteres y omite la organización cuando no se indica', () => {
    const longOrg = 'A'.repeat(120);
    const withLong = buildWeekShareText({
      weekStartDate: '2026-12-28',
      timeZone: TZ,
      organizationName: longOrg,
      events: [],
    });
    expect(withLong.text).toContain('A'.repeat(80));
    expect(withLong.text).not.toContain('A'.repeat(81));

    const withoutOrg = buildWeekShareText({
      weekStartDate: '2026-12-28',
      timeZone: TZ,
      events: [],
    });
    expect(withoutOrg.text.startsWith('Mi horario (28 dic 2026 – 3 ene 2027)')).toBe(true);
    expect(withoutOrg.workDaysCount).toBe(0);
    expect(withoutOrg.totalMinutes).toBe(0);
  });
});
