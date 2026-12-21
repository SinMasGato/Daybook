import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { decryptSecret, encryptSecret } from '@/lib/security/encryption';
import { getSquareConfig, isSquareConfigured } from '@/lib/integrations/square/config';
import {
  listSquareLocations,
  refreshSquareOAuthToken,
  revokeSquareOAuthToken,
  searchSquareScheduledShifts,
  searchSquareTeamMembers,
  searchSquareTimecards,
  type SquareTeamMember,
  type SquareTimecard,
} from '@/lib/integrations/square/client';
import { computePlannedVsActualOvertime } from '@/lib/services/timeClockService';
import { getLocalDateParts } from '@/lib/time';
import { recordAuditEvent } from '@/lib/services/auditService';
import type { SquareWebhookEnvelope } from '@/lib/validation/square';

type AdminSupabase = SupabaseClient<Database>;

export interface SquareIntegrationStatus {
  configured: boolean;
  connected: boolean;
  merchantId: string | null;
  locationIds: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  tokenExpiresAt: string | null;
}

export interface SquareSyncSummary {
  employeesSynced: number;
  shiftsSynced: number;
  timecardsSynced: number;
  overtimeEntriesCreated: number;
}

export interface SquareSyncOptions {
  daysBack?: number;
  daysAhead?: number;
  actorId?: string | null;
}

const TOKEN_REFRESH_BUFFER_MS = 5 * 60_000;
const refreshLocks = new Map<string, Promise<string>>();

/**
 * Construye el nombre completo legible de un miembro de Square.
 */
export function formatSquareTeamMemberName(member: SquareTeamMember): string {
  const full = `${member.given_name ?? ''} ${member.family_name ?? ''}`.trim();
  if (full) return full.slice(0, 120);
  if (member.email_address?.trim()) {
    return member.email_address.trim().split('@')[0].slice(0, 120) || 'Empleado Square';
  }
  return `Empleado Square ${member.id.slice(-4)}`;
}

/**
 * Calcula los minutos trabajados de una tarjeta de fichaje Square cerrada (restando pausas no pagadas si constan).
 */
export function computeSquareTimecardWorkedMinutes(timecard: SquareTimecard): number | null {
  if (!timecard.end_at) return null;
  const startMs = new Date(timecard.start_at).getTime();
  const endMs = new Date(timecard.end_at).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return null;
  }

  let unpaidBreakMs = 0;
  for (const br of timecard.breaks ?? []) {
    if (br.is_paid) continue;
    if (!br.start_at || !br.end_at) continue;
    const brStart = new Date(br.start_at).getTime();
    const brEnd = new Date(br.end_at).getTime();
    if (Number.isFinite(brStart) && Number.isFinite(brEnd) && brEnd > brStart) {
      unpaidBreakMs += brEnd - brStart;
    }
  }

  const netMs = Math.max(0, endMs - startMs - unpaidBreakMs);
  return Math.floor(netMs / 60_000);
}

/**
 * Devuelve una proyección segura del estado de conexión de Square POS (sin exponer tokens cifrados).
 */
export async function getSquareIntegrationStatus(
  adminClient: AdminSupabase,
  organizationId: string,
): Promise<SquareIntegrationStatus> {
  const configured = isSquareConfigured();
  if (!configured) {
    return {
      configured: false,
      connected: false,
      merchantId: null,
      locationIds: [],
      lastSyncAt: null,
      lastError: null,
      tokenExpiresAt: null,
    };
  }

  const { data, error } = await adminClient
    .from('organization_integrations')
    .select('merchant_id, location_ids, last_sync_at, last_error, token_expires_at')
    .eq('organization_id', organizationId)
    .eq('provider', 'square')
    .maybeSingle();

  if (error || !data) {
    return {
      configured: true,
      connected: false,
      merchantId: null,
      locationIds: [],
      lastSyncAt: null,
      lastError: null,
      tokenExpiresAt: null,
    };
  }

  return {
    configured: true,
    connected: true,
    merchantId: data.merchant_id,
    locationIds: data.location_ids ?? [],
    lastSyncAt: data.last_sync_at,
    lastError: data.last_error,
    tokenExpiresAt: data.token_expires_at,
  };
}

/**
 * Obtiene un access_token válido de Square, renovándolo automáticamente si caduca en menos de 5 minutos.
 * Serializa renovaciones concurrentes por organización para evitar invalidar refresh_tokens.
 */
