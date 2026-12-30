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
  /** Indica si existen registros de horas extras. */
  hasEntries: boolean;
  /** Alterna la apertura del menú. */
  onToggle: () => void;
  /** Exporta el informe en PDF. */
  onExportPdf: () => void;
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
  hasEntries,
  onToggle,
  onExportPdf,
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
        className="inline-flex min-h-10 select-none items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] shadow-xs transition hover:bg-[#F8FAFC] active:scale-[0.98]"
      >
        {exportingPdf ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E3A8A]" />
        ) : (
          <Download className="h-3.5 w-3.5 text-[#64748B]" />
        )}
        <span>{copiedSummary ? '¡Resumen copiado!' : 'Exportar'}</span>
        <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1.5 w-52 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white py-1 shadow-lg"
        >
          {canExportPdf ? (
            <button
              type="button"
              role="menuitem"
              onClick={onExportPdf}
              className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <FileText className="h-4 w-4 text-[#1E3A8A]" />
              Exportar PDF
            </button>
          ) : null}
          {hasEntries ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={onExportCsv}
                className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                <Download className="h-4 w-4 text-[#64748B]" />
                Excel (CSV)
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={onCopySummary}
                className="flex min-h-10 w-full items-center gap-2.5 px-3.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                <Copy className="h-4 w-4 text-[#64748B]" />
                Copiar resumen
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
