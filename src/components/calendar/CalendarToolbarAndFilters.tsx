'use client';

import {
  ChevronLeft,
  ChevronRight,
  Copy,
  CopyPlus,
  MoreHorizontal,
  Paintbrush,
  Pencil,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];
type DepartmentRow = Database['public']['Tables']['departments']['Row'];
type EmployeeRow = Database['public']['Tables']['employees']['Row'];
type ViewMode = 'day' | 'week' | 'month' | 'matrix';

interface CalendarToolbarAndFiltersProps {
  scope: 'all' | 'org' | 'personal';
  hasOrg: boolean;
  employeeOnly: boolean;
  canManage: boolean;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  canDuplicatePreviousWeek: boolean;
  canCopyOwnWeekSchedule: boolean;
  moreActionsOpen: boolean;
  onToggleMoreActions: () => void;
  onCloseMoreActions: () => void;
  onOpenDuplicateModal: () => void;
  onCopyWeekSchedule: () => void;
  shareFeedback: { type: 'success' | 'error'; text: string } | null;
  visibleScopeWorkCalendars: CalendarRow[];
  ownPersonalCalendars: CalendarRow[];
  orgCalendars: CalendarRow[];
  ownWorkCalendars: CalendarRow[];
  visibleCalendarIds: Set<string>;
  selectedDeptId: string;
  onSelectedDeptIdChange: (deptId: string) => void;
  selectedEmployeeId: string;
  onSelectedEmployeeIdChange: (empId: string) => void;
  employeeSearch: string;
  onEmployeeSearchChange: (search: string) => void;
  filtersSheetOpen: boolean;
  onOpenFiltersSheet: () => void;
  onCloseFiltersSheet: () => void;
  editablePaintCalendarsCount: number;
  paintMode: boolean;
  onTogglePaintMode: () => void;
  onShiftRange: (delta: 1 | -1) => void;
  onGoToToday: () => void;
  departments: DepartmentRow[];
  filteredOrgEmployees: EmployeeRow[];
  onToggleCalendarVisibility: (calendarId: string) => void;
  onOpenCreateCalendarModal: (category: 'work' | 'other') => void;
  onOpenEditCalendarModal: (cal: CalendarRow) => void;
}

/**
 * Barra de vistas, navegación temporal, acciones rápidas y bottom sheet de filtros
 * y visibilidad de calendarios.
 */
