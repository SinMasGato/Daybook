'use client';

import { useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Link2, Loader2, QrCode, RefreshCw, Trash2, X } from 'lucide-react';

interface EmployeeShareLinkModalProps {
  employee: { id: string; full_name: string };
  onClose: () => void;
}

export function EmployeeShareLinkModal({
  employee,
  onClose,
}: EmployeeShareLinkModalProps) {
  const [loading, setLoading] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState(false);

  async function handleGenerateLink() {
    setLoading(true);
    setError(null);
    setRevokedNotice(false);
    setCopied(false);
    try {
      const res = await fetch(`/api/employees/${employee.id}/share-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresInDays: 90 }),
      });

      const body = (await res.json().catch(() => null)) as {
        shareUrl?: string;
        expiresAt?: string | null;
        error?: string;
      } | null;

      if (!res.ok || !body?.shareUrl) {
        setError(body?.error ?? 'No se pudo generar el enlace compartido.');
        return;
      }

      const dataUrl = await QRCode.toDataURL(body.shareUrl, {
        width: 240,
        margin: 2,
      });

      setShareUrl(body.shareUrl);
      setQrDataUrl(dataUrl);
      setExpiresAt(body.expiresAt ?? null);
    } catch {
      setError('Error de conexión al generar el enlace.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRevokeLink() {
    setRevoking(true);
    setError(null);
    try {
      const res = await fetch(`/api/employees/${employee.id}/share-token`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? 'No se pudo revocar el enlace.');
        return;
      }
      setShareUrl(null);
      setQrDataUrl(null);
      setExpiresAt(null);
      setRevokedNotice(true);
    } catch {
      setError('Error de conexión al revocar el enlace.');
    } finally {
      setRevoking(false);
    }
  }

  async function handleCopy() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('No se pudo copiar al portapapeles.');
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-link-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border-subtle bg-surface-card p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="share-link-modal-title" className="text-base font-bold text-ink">
              Enlace y QR del cuadrante
            </h2>
            <p className="text-xs text-ink-subtle">
              {employee.full_name} · Solo lectura (sin cuenta Daybook)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-subtle hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="rounded-xl border border-border-subtle bg-surface-muted p-3 text-xs text-ink-muted">
          Por seguridad, el enlace completo se muestra una sola vez al generarlo. Al generar uno
          nuevo, los anteriores quedan revocados automáticamente.
        </p>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200"
          >
            {error}
          </p>
        ) : null}

        {revokedNotice ? (
          <p
            role="status"
            className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200"
          >
            Todos los enlaces anteriores han sido revocados.
          </p>
        ) : null}

        {shareUrl && qrDataUrl ? (
          <div className="space-y-3">
            <div className="flex justify-center rounded-xl border border-border-subtle bg-white p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt={`Código QR del cuadrante de ${employee.full_name}`}
                width={200}
                height={200}
                className="h-48 w-48"
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                aria-label="Enlace compartido de solo lectura"
                className="min-h-9 flex-1 rounded-lg border border-border-subtle bg-surface-muted px-2.5 text-xs text-ink outline-none"
              />
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white transition hover:bg-[#1E3A8A]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copiado' : 'Copiar enlace'}
              </button>
            </div>

            {expiresAt ? (
              <p className="text-[11px] text-ink-subtle">
                Caduca el {new Date(expiresAt).toLocaleDateString('es-ES')}.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerateLink()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-brand-primary px-3.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : shareUrl ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <QrCode className="h-3.5 w-3.5" />
            )}
            {shareUrl ? 'Rotar enlace' : 'Generar enlace y QR'}
          </button>

          <button
            type="button"
            disabled={revoking}
            onClick={() => void handleRevokeLink()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-200"
          >
            {revoking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Revocar enlace
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-ink-subtle">
          <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Solo muestra los turnos de este empleado (±7/+45 días), sin notas privadas.</span>
        </div>
      </div>
    </div>
  );
}
