'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { OvertimeLedger } from '@/components/OvertimeLedger';
import { QuickCaptureBar } from '@/components/ai/QuickCaptureBar';
import { PlannedVsActualPayrollCard } from '@/components/overtime/PlannedVsActualPayrollCard';
import type { PeriodPlannedVsActualPayroll } from '@/lib/services/overtimeService';
import { VacationHolidayCard } from '@/components/overtime/VacationHolidayCard';
import { AbsencesCard } from '@/components/overtime/AbsencesCard';
import { getLocalDateParts } from '@/lib/time';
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
  weeklyContractHours?: number | null;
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
  weeklyContractHours = null,
}: OvertimeWorkspaceProps) {
  const router = useRouter();
  const [holidayBalance, setHolidayBalance] =
    useState<HolidayBalanceLoadResult>(initialHolidayBalance);
  const todayStr = getLocalDateParts(new Date(), timeZone).dateStr;

  return (
    <div className="space-y-6">
      <QuickCaptureBar onApplied={() => router.refresh()} />
      <PlannedVsActualPayrollCard
        summary={periodPayrollSummary}
        weeklyContractHours={weeklyContractHours}
      />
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
        weeklyContractHours={weeklyContractHours}
      />
      <VacationHolidayCard
        userId={userId}
        initialYear={initialYear}
        initialData={initialHolidayBalance}
        todayDateStr={todayStr}
        timeZone={timeZone}
        workEvents={workEvents}
        onDataChange={setHolidayBalance}
      />
      <AbsencesCard
        userId={userId}
        todayStr={todayStr}
        initialBalance={holidayBalance}
        weeklyContractHours={weeklyContractHours}
        onDataChange={setHolidayBalance}
      />
    </div>
  );
}
