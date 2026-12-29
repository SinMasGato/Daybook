'use client';

import { useState } from 'react';
import { OvertimeLedger } from '@/components/OvertimeLedger';
import { PlannedVsActualPayrollCard } from '@/components/overtime/PlannedVsActualPayrollCard';
import type { PeriodPlannedVsActualPayroll } from '@/lib/services/overtimeService';
import { VacationHolidayCard } from '@/components/overtime/VacationHolidayCard';
import type { HolidayBalanceLoadResult } from '@/lib/services/holidayBalanceService';
import type {
  OvertimeCompensationSummary,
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
  initialCompensationSummary?: OvertimeCompensationSummary;
  initialMonthlySummaries: Record<string, OvertimeSummary>;
  initialPayrollCutoffDay?: number;
  initialHourlyRateCents?: number | null;
  workEvents: WorkEventOption[];
  openNewOnLoad: boolean;
  openRequestOnLoad: boolean;
  quickActionOnLoad?: OvertimeQuickAction;
  initialCutoffReview?: boolean;
  organizations: OrganizationWithRole[];
  activeOrgId?: string | null;
  clockEntries: TimeClockEntryRow[];
  initialYear: number;
  initialHolidayBalance: HolidayBalanceLoadResult;
  periodPayrollSummary?: PeriodPlannedVsActualPayroll | null;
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
  initialCompensationSummary,
  initialMonthlySummaries,
  initialPayrollCutoffDay = 1,
  initialHourlyRateCents = null,
  workEvents,
  openNewOnLoad,
  openRequestOnLoad,
  quickActionOnLoad = null,
  initialCutoffReview = false,
  organizations,
  activeOrgId = null,
  clockEntries,
  initialYear,
  initialHolidayBalance,
  periodPayrollSummary = null,
}: OvertimeWorkspaceProps) {
  const [holidayBalance, setHolidayBalance] =
    useState<HolidayBalanceLoadResult>(initialHolidayBalance);

  return (
    <div className="space-y-6">
      <PlannedVsActualPayrollCard summary={periodPayrollSummary} />
      <OvertimeLedger
        userId={userId}
        timeZone={timeZone}
        entries={entries}
        initialTotalCount={initialTotalCount}
        initialSummary={initialSummary}
        initialCompensationSummary={initialCompensationSummary}
        initialMonthlySummaries={initialMonthlySummaries}
        initialPayrollCutoffDay={initialPayrollCutoffDay}
        initialHourlyRateCents={initialHourlyRateCents}
        workEvents={workEvents}
        openNewOnLoad={openNewOnLoad}
        openRequestOnLoad={openRequestOnLoad}
        quickActionOnLoad={quickActionOnLoad}
        initialCutoffReview={initialCutoffReview}
        organizations={organizations}
        activeOrgId={activeOrgId}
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
