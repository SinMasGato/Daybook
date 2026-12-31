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
      className="inline-flex min-h-10 shrink-0 select-none items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98] disabled:opacity-60"
    >
      {exporting ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" />
      ) : (
        <FileText className="h-3.5 w-3.5 text-brand-primary" />
      )}
      Exportar PDF
    </button>
  );
}
