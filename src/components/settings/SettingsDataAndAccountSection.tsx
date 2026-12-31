'use client';

import Link from 'next/link';
import {
  CalendarPlus,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';

interface SettingsDataAndAccountSectionProps {
  userEmail: string;
  icalToken: string | null;
  icalBusy: boolean;
  copiedIcal: boolean;
  icalMessage: string | null;
  backingUp: boolean;
  backingUpPdf: boolean;
  backupMessage: string | null;
  signingOut: boolean;
  onGenerateOrRotateIcal: () => void;
  onCopyIcalUrl: () => void;
  onRevokeIcal: () => void;
  onDownloadBackup: () => void;
  onDownloadBackupPdf: () => void;
  onSignOut: () => void;
}

export function SettingsDataAndAccountSection({
  userEmail,
  icalToken,
  icalBusy,
  copiedIcal,
  icalMessage,
  backingUp,
  backingUpPdf,
  backupMessage,
  signingOut,
  onGenerateOrRotateIcal,
  onCopyIcalUrl,
  onRevokeIcal,
  onDownloadBackup,
  onDownloadBackupPdf,
  onSignOut,
}: SettingsDataAndAccountSectionProps) {
  return (
    <>
      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[#5E6C84] uppercase">
          <CalendarPlus className="h-3.5 w-3.5" />
          Suscripción a Calendario (.ics)
        </h2>
        <div className="divide-y divide-[#EBECF0] rounded-xl border border-border-subtle bg-surface-card shadow-xs">
          <p className="p-4 text-sm text-[#5E6C84]">
            Sincroniza tus turnos de Daybook en modo solo lectura dentro de Apple Calendar (iPhone) o Google Calendar sin OAuth.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 p-4">
            {!icalToken ? (
              <button
                type="button"
                disabled={icalBusy}
                onClick={onGenerateOrRotateIcal}
                className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-4 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
              >
                {icalBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4 text-brand-primary" />}
                Activar enlace privado .ics
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onCopyIcalUrl}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-4 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted"
                >
                  {copiedIcal ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4 text-brand-primary" />}
                  {copiedIcal ? 'Enlace copiado' : 'Copiar URL .ics'}
                </button>
                <button
                  type="button"
                  disabled={icalBusy}
                  onClick={onGenerateOrRotateIcal}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-3.5 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                >
                  <RefreshCw className="h-4 w-4 text-ink-subtle" />
                  Rotar enlace
                </button>
                <button
                  type="button"
                  disabled={icalBusy}
                  onClick={onRevokeIcal}
                  className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Revocar
                </button>
              </>
            )}
          </div>
          {icalMessage ? (
            <p className="px-4 py-3 text-sm font-medium text-[#006644]">{icalMessage}</p>
          ) : null}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[#5E6C84] uppercase">
          <Download className="h-3.5 w-3.5" />
          Copia de seguridad y exportación
        </h2>
        <div className="divide-y divide-[#EBECF0] rounded-xl border border-border-subtle bg-surface-card shadow-xs">
          <p className="p-4 text-sm text-[#5E6C84]">
            Descarga tus calendarios, turnos y horas extras en JSON técnico o en informe PDF listo para compartir.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 p-4">
            <button
              type="button"
              onClick={onDownloadBackup}
              disabled={backingUp || backingUpPdf}
              className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-4 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98] disabled:opacity-50"
            >
              {backingUp ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4 text-ink-subtle" />
              )}
              Descargar JSON
            </button>
            <button
              type="button"
              onClick={onDownloadBackupPdf}
              disabled={backingUp || backingUpPdf}
              className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-border-subtle bg-surface-card px-4 py-2 text-sm font-semibold text-ink transition hover:bg-surface-muted active:scale-[0.98] disabled:opacity-50"
            >
              {backingUpPdf ? (
                <Loader2 className="h-4 w-4 animate-spin text-brand-primary" />
              ) : (
                <FileText className="h-4 w-4 text-brand-primary" />
              )}
              Descargar informe (PDF)
            </button>
            {backupMessage ? <span className="text-sm font-medium text-emerald-700">{backupMessage}</span> : null}
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="px-2 text-xs font-semibold tracking-wider text-ink-subtle uppercase">
          Cuenta y sesión
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">Sesión iniciada</p>
            <p className="truncate text-xs text-ink-subtle">{userEmail}</p>
          </div>
          <button
            type="button"
            disabled={signingOut}
            onClick={onSignOut}
            className="inline-flex min-h-11 select-none items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 active:scale-[0.98] disabled:opacity-50"
          >
            {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            Cerrar sesión
          </button>
        </div>
      </section>

      <div className="flex items-center justify-center gap-3 pt-1 text-xs text-ink-subtle">
        <Link href="/privacy" className="underline-offset-2 hover:text-[#2D6A4F] hover:underline">
          Privacidad
        </Link>
        <span>·</span>
        <Link href="/terms" className="underline-offset-2 hover:text-[#2D6A4F] hover:underline">
          Condiciones
        </Link>
      </div>
    </>
  );
}