export function CalendarToolbarAndFilters({
  scope,
  hasOrg,
  employeeOnly,
  canManage,
  viewMode,
  onViewModeChange,
  canDuplicatePreviousWeek,
  canCopyOwnWeekSchedule,
  moreActionsOpen,
  onToggleMoreActions,
  onCloseMoreActions,
  onOpenDuplicateModal,
  onCopyWeekSchedule,
  shareFeedback,
  visibleScopeWorkCalendars,
  ownPersonalCalendars,
  orgCalendars,
  ownWorkCalendars,
  visibleCalendarIds,
  selectedDeptId,
  onSelectedDeptIdChange,
  selectedEmployeeId,
  onSelectedEmployeeIdChange,
  employeeSearch,
  onEmployeeSearchChange,
  filtersSheetOpen,
  onOpenFiltersSheet,
  onCloseFiltersSheet,
  editablePaintCalendarsCount,
  paintMode,
  onTogglePaintMode,
  onShiftRange,
  onGoToToday,
  departments,
  filteredOrgEmployees,
  onToggleCalendarVisibility,
  onOpenCreateCalendarModal,
  onOpenEditCalendarModal,
}: CalendarToolbarAndFiltersProps) {
  const scopeCals =
    scope === 'all'
      ? [...visibleScopeWorkCalendars, ...ownPersonalCalendars]
      : scope === 'org'
        ? visibleScopeWorkCalendars
        : ownPersonalCalendars;
  const hiddenCount = scopeCals.filter((c) => !visibleCalendarIds.has(c.id)).length;
  const activeFiltersCount =
    (selectedDeptId !== 'all' ? 1 : 0) +
    (selectedEmployeeId !== 'all' ? 1 : 0) +
    (employeeSearch.trim().length > 0 ? 1 : 0) +
    (hiddenCount > 0 ? 1 : 0);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-card p-2 shadow-xs">
        <div className="flex flex-wrap rounded-lg bg-surface-muted p-1">
          {scope !== 'personal' && hasOrg && !employeeOnly ? (
            <button
              type="button"
              onClick={() => onViewModeChange('matrix')}
              className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
                viewMode === 'matrix' ? 'bg-surface-card text-ink shadow-xs' : 'text-ink-subtle'
              }`}
            >
              Cuadrante
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onViewModeChange('day')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
              viewMode === 'day' ? 'bg-surface-card text-ink shadow-xs' : 'text-ink-subtle'
            }`}
          >
            Día
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('week')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
              viewMode === 'week' ? 'bg-surface-card text-ink shadow-xs' : 'text-ink-subtle'
            }`}
          >
            Semana
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('month')}
            className={`min-h-10 rounded-md px-3.5 text-sm font-semibold transition active:scale-[0.98] ${
              viewMode === 'month' ? 'bg-surface-card text-ink shadow-xs' : 'text-ink-subtle'
            }`}
          >
            Mes
          </button>
        </div>

        <div className="flex items-center gap-1">
          {((viewMode === 'week' || viewMode === 'matrix') && canDuplicatePreviousWeek) ||
          canCopyOwnWeekSchedule ? (
            <div className="relative mr-1">
              <button
                type="button"
                aria-label="Más acciones"
                aria-expanded={moreActionsOpen}
                onClick={onToggleMoreActions}
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border-subtle bg-surface-card text-ink shadow-xs transition hover:bg-surface-muted active:scale-[0.96]"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {moreActionsOpen ? (
                <div className="absolute right-0 z-50 mt-1.5 w-56 rounded-xl border border-border-subtle bg-surface-card p-1.5 shadow-lg">
                  {(viewMode === 'week' || viewMode === 'matrix') && canDuplicatePreviousWeek ? (
                    <button
                      type="button"
                      onClick={() => {
                        onCloseMoreActions();
                        onOpenDuplicateModal();
                      }}
                      className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-ink hover:bg-surface-muted"
                    >
                      <CopyPlus className="h-3.5 w-3.5 text-brand-primary" />
                      <span>Duplicar semana anterior</span>
                    </button>
                  ) : null}
                  {canCopyOwnWeekSchedule ? (
                    <button
                      type="button"
                      onClick={() => {
                        onCloseMoreActions();
                        onCopyWeekSchedule();
                      }}
                      className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-ink hover:bg-surface-muted"
                    >
                      <Copy className="h-3.5 w-3.5 text-brand-primary" />
                      <span>
                        {shareFeedback?.type === 'success'
                          ? shareFeedback.text
                          : 'Copiar mi horario'}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            onClick={onOpenFiltersSheet}
            className="mr-1 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-card px-3 text-xs font-semibold text-ink shadow-xs transition hover:bg-surface-muted active:scale-[0.98]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-brand-primary" />
            <span>Filtros</span>
            {activeFiltersCount > 0 ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#1E3A8A] px-1.5 text-[10px] font-bold tabular-nums text-white">
                {activeFiltersCount}
              </span>
            ) : null}
          </button>

          {viewMode === 'month' && editablePaintCalendarsCount > 0 ? (
            <button
              type="button"
              onClick={onTogglePaintMode}
              aria-pressed={paintMode}
              className={`mr-1 inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold shadow-xs transition active:scale-[0.98] ${
                paintMode
                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                  : 'border-border-subtle bg-surface-card text-ink hover:bg-surface-muted'
              }`}
            >
              <Paintbrush className={`h-3.5 w-3.5 ${paintMode ? 'text-white' : 'text-brand-primary'}`} />
              <span>{paintMode ? 'Salir de pintar' : 'Pintar mes'}</span>
            </button>
          ) : null}

          {shareFeedback?.type === 'error' ? (
            <span role="status" className="mr-2 text-xs font-medium text-amber-800">
              {shareFeedback.text}
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => onShiftRange(-1)}
            aria-label="Anterior"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-700 transition hover:bg-stone-100 active:scale-[0.96]"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={onGoToToday}
            className="min-h-11 rounded-xl px-3 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 active:scale-[0.96]"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={() => onShiftRange(1)}
            aria-label="Siguiente"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-stone-700 transition hover:bg-stone-100 active:scale-[0.96]"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      {filtersSheetOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-xs sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Filtros de calendario"
        >
          <div className="max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-border-subtle bg-surface-muted p-4 shadow-xl sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-ink">Filtros y calendarios</h2>
              <button
                type="button"
                onClick={onCloseFiltersSheet}
                aria-label="Cerrar filtros"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-surface-card text-ink-subtle hover:bg-surface-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {scope !== 'personal' ? (
              <div className="space-y-2.5">
                {!hasOrg ? (
                  <p className="text-xs font-medium text-ink-subtle">
                    {scope === 'org'
                      ? 'Mostrando únicamente tus calendarios y turnos de trabajo.'
                      : 'Vista unificada de tus eventos de trabajo y personales.'}
                  </p>
                ) : employeeOnly ? (
                  <p className="text-xs font-medium text-ink-subtle">
                    Mostrando únicamente tus turnos asignados y calendarios propios.
                  </p>
                ) : (
                  <div
                    className={`grid grid-cols-1 gap-2 rounded-xl border border-border-subtle bg-surface-card p-3 shadow-xs ${
                      departments.length > 1 ? 'sm:grid-cols-2' : ''
                    }`}
                  >
                    {departments.length > 1 ? (
                      <div>
                        <label
                          htmlFor="filter-dept"
                          className="mb-1 block text-[11px] font-semibold text-ink-subtle uppercase"
                        >
                          Departamento
                        </label>
                        <select
                          id="filter-dept"
                          value={selectedDeptId}
                          onChange={(e) => {
                            onSelectedDeptIdChange(e.target.value);
                            onSelectedEmployeeIdChange('all');
                          }}
                          className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card sm:text-sm"
                        >
                          <option value="all">Todos</option>
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                          <option value="none">Sin departamento</option>
                        </select>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="min-w-44 flex-1">
                        <label
                          htmlFor="filter-emp"
                          className="mb-1 block text-[11px] font-semibold text-ink-subtle uppercase"
                        >
                          Empleado
                        </label>
                        <select
                          id="filter-emp"
                          value={selectedEmployeeId}
                          onChange={(e) => onSelectedEmployeeIdChange(e.target.value)}
                          className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card sm:text-sm"
                        >
                          <option value="all">Todos ({filteredOrgEmployees.length})</option>
                          {filteredOrgEmployees.map((emp) => (
                            <option key={emp.id} value={emp.id}>
                              {emp.full_name}
                            </option>
                          ))}
                        </select>
                      </div>
                      {filteredOrgEmployees.length > 8 ? (
                        <div className="min-w-40 flex-1">
                          <label
                            htmlFor="filter-search"
                            className="mb-1 block text-[11px] font-semibold text-ink-subtle uppercase"
                          >
                            Buscar
                          </label>
                          <input
                            id="filter-search"
                            type="text"
                            value={employeeSearch}
                            onChange={(e) => onEmployeeSearchChange(e.target.value)}
                            placeholder="Nombre..."
                            className="min-h-10 w-full rounded-lg border border-border-subtle bg-surface-muted px-3 text-base text-ink outline-none focus:border-[#1E3A8A] focus:bg-surface-card sm:text-sm"
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {visibleScopeWorkCalendars.map((cal) => {
                    const active = visibleCalendarIds.has(cal.id);
                    return (
                      <div key={cal.id} className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onToggleCalendarVisibility(cal.id)}
                          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                            active
                              ? 'border-[#1E3A8A]/30 bg-surface-card text-ink shadow-xs'
                              : 'border-dashed border-slate-300 bg-transparent text-ink-subtle opacity-70'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: cal.color }}
                          />
                          {cal.name}
                        </button>
                        {!cal.organization_id || canManage ? (
                          <button
                            type="button"
                            onClick={() => onOpenEditCalendarModal(cal)}
                            aria-label={`Editar calendario ${cal.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle bg-surface-card text-ink-subtle hover:text-ink"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                  {scope === 'all'
                    ? ownPersonalCalendars.map((cal) => {
                        const active = visibleCalendarIds.has(cal.id);
                        return (
                          <button
                            key={cal.id}
                            type="button"
                            onClick={() => onToggleCalendarVisibility(cal.id)}
                            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                              active
                                ? 'border-[#1E3A8A]/30 bg-surface-card text-ink shadow-xs'
                                : 'border-dashed border-slate-300 bg-transparent text-ink-subtle opacity-70'
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: cal.color }}
                            />
                            {cal.name}
                          </button>
                        );
                      })
                    : null}
                  {orgCalendars.length === 0 && ownWorkCalendars.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => onOpenCreateCalendarModal('work')}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-dashed border-[#1E3A8A]/40 bg-surface-card px-3 text-xs font-semibold text-brand-primary hover:bg-blue-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Crear calendario de trabajo
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {ownPersonalCalendars.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {ownPersonalCalendars.map((cal) => {
                      const active = visibleCalendarIds.has(cal.id);
                      return (
                        <div key={cal.id} className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onToggleCalendarVisibility(cal.id)}
                            className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition active:scale-[0.98] ${
                              active
                                ? 'border-[#1E3A8A]/30 bg-surface-card text-ink shadow-xs'
                                : 'border-dashed border-slate-300 bg-transparent text-ink-subtle opacity-70'
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: cal.color }}
                            />
                            {cal.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenEditCalendarModal(cal)}
                            aria-label={`Editar calendario ${cal.name}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border-subtle bg-surface-card text-ink-subtle transition hover:bg-surface-muted hover:text-ink"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                    No tienes calendarios personales aún. Crea uno con el botón «+ Calendario personal».
                  </div>
                )}
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={onCloseFiltersSheet}
                className="min-h-10 rounded-xl bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Aplicar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