export async function getValidSquareAccessToken(
  adminClient: AdminSupabase,
  organizationId: string,
): Promise<string> {
  const existingLock = refreshLocks.get(organizationId);
  if (existingLock) {
    return existingLock;
  }

  const task = (async () => {
    const config = getSquareConfig();
    const { data: integration, error } = await adminClient
      .from('organization_integrations')
      .select('id, access_token_enc, refresh_token_enc, token_expires_at')
      .eq('organization_id', organizationId)
      .eq('provider', 'square')
      .single();

    if (error || !integration) {
      throw new Error('No hay ninguna integración Square POS activa para esta organización.');
    }

    const expiresMs = integration.token_expires_at
      ? new Date(integration.token_expires_at).getTime()
      : Number.POSITIVE_INFINITY;
    const needsRefresh =
      Boolean(integration.refresh_token_enc) && expiresMs - Date.now() < TOKEN_REFRESH_BUFFER_MS;

    if (!needsRefresh) {
      return decryptSecret(integration.access_token_enc, config.encryptionKey);
    }

    const refreshToken = decryptSecret(integration.refresh_token_enc!, config.encryptionKey);
    const refreshed = await refreshSquareOAuthToken(config, refreshToken);

    const newAccessEnc = encryptSecret(refreshed.access_token, config.encryptionKey);
    const newRefreshEnc = refreshed.refresh_token
      ? encryptSecret(refreshed.refresh_token, config.encryptionKey)
      : integration.refresh_token_enc;

    await adminClient
      .from('organization_integrations')
      .update({
        access_token_enc: newAccessEnc,
        refresh_token_enc: newRefreshEnc,
        token_expires_at: refreshed.expires_at ?? null,
        last_error: null,
      })
      .eq('id', integration.id);

    return refreshed.access_token;
  })();

  refreshLocks.set(organizationId, task);
  try {
    return await task;
  } finally {
    refreshLocks.delete(organizationId);
  }
}

async function resolveSquareFallbackCalendar(
  adminClient: AdminSupabase,
  organizationId: string,
  ownerUserId: string,
): Promise<string> {
  const { data: existing } = await adminClient
    .from('calendars')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('name', 'Turnos Square')
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    return existing.id;
  }

  const { data: created, error } = await adminClient
    .from('calendars')
    .insert({
      user_id: ownerUserId,
      organization_id: organizationId,
      name: 'Turnos Square',
      category: 'work',
      color: '#1E3A8A',
      is_visible: true,
    })
    .select('id')
    .single();

  if (error || !created?.id) {
    throw new Error('No se pudo crear el calendario base "Turnos Square".');
  }
  return created.id;
}

/**
 * Sincroniza empleados, turnos publicados y fichajes de Square POS hacia Daybook de forma idempotente.
 */
