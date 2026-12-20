import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import type { Result } from '@/lib/types/result';
import { formatMinutesToHoursMinutes } from '@/lib/time';
import { recordAuditEvent } from '@/lib/services/auditService';

type OvertimeEntry = Database['public']['Tables']['overtime_entries']['Row'];

export interface OvertimeSummary {
  earnedMinutes: number;
  usedMinutes: number;
  netMinutes: number;
}

export interface OvertimeCsvEntry {
  entry_date: string;
  entry_type: 'earned' | 'used';
  minutes: number;
  status?: string;
  notes: string | null;
}

const CSV_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/**
 * Neutraliza fórmulas peligrosas para Excel/LibreOffice (CSV/Formula Injection)
 * y escapa comillas dobles según RFC 4180.
 */
export function sanitizeCsvCell(value: string): string {
  const trimmed = value.trimStart();
  const safeValue =
    trimmed.length > 0 && CSV_FORMULA_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
      ? `'${value}`
      : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

/**
 * Genera un CSV compatible con Excel en español (BOM UTF-8 y separador ';').
 */
export function buildOvertimeCsv(entries: OvertimeCsvEntry[]): string {
  const header = ['Fecha', 'Tipo', 'Duracion', 'Minutos', 'Estado', 'Notas'].join(';');
  const rows = entries.map((entry) => {
    const tipo = entry.entry_type === 'earned' ? 'Ganadas' : 'Disfrutadas';
    const sign = entry.entry_type === 'earned' ? '+' : '-';
    const duracion = `${sign}${formatMinutesToHoursMinutes(entry.minutes)}`;
    const minutos = String(entry.entry_type === 'earned' ? entry.minutes : -entry.minutes);
    const estado =
      entry.status === 'pending'
        ? 'Pendiente'
        : entry.status === 'rejected'
          ? 'Rechazada'
          : 'Aprobada';
    const notas = entry.notes ?? '';

    return [
      sanitizeCsvCell(entry.entry_date),
      sanitizeCsvCell(tipo),
      sanitizeCsvCell(duracion),
      sanitizeCsvCell(minutos),
      sanitizeCsvCell(estado),
      sanitizeCsvCell(notas),
    ].join(';');
  });

  return `\uFEFF${[header, ...rows].join('\n')}`;
}

export function computeOvertimeSummary(
  entries: Array<Pick<OvertimeEntry, 'entry_type' | 'minutes'> & { status?: string }>,
): OvertimeSummary {
  let earnedMinutes = 0;
  let usedMinutes = 0;

  for (const entry of entries) {
    if (entry.status === 'rejected') continue;
    if (entry.entry_type === 'earned') {
      earnedMinutes += entry.minutes;
    } else {
      usedMinutes += entry.minutes;
    }
  }

  return {
    earnedMinutes,
    usedMinutes,
    netMinutes: earnedMinutes - usedMinutes,
  };
}

export async function reviewOvertimeEntry(
  supabase: SupabaseClient<Database>,
  entryId: string,
  status: 'approved' | 'rejected',
  reviewerId: string,
): Promise<Result<void>> {
  const { error } = await supabase
    .from('overtime_entries')
    .update({
      status,
      reviewed_by: reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', entryId);

  if (error) {
    return { ok: false, error: 'No se pudo actualizar el estado de la solicitud.' };
  }

  await recordAuditEvent(supabase, {
    actorId: reviewerId,
    action: `overtime_${status}`,
    entityType: 'overtime_entry',
    entityId: entryId,
    metadata: { status },
  });

  return { ok: true, data: undefined };
}
