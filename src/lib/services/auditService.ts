import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@/types/database';

export interface AuditEventInput {
  organizationId?: string | null;
  actorId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Json;
}

/**
 * Registra un evento de auditoría inmutable (best-effort).
 * Nunca lanza excepciones ni bloquea la operación principal si la tabla audit_logs aún no existe.
 */
export async function recordAuditEvent(
  supabase: SupabaseClient<Database>,
  input: AuditEventInput,
): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      organization_id: input.organizationId ?? null,
      actor_id: input.actorId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      target_type: input.targetType ?? input.entityType,
      target_id: input.targetId ?? input.entityId ?? null,
      metadata: input.metadata ?? {},
    });
  } catch {
    // Best-effort: ignorar silenciosamente si la migración 005 aún no se ha ejecutado.
  }
}
