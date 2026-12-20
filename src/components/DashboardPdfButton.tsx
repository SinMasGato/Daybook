'use client';

import { useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import {
  exportDashboardSummaryPdf,
  type CalendarPdfInfo,
  type EventPdfRow,
} from '@/lib/export/pdfReport';

interface DashboardPdfButtonProps {
  dateStr: string;
  timeZone: string;
  userEmail: string;
  todayEvents: EventPdfRow[];
  calendars: CalendarPdfInfo[];
  netMinutes: number;
  earnedMinutes: number;
  usedMinutes: number;
}

export function DashboardPdfButton(props: DashboardPdfButtonProps) {
  const [exporting, setExporting] = useState(false);

  async function handleExport() {
    setExporting(true);
    try {
      await exportDashboardSummaryPdf(props);
    } finally {
      setExporting(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleExport}
      disabled={exporting}
      className="inline-flex min-h-10 shrink-0 select-none items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#172B4D] shadow-xs transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98] disabled:opacity-60"
    >
      {exporting ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0052CC]" />
      ) : (
        <FileText className="h-3.5 w-3.5 text-[#0052CC]" />
      )}
      Exportar PDF
    </button>
  );
}
