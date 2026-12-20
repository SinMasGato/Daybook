import Link from 'next/link';
import { ArrowLeft, FileText } from 'lucide-react';

export default function TermsPage() {
  return (
    <main className="min-h-dvh bg-[#F7F5F2] px-4 py-8 text-[#1C1917]">
      <div className="mx-auto max-w-2xl space-y-5">
        <Link
          href="/login"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-[#2D6A4F] transition hover:bg-emerald-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver
        </Link>

        <article className="space-y-5 rounded-3xl border border-stone-900/[0.06] bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-[#2D6A4F]">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-[#1C1917]">
                Condiciones de uso
              </h1>
              <p className="text-xs text-[#6B7280]">Uso responsable del servicio</p>
            </div>
          </div>

          <section className="space-y-2 text-sm leading-relaxed text-stone-700">
            <h2 className="text-sm font-bold text-[#1C1917]">1. Finalidad de la aplicación</h2>
            <p>
              La herramienta está diseñada para organizar horarios, llevar el control de horas
              extras y recibir recordatorios personales de medicación. No sustituye asesoramiento
              médico ni laboral profesional.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-stone-700">
            <h2 className="text-sm font-bold text-[#1C1917]">2. Revisión de lecturas con IA</h2>
            <p>
              Los datos extraídos automáticamente a partir de capturas o fotos deben revisarse
              antes de confirmarse y guardarse. Las imágenes se procesan en memoria y no se
              conservan tras finalizar el análisis.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-stone-700">
            <h2 className="text-sm font-bold text-[#1C1917]">
              3. Privacidad de datos sensibles y cookies
            </h2>
            <p>
              Los datos de medicación (Art. 9 RGPD) son estrictamente privados y nunca se exponen
              en entornos de empresa. Solo se emplean cookies técnicas de sesión, sin rastreadores
              ni publicidad.
            </p>
          </section>

          <div className="border-t border-stone-100 pt-4 text-xs text-[#6B7280]">
            Consulta también la{' '}
            <Link
              href="/privacy"
              className="font-semibold text-[#2D6A4F] underline underline-offset-2"
            >
              Política de Privacidad
            </Link>
            .
          </div>
        </article>
      </div>
    </main>
  );
}
