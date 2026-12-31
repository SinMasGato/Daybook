/**
 * Utilidades puras de privacidad para evitar serializar PII o notas ajenas
 * en payloads RSC cuando la organización opera en modo `coworker_group`.
 */

/**
 * Enmascara `email` y `phone` de terceros en miembros de un grupo de compañeros
 * (`coworker_group`), conservando únicamente el `email` del usuario que consulta.
 */
export function maskMembersForCoworkerGroup<
  T extends { user_id: string; email: string | null; phone: string | null },
>(members: readonly T[], viewerUserId: string, isCoworkerGroup: boolean): T[] {
  if (!isCoworkerGroup) {
    return members.map((member) => ({ ...member }));
  }

  return members.map((member) => ({
    ...member,
    email: member.user_id === viewerUserId ? member.email : null,
    phone: member.user_id === viewerUserId ? member.phone : null,
  }));
}

/**
 * Oculta `notes` de eventos de otros usuarios pertenecientes a organizaciones
 * en modo `coworker_group` (misma política que `stripOtherUserNotes` en iCal).
 */
export function maskOtherUserEventNotes<
  T extends { user_id?: string | null; organization_id?: string | null; notes: string | null },
>(events: readonly T[], viewerUserId: string, coworkerOrgIds: ReadonlySet<string>): T[] {
  if (coworkerOrgIds.size === 0) {
    return events.map((event) => ({ ...event }));
  }

  return events.map((event) => {
    const isCoworkerOrgEvent =
      Boolean(event.organization_id) && coworkerOrgIds.has(event.organization_id as string);
    if (!isCoworkerOrgEvent || event.user_id === viewerUserId) {
      return { ...event };
    }
    return {
      ...event,
      notes: null,
    };
  });
}
