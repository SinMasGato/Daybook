import { describe, expect, it } from 'vitest';
import {
  buildIsoWithLocalOffset,
  getCompatibleCalendarsForBucket,
  parseTargetBucket,
  resolveInitialTargetBucket,
} from '@/components/importer/importerUtils';
import type { OrganizationWithRole } from '@/lib/services/organizationService';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

function makeCalendar(overrides: Partial<CalendarRow>): CalendarRow {
  return {
    id: 'cal-1',
    user_id: 'user-1',
    organization_id: null,
    name: 'Calendario',
    category: 'work',
    color: '#1E3A8A',
    is_visible: true,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

const sampleOrgs = [
  { id: 'org-1', name: 'Empresa Demo', role: 'owner' },
] as unknown as OrganizationWithRole[];

describe('importerUtils', () => {
  it('resolveInitialTargetBucket prioriza personal, luego primera org y por último own_work', () => {
    expect(resolveInitialTargetBucket('personal', sampleOrgs)).toBe('own_personal');
    expect(resolveInitialTargetBucket('work', sampleOrgs)).toBe('org:org-1');
    expect(resolveInitialTargetBucket('work', [])).toBe('own_work');
  });

  it('parseTargetBucket parsea own_personal, org:abc, org: vacío y desconocidos', () => {
    expect(parseTargetBucket('own_personal')).toEqual({
      kind: 'own_personal',
      orgId: null,
      category: 'other',
    });
    expect(parseTargetBucket('org:abc')).toEqual({
      kind: 'org',
      orgId: 'abc',
      category: 'work',
    });
    expect(parseTargetBucket('org:')).toEqual({
      kind: 'own_work',
      orgId: null,
      category: 'work',
    });
    expect(parseTargetBucket('desconocido')).toEqual({
      kind: 'own_work',
      orgId: null,
      category: 'work',
    });
  });

  it('getCompatibleCalendarsForBucket separa org, trabajo propio y personal propio', () => {
    const calendars = [
      makeCalendar({ id: 'org-cal', organization_id: 'org-1', category: 'work' }),
      makeCalendar({ id: 'own-work', organization_id: null, category: 'work' }),
      makeCalendar({ id: 'own-personal', organization_id: null, category: 'other' }),
    ];

    expect(getCompatibleCalendarsForBucket(calendars, 'org:org-1').map((c) => c.id)).toEqual([
      'org-cal',
    ]);
    expect(getCompatibleCalendarsForBucket(calendars, 'own_work').map((c) => c.id)).toEqual([
      'own-work',
    ]);
    expect(getCompatibleCalendarsForBucket(calendars, 'own_personal').map((c) => c.id)).toEqual([
      'own-personal',
    ]);
  });

  it('buildIsoWithLocalOffset aplica offset de invierno/verano en Europe/Madrid y UTC', () => {
    expect(buildIsoWithLocalOffset('2026-01-15', '09:30', 'Europe/Madrid')).toBe(
      '2026-01-15T09:30:00+01:00',
    );
    expect(buildIsoWithLocalOffset('2026-07-15', '09:30', 'Europe/Madrid')).toBe(
      '2026-07-15T09:30:00+02:00',
    );
    const utcIso = buildIsoWithLocalOffset('2026-01-15', '09:30', 'UTC');
    expect(utcIso === '2026-01-15T09:30:00Z' || utcIso === '2026-01-15T09:30:00+00:00').toBe(true);
  });
});
