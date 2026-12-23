import { z } from 'zod';
import { isSafePushEndpoint } from '@/lib/security/push-endpoint';

export const pushDiagnosticRequestSchema = z
  .object({
    currentEndpoint: z
      .string()
      .min(1)
      .max(2048)
      .refine(isSafePushEndpoint, {
        message: 'El endpoint push debe ser una URL HTTPS externa válida.',
      })
      .optional(),
  })
  .strict();

export type PushDiagnosticRequest = z.infer<typeof pushDiagnosticRequestSchema>;

export interface PushDiagnosticResponse {
  vapidConfigured: boolean;
  device: {
    currentDeviceRegistered: boolean;
    totalSubscriptions: number;
  };
  schema: {
    shiftReminderSchemaReady: boolean;
  };
  preferences: {
    timezone: string;
    timezoneValid: boolean;
    shift1hEnabled: boolean;
    shift30mEnabled: boolean;
    overtimeEnabled: boolean;
  };
  roster: {
    rosterNameConfigured: boolean;
    hasLinkedEmployee: boolean;
    rosterEmployeeMatched: boolean;
    hasOwnWorkCalendar: boolean;
    activeOrganizationCount: number;
  };
  nextShift: {
    title: string;
    startTime: string;
    endTime: string;
    localDate: string;
    localStartTime: string;
    localEndTime: string;
  } | null;
}

export type DiagnosticCheckStatus = 'ok' | 'warning' | 'error';

export type DiagnosticCheckId = 'vapid' | 'device' | 'schema' | 'roster' | 'nextShift';

export interface DiagnosticCheckItem {
  id: DiagnosticCheckId;
  label: string;
  status: DiagnosticCheckStatus;
  statusLabel: 'Correcto' | 'Atención' | 'Error';
  detail: string;
}

export interface LocalPushCapabilities {
  isStandalone: boolean;
  pushSupported: boolean;
  swActive: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  pushActive: boolean;
  vapidKeyMatches: boolean;
}

const STATUS_LABELS: Record<DiagnosticCheckStatus, DiagnosticCheckItem['statusLabel']> = {
  ok: 'Correcto',
  warning: 'Atención',
  error: 'Error',
};

function makeCheck(
  id: DiagnosticCheckId,
  label: string,
  status: DiagnosticCheckStatus,
  detail: string,
): DiagnosticCheckItem {
  return {
    id,
    label,
    status,
    statusLabel: STATUS_LABELS[status],
    detail,
  };
}

/**
 * Valida que una cadena sea una zona horaria IANA soportada por `Intl.DateTimeFormat`.
 */
export function isValidIanaTimezone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function evaluateVapidCheck(
  local: LocalPushCapabilities,
  server: PushDiagnosticResponse,
): DiagnosticCheckItem {
  if (!server.vapidConfigured) {
    return makeCheck(
      'vapid',
      'Servidor VAPID',
      'error',
      'Faltan las claves VAPID en el servidor. Revisa la configuración de entorno.',
    );
  }
  if (local.pushActive && !local.vapidKeyMatches) {
    return makeCheck(
      'vapid',
      'Servidor VAPID',
      'warning',
      'La clave VAPID de este dispositivo no coincide con la del servidor. Desactiva y vuelve a activar los avisos.',
    );
  }
  return makeCheck(
    'vapid',
    'Servidor VAPID',
    'ok',
    'Claves VAPID configuradas correctamente.',
  );
}

function evaluateDeviceCheck(
  local: LocalPushCapabilities,
  server: PushDiagnosticResponse,
): DiagnosticCheckItem {
  if (!local.pushSupported) {
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'error',
      'Este navegador no admite notificaciones Push web.',
    );
  }
  if (local.notificationPermission === 'denied') {
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'error',
      'Permiso bloqueado en iOS o en el navegador. Habilita las notificaciones en los Ajustes del dispositivo.',
    );
  }
  if (!local.isStandalone) {
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'warning',
      'Abre Daybook desde el icono de la pantalla de inicio para recibir avisos Push en iPhone.',
    );
  }
  if (!local.swActive && local.pushActive) {
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'warning',
      'El Service Worker no está activo. Recarga la app o vuelve a activar los avisos.',
    );
  }
  if (local.pushActive && !server.device.currentDeviceRegistered) {
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'warning',
      'Desincronización detectada: este dispositivo figura activo localmente, pero no está registrado en el servidor. Pulsa "Desactivar avisos" y vuelve a activarlos.',
    );
  }
  if (!local.pushActive) {
    const otherHint =
      server.device.totalSubscriptions > 0
        ? ` (tienes ${server.device.totalSubscriptions} suscripción/es en otros dispositivos)`
        : '';
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'warning',
      `Este dispositivo no tiene avisos activados${otherHint}. Pulsa "Activar avisos en este iPhone".`,
    );
  }
  if (!local.vapidKeyMatches) {
    return makeCheck(
      'device',
      'Dispositivo registrado en servidor',
      'warning',
      'La suscripción local usa una clave VAPID antigua. Desactiva y vuelve a activar los avisos para renovarla.',
    );
  }
  return makeCheck(
    'device',
    'Dispositivo registrado en servidor',
    'ok',
    `Dispositivo sincronizado y registrado (${server.device.totalSubscriptions} dispositivo/s activo/s).`,
  );
}

