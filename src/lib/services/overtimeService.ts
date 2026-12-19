import type { Database } from '@/types/database';

type OvertimeEntry = Database['public']['Tables']['overtime_entries']['Row'];

export interface OvertimeSummary {
  earnedMinutes: number;
  usedMinutes: number;
  netMinutes: number;
}

export function computeOvertimeSummary(
  entries: Pick<OvertimeEntry, 'entry_type' | 'minutes'>[],
): OvertimeSummary {
  let earnedMinutes = 0;
  let usedMinutes = 0;

  for (const entry of entries) {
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
