'use client';

import { useState } from 'react';
import { OvertimeLedger } from '@/components/OvertimeLedger';
import { VacationHolidayCard } from '@/components/overtime/VacationHolidayCard';
import type { HolidayBalanceLoadResult } from '@/lib/services/holidayBalanceService';
import type {
  OvertimeQuickAction,
  OvertimeSummary,
  WorkEventOption,
} from '@/lib/services/overtimeService';
import type { OrganizationWithRole } from '@/lib/services/organizationService';
import type { TimeClockEntryRow } from '@/lib/services/timeClockService';
import type { Database } from '@/types/database';

type OvertimeRow = Database['public']['Tables']['overtime_entries']['Row'];

interface OvertimeWorkspaceProps {
  userId: string;
  timeZone: string;
  entries: OvertimeRow[];
  initialTotalCount: number;
  initialSummary: OvertimeSummary;
  initialMonthlySummaries: Record<string, OvertimeSummary>;
  workEvents: WorkEventOption[];
  openNewOnLoad: boolean;
  openRequestOnLoad: boolean;
  quickActionOnLoad?: OvertimeQuickAction;
  organizations: OrganizationWithRole[];
  clockEntries: TimeClockEntryRow[];
  initialYear: number;
  initialHolidayBalance: HolidayBalanceLoadResult;
}

/**
 * Coordinador cliente que sincroniza el saldo de vacaciones y festivos
 * entre la tarjeta anual y el menú de exportación PDF de horas extras
 * sin perder el año seleccionado en el cliente.
 */
export function OvertimeWorkspace({
  userId,
  timeZone,
  entries,
  initialTotalCount,
  initialSummary,
  initialMonthlySummaries,
  workEvents,
  openNewOnLoad,
  openRequestOnLoad,
  quickActionOnLoad = null,
  organizations,
  clockEntries,
  initialYear,
  initialHolidayBalance,
}: OvertimeWorkspaceProps) {
  const [holidayBalance, setHolidayBalance] =
    useState<HolidayBalanceLoadResult>(initialHolidayBalance);

  return (
    <div className="space-y-6">
      <OvertimeLedger
        userId={userId}
        timeZone={timeZone}
        entries={entries}
        initialTotalCount={initialTotalCount}
        initialSummary={initialSummary}
        initialMonthlySummaries={initialMonthlySummaries}
        workEvents={workEvents}
        openNewOnLoad={openNewOnLoad}
        openRequestOnLoad={openRequestOnLoad}
        quickActionOnLoad={quickActionOnLoad}
        organizations={organizations}
        clockEntries={clockEntries}
        holidayBalance={holidayBalance}
      />
      <VacationHolidayCard
        userId={userId}
        initialYear={initialYear}
        initialData={initialHolidayBalance}
        onDataChange={setHolidayBalance}
      />
    </div>
  );
}
