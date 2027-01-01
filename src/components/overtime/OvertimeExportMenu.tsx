'use client';

import type { RefObject } from 'react';
import { ChevronDown, Copy, Download, FileText, Loader2 } from 'lucide-react';

interface OvertimeExportMenuProps {
  /** Referencia al contenedor para cierre al hacer clic fuera. */
  menuRef: RefObject<HTMLDivElement | null>;
  /** Indica si el menú desplegable está abierto. */
  open: boolean;
  /** Indica si se está generando el PDF. */
  exportingPdf: boolean;
  /** Indica si se acaba de copiar el resumen al portapapeles. */
  copiedSummary: boolean;
  /** Indica si hay permiso/datos para exportar PDF. */
  canExportPdf: boolean;
  /** Indica si se puede exportar la hoja mensual de registro horario. */
  canExportTimesheetPdf?: boolean;
  /** Indica si existen registros de horas extras. */
  hasEntries: boolean;
  /** Indica si se incluye resumen neutro de bajas/ausencias en PDF. */
  includeAbsencesSummary?: boolean;
  /** Alterna la inclusión del resumen de bajas/ausencias en PDF. */
  onToggleIncludeAbsences?: (checked: boolean) => void;
  /** Alterna la apertura del menú. */
  onToggle: () => void;
  /** Exporta el informe en PDF. */
  onExportPdf: () => void;
  /** Exporta la hoja mensual de registro horario en PDF. */
  onExportTimesheetPdf?: () => void;
  /** Exporta el listado en CSV. */
  onExportCsv: () => void;
  /** Copia el resumen mensual para WhatsApp/portapapeles. */
  onCopySummary: () => void;
}

/**
 * Menú desplegable de exportación de horas extras (PDF, CSV y resumen copiable).
 */
export function OvertimeExportMenu({
  menuRef,
  open,
  exportingPdf,
  copiedSummary,
  canExportPdf,
  canExportTimesheetPdf = false,
  hasEntries,
  includeAbsencesSummary = false,
  onToggleIncludeAbsences,
  onToggle,
  onExportPdf,
  onExportTimesheetPdf,
  onExportCsv,
  onCopySummary,
}: OvertimeExportMenuProps) {
  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={onToggle}
        className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2 text-xs font-semibold text-ink shadow-xs transition hover:bg-surface-muted active:scale-[0.98]"
      >
        {exportingPdf ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" />
        ) : (
          <Download className="h-3.5 w-3.5 text-ink-subtle" />
        )}
        <span>{copiedSummary ? '¡Resumen copiado!' : 'Exportar'}</span>
        <ChevronDown className="h-3.5 w-3.5 text-ink-subtle" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1.5 w-52 overflow-hidden rounded-xl border border-border-subtle bg-surface-card py-1 shadow-lg"
        >
                  {canExportPdf ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={onExportPdf}
                        className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-ink hover:bg-surface-muted"
                      >
                        <FileText className="h-4 w-4 text-brand-primary" />
                        Exportar PDF
                      </button>
                      {canExportTimesheetPdf && onExportTimesheetPdf ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={onExportTimesheetPdf}
                          className="flex min-h-10 w-full items-center gap-2.5 border-t border-border-subtle px-3.5 text-left text-xs font-semibold text-ink hover:bg-surface-muted"
                        >
                          <FileText className="h-4 w-4 text-emerald-600" />
                          Registro horario (PDF)
                        </button>
                      ) : null}
                      {onToggleIncludeAbsences ? (
                        <label className="flex cursor-pointer items-center gap-2 border-t border-border-subtle px-3.5 py-2 text-[11px] text-ink-muted hover:bg-surface-muted">
                          <input
                            type="checkbox"
                            checked={includeAbsencesSummary}
                            onChange={(e) => onToggleIncludeAbsences(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-brand-primary"
                          />
                          <span>Incluir resumen neutro de bajas y ausencias en PDF</span>
                        </label>
                      ) : null}
                    </>
                  ) : null}
          {hasEntries ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={onExportCsv}
                className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                <Download className="h-4 w-4 text-ink-subtle" />
                Excel (CSV)
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={onCopySummary}
                className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                <Copy className="h-4 w-4 text-ink-subtle" />
                Copiar resumen
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