function evaluateSchemaCheck(server: PushDiagnosticResponse): DiagnosticCheckItem {
  if (!server.schema.shiftReminderSchemaReady) {
    return makeCheck(
      'schema',
      'Esquema de avisos 1h / 30m',
      'warning',
      'Pendiente aplicar la migración 015 en Supabase para personalizar avisos 1h y 30m; se usan los valores por defecto (activos).',
    );
  }
  if (!server.preferences.timezoneValid) {
    return makeCheck(
      'schema',
      'Esquema de avisos 1h / 30m',
      'error',
      `La zona horaria "${server.preferences.timezone}" no es válida. Corrígela en Preferencias (ej. Europe/Madrid) y guarda.`,
    );
  }
  if (!server.preferences.shift1hEnabled && !server.preferences.shift30mEnabled) {
    return makeCheck(
      'schema',
      'Esquema de avisos 1h / 30m',
      'warning',
      'Los avisos previos de 1h y 30m están desactivados en Preferencias. Activa al menos uno para recibir recordatorios antes del turno.',
    );
  }
  const s1h = server.preferences.shift1hEnabled ? 'activo' : 'desactivado';
  const s30m = server.preferences.shift30mEnabled ? 'activo' : 'desactivado';
  return makeCheck(
    'schema',
    'Esquema de avisos 1h / 30m',
    'ok',
    `Esquema listo (${server.preferences.timezone}). Aviso 1h: ${s1h} · Aviso 30m: ${s30m}.`,
  );
}

function evaluateRosterCheck(server: PushDiagnosticResponse): DiagnosticCheckItem {
  const {
    rosterNameConfigured,
    hasLinkedEmployee,
    rosterEmployeeMatched,
    hasOwnWorkCalendar,
    activeOrganizationCount,
  } = server.roster;

  if (hasLinkedEmployee || rosterEmployeeMatched) {
    const parts: string[] = [];
    if (hasLinkedEmployee) parts.push('empleado vinculado');
    if (rosterEmployeeMatched) parts.push('nombre encontrado en el cuadrante');
    return makeCheck(
      'roster',
      'Vinculación / nombre en cuadrante',
      'ok',
      `Vinculación activa (${parts.join(' y ')}) en ${activeOrganizationCount} equipo/s.`,
    );
  }

  if (activeOrganizationCount > 0 && rosterNameConfigured) {
    return makeCheck(
      'roster',
      'Vinculación / nombre en cuadrante',
      'warning',
      `Perteneces a ${activeOrganizationCount} equipo/s, pero ningún empleado sin cuenta coincide con tu nombre en el cuadrante. Solo se detectarán turnos cuyo título contenga esa palabra.`,
    );
  }

  if (activeOrganizationCount > 0 && !rosterNameConfigured) {
    return makeCheck(
      'roster',
      'Vinculación / nombre en cuadrante',
      'warning',
      'Tienes equipo activo pero no estás vinculado ni configuraste "Nombre en el cuadrante". Escríbelo en Preferencias y guarda para recibir avisos del horario compartido.',
    );
  }

  if (hasOwnWorkCalendar) {
    return makeCheck(
      'roster',
      'Vinculación / nombre en cuadrante',
      'ok',
      'Calendario de trabajo propio configurado.',
    );
  }

  return makeCheck(
    'roster',
    'Vinculación / nombre en cuadrante',
    'warning',
    'No hay calendario de trabajo propio ni vínculo con equipo. Crea un calendario de trabajo o configura tu nombre en el cuadrante.',
  );
}

function evaluateNextShiftCheck(server: PushDiagnosticResponse): DiagnosticCheckItem {
  if (server.nextShift) {
    return makeCheck(
      'nextShift',
      'Próximo turno en los próximos 7 días',
      'ok',
      `Detectado: "${server.nextShift.title}" el ${server.nextShift.localDate} (${server.nextShift.localStartTime} - ${server.nextShift.localEndTime}).`,
    );
  }
  return makeCheck(
    'nextShift',
    'Próximo turno en los próximos 7 días',
    'warning',
    'No hay turnos de trabajo detectados en los próximos 7 días. Si esperabas un turno, revisa tu calendario de trabajo o tu nombre en el cuadrante.',
  );
}

/**
 * Evalúa las 5 comprobaciones de diagnóstico combinando el estado local del navegador
 * y la respuesta segura del servidor.
 */
export function evaluateDiagnosticChecks(
  local: LocalPushCapabilities,
  server: PushDiagnosticResponse,
): DiagnosticCheckItem[] {
  return [
    evaluateVapidCheck(local, server),
    evaluateDeviceCheck(local, server),
    evaluateSchemaCheck(server),
    evaluateRosterCheck(server),
    evaluateNextShiftCheck(server),
  ];
}
