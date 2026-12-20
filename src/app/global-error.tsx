'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(
      JSON.stringify({
        event: 'error_boundary',
        message: error.message,
        digest: error.digest,
      }),
    );
  }, [error]);

  return (
    <html lang="es">
      <body className="flex min-h-dvh items-center justify-center bg-[#F7F5F2] p-4 font-sans text-[#1C1917]">
        <div className="w-full max-w-md rounded-3xl border border-stone-200/80 bg-white/95 p-6 text-center shadow-[0_2px_12px_rgba(28,25,23,0.04)]">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/70">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-[#1C1917]">Error inesperado</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#6B7280]">
            La aplicación encontró un problema temporal. Prueba a reintentar o vuelve al inicio.
          </p>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white transition hover:bg-emerald-800 active:scale-[0.98]"
            >
              <RotateCcw className="h-4 w-4" />
              Reintentar
            </button>
            <Link
              href="/"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 text-sm font-semibold text-stone-700 transition hover:bg-stone-100 active:scale-[0.98]"
            >
              Inicio
            </Link>
          </div>
        </div>
      </body>
    </html>
  );
}