export async function syncSquareOrganization(
  adminClient: AdminSupabase,
  organizationId: string,
  options: SquareSyncOptions = {},
): Promise<SquareSyncSummary> {
  const config = getSquareConfig();
  const daysBack = Math.min(Math.max(options.daysBack ?? 14, 1), 31);
  const daysAhead = Math.min(Math.max(options.daysAhead ?? 14, 1), 31);

  const { data: org, error: orgError } = await adminClient
    .from('organizations')
    .select('id, created_by, clock_grace_minutes')
    .eq('id', organizationId)
    .single();

  if (orgError || !org) {
    throw new Error('Organización no encontrada para sincronizar Square POS.');
  }

  const { data: integration, error: intError } = await adminClient
    .from('organization_integrations')
    .select('id, connected_by, location_ids')
    .eq('organization_id', organizationId)
    .eq('provider', 'square')
    .single();

  if (intError || !integration) {
    throw new Error('La organización no tiene Square POS conectado.');
  }

  const fallbackUserId = integration.connected_by ?? org.created_by;
  const graceMinutes = org.clock_grace_minutes ?? 10;

  try {
    const accessToken = await getValidSquareAccessToken(adminClient, organizationId);

    // Actualizar ubicaciones si aún no constan
    let locationIds = integration.location_ids ?? [];
    if (locationIds.length === 0) {
      const locations = await listSquareLocations(config, accessToken);
      locationIds = locations.filter((l) => l.status !== 'INACTIVE').map((l) => l.id);
      if (locationIds.length > 0) {
        await adminClient
          .from('organization_integrations')
          .update({ location_ids: locationIds })
          .eq('id', integration.id);
      }
    }

    const nowMs = Date.now();
    const startIso = new Date(nowMs - daysBack * 86_400_000).toISOString();
    const endIso = new Date(nowMs + daysAhead * 86_400_000).toISOString();
    const nowIso = new Date(nowMs).toISOString();

    // 1. Sincronizar empleados (TeamMember)
    const squareMembers = await searchSquareTeamMembers(config, accessToken, locationIds);
    const { data: existingEmployees } = await adminClient
      .from('employees')
      .select('id, external_id, user_id, legacy_calendar_id, department_id')
      .eq('organization_id', organizationId)
      .eq('external_provider', 'square');

    const employeeByExternalId = new Map<
      string,
      {
        id: string;
        user_id: string | null;
        legacy_calendar_id: string | null;
        department_id: string | null;
      }
    >();
    for (const emp of existingEmployees ?? []) {
      if (emp.external_id) {
        employeeByExternalId.set(emp.external_id, {
          id: emp.id,
          user_id: emp.user_id,
          legacy_calendar_id: emp.legacy_calendar_id,
          department_id: emp.department_id,
        });
      }
    }

    let employeesSynced = 0;
    for (const member of squareMembers) {
      const fullName = formatSquareTeamMemberName(member);
      const existing = employeeByExternalId.get(member.id);

      if (existing) {
        await adminClient
          .from('employees')
          .update({
            full_name: fullName,
            is_active: member.status !== 'INACTIVE',
            external_synced_at: nowIso,
          })
          .eq('id', existing.id);
      } else {
        const { data: inserted } = await adminClient
          .from('employees')
          .insert({
            organization_id: organizationId,
            full_name: fullName,
            is_active: member.status !== 'INACTIVE',
            external_provider: 'square',
            external_id: member.id,
            external_synced_at: nowIso,
            color: '#1E3A8A',
          })
          .select('id, user_id, legacy_calendar_id, department_id')
          .single();

        if (inserted) {
          employeeByExternalId.set(member.id, {
            id: inserted.id,
            user_id: inserted.user_id,
            legacy_calendar_id: inserted.legacy_calendar_id,
            department_id: inserted.department_id,
          });
        }
      }
      employeesSynced += 1;
    }

    // 2. Resolver calendario base para turnos sin legacy_calendar_id
    const fallbackCalendarId =
      locationIds.length > 0
        ? await resolveSquareFallbackCalendar(adminClient, organizationId, fallbackUserId)
        : null;

    // 3. Sincronizar turnos publicados (ScheduledShift)
    let shiftsSynced = 0;
    const syncedShiftByEmployeeId = new Map<
      string,
      Array<{ id: string; start_time: string; end_time: string }>
    >();

    if (locationIds.length > 0 && fallbackCalendarId) {
      const shifts = await searchSquareScheduledShifts(config, accessToken, {
        locationIds,
        startIso,
        endIso,
      });

      const { data: existingEvents } = await adminClient
        .from('events')
        .select('id, external_shift_id')
        .eq('organization_id', organizationId)
        .not('external_shift_id', 'is', null);

      const eventIdByExternalShift = new Map<string, string>();
      for (const ev of existingEvents ?? []) {
        if (ev.external_shift_id) {
          eventIdByExternalShift.set(ev.external_shift_id, ev.id);
        }
      }

      for (const shift of shifts) {
        const details = shift.published_shift_details;
        if (!details?.start_at || !details?.end_at) continue;

        const linkedEmp = details.team_member_id
          ? employeeByExternalId.get(details.team_member_id)
          : undefined;
        const calendarId = linkedEmp?.legacy_calendar_id ?? fallbackCalendarId;
        const eventUserId = linkedEmp?.user_id ?? fallbackUserId;
        const existingEventId = eventIdByExternalShift.get(shift.id);

        const payload = {
          organization_id: organizationId,
          calendar_id: calendarId,
          user_id: eventUserId,
          employee_id: linkedEmp?.id ?? null,
          department_id: linkedEmp?.department_id ?? null,
          external_shift_id: shift.id,
          title: 'Turno Square',
          notes: details.notes ?? null,
          start_time: details.start_at,
          end_time: details.end_at,
        };

        let savedEventId: string | null = existingEventId ?? null;
        if (existingEventId) {
          await adminClient.from('events').update(payload).eq('id', existingEventId);
        } else {
          const { data: inserted } = await adminClient
            .from('events')
            .insert(payload)
            .select('id')
            .single();
          if (inserted?.id) {
            savedEventId = inserted.id;
            eventIdByExternalShift.set(shift.id, inserted.id);
          }
        }

        if (savedEventId && linkedEmp?.id) {
          const list = syncedShiftByEmployeeId.get(linkedEmp.id) ?? [];
          list.push({
            id: savedEventId,
            start_time: details.start_at,
            end_time: details.end_at,
          });
          syncedShiftByEmployeeId.set(linkedEmp.id, list);
        }

        shiftsSynced += 1;
      }
    }

    // 4. Sincronizar fichajes (Timecard)
    let timecardsSynced = 0;
    let overtimeEntriesCreated = 0;

    if (locationIds.length > 0) {
      const timecards = await searchSquareTimecards(config, accessToken, {
        locationIds,
        startIso,
        endIso: nowIso,
      });

      const { data: existingClocks } = await adminClient
        .from('time_clock_entries')
        .select('id, external_id, generated_overtime_id')
        .eq('organization_id', organizationId)
        .eq('external_provider', 'square');

      const clockByExternalId = new Map<
        string,
        { id: string; generated_overtime_id: string | null }
      >();
      for (const clk of existingClocks ?? []) {
        if (clk.external_id) {
          clockByExternalId.set(clk.external_id, {
            id: clk.id,
            generated_overtime_id: clk.generated_overtime_id,
          });
        }
      }

      for (const tc of timecards) {
        const linkedEmp = employeeByExternalId.get(tc.team_member_id);
        if (!linkedEmp) continue;

        const isClosed = tc.status === 'CLOSED' && Boolean(tc.end_at);
        const workedMinutes = isClosed ? computeSquareTimecardWorkedMinutes(tc) : null;

        // Buscar turno planificado coincidente (inicio más cercano en +/- 4 horas)
        const tcStartMs = new Date(tc.start_at).getTime();
        const candidateShifts = syncedShiftByEmployeeId.get(linkedEmp.id) ?? [];
        const matchedShift =
          candidateShifts.find((s) => Math.abs(new Date(s.start_time).getTime() - tcStartMs) <= 4 * 3600_000) ??
          null;

        const overtimeGeneratedMinutes =
          isClosed && tc.end_at && matchedShift
            ? computePlannedVsActualOvertime({
                plannedEndIso: matchedShift.end_time,
                clockOutIso: tc.end_at,
                graceMinutes,
              })
            : 0;

        const existingClock = clockByExternalId.get(tc.id);
        let generatedOvertimeId = existingClock?.generated_overtime_id ?? null;

        if (
          isClosed &&
          linkedEmp.user_id &&
          overtimeGeneratedMinutes >= 1 &&
          !generatedOvertimeId
        ) {
          const entryTz = tc.timezone || 'Europe/Madrid';
          const entryDate = getLocalDateParts(
            new Date(matchedShift?.end_time ?? tc.start_at),
            entryTz,
          ).dateStr;

          const { data: otInserted } = await adminClient
            .from('overtime_entries')
            .insert({
              user_id: linkedEmp.user_id,
              organization_id: organizationId,
              employee_id: linkedEmp.id,
              event_id: matchedShift?.id ?? null,
              entry_date: entryDate,
              entry_type: 'earned',
              minutes: overtimeGeneratedMinutes,
              status: 'pending',
              notes: 'Generado automáticamente desde Square POS (planificado vs. real).',
            })
            .select('id')
            .single();

          if (otInserted?.id) {
            generatedOvertimeId = otInserted.id;
            overtimeEntriesCreated += 1;
          }
        }

        const clockPayload = {
          organization_id: organizationId,
          user_id: linkedEmp.user_id,
          employee_id: linkedEmp.id,
          shift_id: matchedShift?.id ?? null,
          clock_in: tc.start_at,
          clock_out: isClosed ? tc.end_at ?? null : null,
          planned_start: matchedShift?.start_time ?? null,
          planned_end: matchedShift?.end_time ?? null,
          worked_minutes: workedMinutes,
          overtime_generated_minutes: overtimeGeneratedMinutes,
          generated_overtime_id: generatedOvertimeId,
          status: (isClosed ? 'clocked_out' : 'clocked_in') as 'clocked_in' | 'clocked_out',
          external_provider: 'square' as const,
          external_id: tc.id,
          external_synced_at: nowIso,
        };

        if (existingClock) {
          await adminClient
            .from('time_clock_entries')
            .update(clockPayload)
            .eq('id', existingClock.id);
        } else {
          await adminClient.from('time_clock_entries').insert(clockPayload);
        }
        timecardsSynced += 1;
      }
    }

    await adminClient
      .from('organization_integrations')
      .update({ last_sync_at: nowIso, last_error: null })
      .eq('id', integration.id);

    if (options.actorId) {
      await recordAuditEvent(adminClient, {
        organizationId,
        actorId: options.actorId,
        action: 'square_sync_completed',
        entityType: 'organization_integration',
        entityId: integration.id,
        targetType: 'organization_integration',
        targetId: integration.id,
        metadata: {
          employeesSynced,
          shiftsSynced,
          timecardsSynced,
          overtimeEntriesCreated,
        },
      });
    }

    return {
      employeesSynced,
      shiftsSynced,
      timecardsSynced,
      overtimeEntriesCreated,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error desconocido al sincronizar Square.';
    await adminClient
      .from('organization_integrations')
      .update({ last_error: message.slice(0, 500) })
      .eq('id', integration.id);
    throw err;
  }
}

/**
 * Procesa un webhook de Square POS de forma idempotente mediante `square_webhook_events`.
 */
export async function processSquareWebhookEvent(
  adminClient: AdminSupabase,
  envelope: SquareWebhookEnvelope,
  rawBody: string,
): Promise<{ duplicate?: boolean; status: 'processed' | 'ignored' | 'failed' }> {
  const payloadHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');

  const { error: insertError } = await adminClient.from('square_webhook_events').insert({
    event_id: envelope.event_id,
    merchant_id: envelope.merchant_id,
    event_type: envelope.type,
    status: 'processing',
    payload_hash: payloadHash,
  });

  if (insertError) {
    if (insertError.code === '23505') {
      return { duplicate: true, status: 'ignored' };
    }
    throw new Error(`No se pudo registrar el evento de webhook: ${insertError.message}`);
  }

  const { data: integration } = await adminClient
    .from('organization_integrations')
    .select('organization_id')
    .eq('provider', 'square')
    .eq('merchant_id', envelope.merchant_id)
    .maybeSingle();

  if (!integration?.organization_id) {
    await adminClient
      .from('square_webhook_events')
      .update({ status: 'ignored', processed_at: new Date().toISOString() })
      .eq('event_id', envelope.event_id);
    return { status: 'ignored' };
  }

  try {
    if (envelope.type === 'labor.timecard.deleted' && envelope.data?.id) {
      await adminClient
        .from('time_clock_entries')
        .update({ status: 'voided', voided_at: new Date().toISOString() })
        .eq('organization_id', integration.organization_id)
        .eq('external_provider', 'square')
        .eq('external_id', envelope.data.id);
    } else if (
      envelope.type === 'labor.timecard.created' ||
      envelope.type === 'labor.timecard.updated' ||
      envelope.type === 'labor.scheduled_shift.published' ||
      envelope.type === 'team_member.created' ||
      envelope.type === 'team_member.updated'
    ) {
      await syncSquareOrganization(adminClient, integration.organization_id, {
        daysBack: 7,
        daysAhead: 14,
      });
    } else {
      await adminClient
        .from('square_webhook_events')
        .update({ status: 'ignored', processed_at: new Date().toISOString() })
        .eq('event_id', envelope.event_id);
      return { status: 'ignored' };
    }

    await adminClient
      .from('square_webhook_events')
      .update({ status: 'processed', processed_at: new Date().toISOString() })
      .eq('event_id', envelope.event_id);

    return { status: 'processed' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error procesando webhook de Square.';
    await adminClient
      .from('square_webhook_events')
      .update({
        status: 'failed',
        error_message: msg.slice(0, 500),
        processed_at: new Date().toISOString(),
      })
      .eq('event_id', envelope.event_id);
    return { status: 'failed' };
  }
}

/**
 * Revoca el token en Square (mejor esfuerzo) y elimina la integración de la organización.
 */
export async function disconnectSquareIntegration(
  adminClient: AdminSupabase,
  organizationId: string,
  actorId: string,
): Promise<void> {
  const { data: integration } = await adminClient
    .from('organization_integrations')
    .select('id, merchant_id, access_token_enc')
    .eq('organization_id', organizationId)
    .eq('provider', 'square')
    .maybeSingle();

  if (!integration) return;

  if (isSquareConfigured()) {
    try {
      const config = getSquareConfig();
      const accessToken = decryptSecret(integration.access_token_enc, config.encryptionKey);
      await revokeSquareOAuthToken(config, accessToken);
    } catch {
      // Mejor esfuerzo: no bloquear la desconexión si Square no responde.
    }
  }

  await adminClient.from('organization_integrations').delete().eq('id', integration.id);

  await recordAuditEvent(adminClient, {
    organizationId,
    actorId,
    action: 'square_disconnected',
    entityType: 'organization_integration',
    entityId: integration.id,
    targetType: 'organization_integration',
    targetId: integration.id,
    metadata: { merchant_id: integration.merchant_id },
  });
}
