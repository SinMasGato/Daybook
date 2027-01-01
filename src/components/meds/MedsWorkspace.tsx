'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CalendarCheck2, NotebookPen, Pill } from 'lucide-react';
import type { Database } from '@/types/database';
import type {
  MedicationAdherenceSummary,
  MedicationDayStripItem,
  MedsTab,
} from '@/lib/services/medicationAdherenceService';
import type { PersonalNoteRow } from '@/lib/services/personalNotesService';
import { MedsChecklist } from '@/components/MedsChecklist';
import { PersonalNotesCard } from '@/components/PersonalNotesCard';

export interface MedsWorkspaceProps {
  initialTab: MedsTab;
  userId: string;
  timeZone: string;
  logDate: string;
  todayDateStr: string;
  medications: Database['public']['Tables']['medications']['Row'][];
  initialLogs: Database['public']['Tables']['medication_logs']['Row'][];
  focusNext: boolean;
  initialNowTimeStr: string;
  initialNotes: PersonalNoteRow[];
  notesSchemaPending: boolean;
  notesLoadError: string | null;
  adherenceSummary: MedicationAdherenceSummary;
  weekStrip?: MedicationDayStripItem[];
}

const TABS: Array<{ id: MedsTab; label: string; icon: typeof Pill }> = [
  { id: 'today', label: 'Hoy', icon: CalendarCheck2 },
  { id: 'catalog', label: 'Catálogo', icon: Pill },
  { id: 'notes', label: 'Bitácora', icon: NotebookPen },
];

export function MedsWorkspace({
  initialTab,
  userId,
  timeZone,
  logDate,
  todayDateStr,
  medications,
  initialLogs,
  focusNext,
  initialNowTimeStr,
  initialNotes,
  notesSchemaPending,
  notesLoadError,
  adherenceSummary,
  weekStrip,
}: MedsWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<MedsTab>(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#personal-notes') {
      return 'notes';
    }
    return initialTab;
  });

  useEffect(() => {
    function handleHashChange() {
      if (window.location.hash === '#personal-notes') {
        setActiveTab('notes');
      }
    }
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  function selectTab(nextTab: MedsTab) {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', nextTab);
      if (nextTab !== 'notes' && url.hash === '#personal-notes') {
        url.hash = '';
      }
      window.history.replaceState(null, '', url.toString());
    }
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Secciones de medicación y bitácora"
        className="grid grid-cols-3 gap-1.5 rounded-xl border border-border-subtle bg-surface-muted p-1"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => selectTab(tab.id)}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition sm:text-sm ${
                isSelected
                  ? 'bg-surface-card text-ink shadow-xs ring-1 ring-[#E2E8F0]'
                  : 'text-ink-subtle hover:text-ink'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'today' ? (
        <MedsChecklist
          sectionMode="today"
          userId={userId}
          timeZone={timeZone}
          logDate={logDate}
          todayDateStr={todayDateStr}
          medications={medications}
          initialLogs={initialLogs}
          focusNext={focusNext}
          initialNowTimeStr={initialNowTimeStr}
          weekStrip={weekStrip}
        />
      ) : null}

      {activeTab === 'catalog' ? (
        <MedsChecklist
          sectionMode="catalog"
          userId={userId}
          timeZone={timeZone}
          logDate={logDate}
          todayDateStr={todayDateStr}
          medications={medications}
          initialLogs={initialLogs}
          focusNext={false}
          initialNowTimeStr={initialNowTimeStr}
        />
      ) : null}

      {activeTab === 'notes' ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <Link
              href="/notes"
              className="inline-flex items-center rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 text-xs font-semibold text-brand-primary transition hover:bg-surface-muted"
            >
              Abrir en vista dedicada (/notes)
            </Link>
          </div>
          <PersonalNotesCard
          userId={userId}
          todayDateStr={todayDateStr}
          initialNotes={initialNotes}
          schemaPending={notesSchemaPending}
          loadError={notesLoadError}
          adherenceSummary={adherenceSummary}
        />
        </div>
      ) : null}
    </div>
  );
}
