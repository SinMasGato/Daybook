import { describe, expect, it } from 'vitest';
import {
  resolveActiveOrganization,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { resolveInitialTargetBucket } from '@/components/importer/importerUtils';

const ORG_A: OrganizationWithRole = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Organización A',
  slug: 'org-a',
  mode: 'company',
  role: 'owner',
  created_by: 'user-1',
  created_at: '2026-01-01T00:00:00.000Z',
};

const ORG_B: OrganizationWithRole = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Organización B',
  slug: 'org-b',
  mode: 'company',
  role: 'manager',
  created_by: 'user-1',
  created_at: '2026-01-02T00:00:00.000Z',
};

describe('resolveActiveOrganization', () => {
  it('devuelve la organización preferida si pertenece al usuario', () => {
    expect(resolveActiveOrganization([ORG_A, ORG_B], ORG_B.id)).toEqual(ORG_B);
  });

  it('aplica guardia anti-IDOR y cae a organizations[0] ante un UUID ajeno o vacío', () => {
    expect(
      resolveActiveOrganization([ORG_A, ORG_B], '99999999-9999-4999-8999-999999999999'),
    ).toEqual(ORG_A);
    expect(resolveActiveOrganization([ORG_A, ORG_B], null)).toEqual(ORG_A);
    expect(resolveActiveOrganization([ORG_A, ORG_B], '')).toEqual(ORG_A);
  });

  it('devuelve null cuando el usuario no pertenece a ninguna organización', () => {
    expect(resolveActiveOrganization([], ORG_A.id)).toBeNull();
  });
});

describe('resolveInitialTargetBucket con activeOrgId', () => {
  it('prioriza activeOrgId si está en managedOrganizations', () => {
    expect(resolveInitialTargetBucket('org', [ORG_A, ORG_B], ORG_B.id)).toBe(`org:${ORG_B.id}`);
  });

  it('degrada a managedOrganizations[0] si activeOrgId no pertenece', () => {
    expect(
      resolveInitialTargetBucket('org', [ORG_A, ORG_B], '99999999-9999-4999-8999-999999999999'),
    ).toBe(`org:${ORG_A.id}`);
  });
});
