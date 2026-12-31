import { describe, expect, it } from 'vitest';
import {
  maskMembersForCoworkerGroup,
  maskOtherUserEventNotes,
} from '@/lib/security/coworkerPrivacy';

describe('coworkerPrivacy', () => {
  describe('maskMembersForCoworkerGroup', () => {
    const members = [
      { user_id: 'user-1', email: 'yo@ejemplo.es', phone: '600111222', role: 'member' },
      { user_id: 'user-2', email: 'otro@ejemplo.es', phone: '600333444', role: 'member' },
    ];

    it('oculta email y phone de terceros en coworker_group manteniendo los propios', () => {
      const result = maskMembersForCoworkerGroup(members, 'user-1', true);
      expect(result[0]).toEqual(members[0]);
      expect(result[1]).toEqual({
        user_id: 'user-2',
        email: null,
        phone: null,
        role: 'member',
      });
    });

    it('no altera los miembros cuando la organización es modo company', () => {
      const result = maskMembersForCoworkerGroup(members, 'user-1', false);
      expect(result).toEqual(members);
    });
  });

  describe('maskOtherUserEventNotes', () => {
    const coworkerOrgIds = new Set(['org-coworker']);
    const events = [
      {
        id: 'ev-1',
        user_id: 'user-1',
        organization_id: 'org-coworker',
        notes: 'Mi nota en grupo',
      },
      {
        id: 'ev-2',
        user_id: 'user-2',
        organization_id: 'org-coworker',
        notes: 'Nota privada de compañero',
      },
      {
        id: 'ev-3',
        user_id: 'user-2',
        organization_id: 'org-company',
        notes: 'Nota en empresa',
      },
      {
        id: 'ev-4',
        user_id: 'user-2',
        organization_id: null,
        notes: 'Evento personal',
      },
    ];

    it('oculta notes ajenas en coworker_group manteniendo las propias, personales y de company', () => {
      const result = maskOtherUserEventNotes(events, 'user-1', coworkerOrgIds);
      expect(result[0].notes).toBe('Mi nota en grupo');
      expect(result[1].notes).toBeNull();
      expect(result[2].notes).toBe('Nota en empresa');
      expect(result[3].notes).toBe('Evento personal');
    });

    it('no altera eventos si no hay organizaciones coworker_group', () => {
      const result = maskOtherUserEventNotes(events, 'user-1', new Set());
      expect(result).toEqual(events);
    });
  });
});
