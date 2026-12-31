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

export interface FormatEventLastEditorInput {
  updatedAt: string | null | undefined;
  updatedBy: string | null | undefined;
  viewerUserId: string;
  editorNameByUserId?: Record<string, string>;
  timeZone: string;
}

/**
 * Formatea la etiqueta discreta del último editor de un turno compartido
 * sin exponer PII (solo primer nombre o apodo público del miembro).
 */
export function formatEventLastEditorLabel({
  updatedAt,
  updatedBy,
  viewerUserId,
  editorNameByUserId,
  timeZone,
}: FormatEventLastEditorInput): string | null {
  if (!updatedAt) return null;
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) return null;

  let actor = 'un compañero';
  if (updatedBy && updatedBy === viewerUserId) {
    actor = 'ti';
  } else if (updatedBy && editorNameByUserId?.[updatedBy]) {
    const cleanName = editorNameByUserId[updatedBy].trim();
    if (cleanName) {
      actor = cleanName.split(/\s+/)[0] || cleanName;
    }
  }

  const datePart = new Intl.DateTimeFormat('es-ES', {
    timeZone,
    day: '2-digit',
    month: 'short',
  }).format(parsed);
  const timePart = new Intl.DateTimeFormat('es-ES', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parsed);

  return `Último cambio por ${actor} · ${datePart}, ${timePart}`;
}
