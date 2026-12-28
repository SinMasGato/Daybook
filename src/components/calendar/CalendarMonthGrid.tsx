'use client';

import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type EventRow = Omit<Database['public']['Tables']['events']['Row'], 'created_at'> & { created_at?: string };

export interface CalendarMonthGridProps {
  monthLabel: string;
  days: Array<string | null>;
  selectedDate: string;
  todayStr: string;
  eventsByDate: Map<string, EventRow[]>;
  calendarMap: Map<string, CalendarRow>;
  onSelectDate: (dateStr: string) => void;
  paintMode?: boolean;
  paintedDates?: ReadonlySet<string>;
  paintAccentColor?: string;
  onTogglePaintDate?: (dateStr: string) => void;
}

export function CalendarMonthGrid({
  monthLabel,
  days,
  selectedDate,
  todayStr,
  eventsByDate,
  calendarMap,
  onSelectDate,
  paintMode = false,
  paintedDates,
  paintAccentColor = '#1E3A8A',
  onTogglePaintDate,
}: CalendarMonthGridProps) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 shadow-xs">
      <h2 className="mb-3 text-center text-sm font-semibold text-[#0F172A]">
        {monthLabel}
      </h2>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-stone-500">
        {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((dateStr, idx) => {
          if (!dateStr) return <div key={`empty-${idx}`} />;
          const dayEvents = eventsByDate.get(dateStr) ?? [];
          const distinctCalendars = Array.from(
            new Map(
              dayEvents
                .map((ev) => calendarMap.get(ev.calendar_id))
                .filter((cal): cal is CalendarRow => Boolean(cal))
                .map((cal) => [cal.id, cal]),
            ).values(),
          );
          const visibleDots = distinctCalendars.slice(0, 4);
          const extraCount = distinctCalendars.length - visibleDots.length;
          const isSelected = dateStr === selectedDate;
          const isToday = dateStr === todayStr;
          const isPainted = Boolean(paintMode && paintedDates?.has(dateStr));

          return (
            <button
              key={dateStr}
              type="button"
              aria-pressed={paintMode ? isPainted : undefined}
              onClick={() => {
                if (paintMode) {
                  onTogglePaintDate?.(dateStr);
                  return;
                }
                onSelectDate(dateStr);
              }}
              style={
                isPainted
                  ? {
                      borderColor: paintAccentColor,
                      backgroundColor: `${paintAccentColor}1A`,
                    }
                  : undefined
              }
              className={`relative flex min-h-14 flex-col items-center justify-start rounded-xl px-1 pt-1.5 pb-1 text-sm font-medium tabular-nums transition ${
                isPainted
                  ? 'border-2 text-[#0F172A] shadow-xs'
                  : paintMode
                    ? 'border border-dashed border-[#CBD5E1] text-[#0F172A] hover:bg-[#F8FAFC]'
                    : isSelected
                      ? 'bg-[#0F172A] text-white shadow-xs'
                      : 'text-[#0F172A] hover:bg-[#F8FAFC]'
              }`}
            >
              {isPainted ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 h-2 w-2 rounded-full"
                  style={{ backgroundColor: paintAccentColor }}
                />
              ) : null}
              <span
                className={`inline-flex h-7 w-7 items-center justify-center rounded-full ${
                  isToday && (!isSelected || paintMode)
                    ? 'bg-[#1E3A8A] text-xs font-bold text-white'
                    : ''
                }`}
              >
                {Number(dateStr.slice(8, 10))}
              </span>
              {visibleDots.length > 0 ? (
                <div className="mt-1 flex max-w-full flex-wrap items-center justify-center gap-0.5">
                  {visibleDots.map((cal) => (
                    <span
                      key={cal.id}
                      className={`h-1.5 w-2.5 rounded-full ${isSelected && !paintMode ? 'ring-1 ring-white/80' : ''}`}
                      style={{ backgroundColor: cal.color }}
                    />
                  ))}
                  {extraCount > 0 ? (
                    <span
                      className={`text-[9px] leading-none font-semibold tabular-nums ${
                        isSelected && !paintMode ? 'text-slate-200' : 'text-[#64748B]'
                      }`}
                    >
                      +{extraCount}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
