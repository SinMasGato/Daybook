import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

export default function PrivacyPage() {
  return (
    <main className="min-h-dvh bg-[#F7F5F2] px-4 py-8 text-ink">
      <div className="mx-auto max-w-2xl space-y-5">
        <Link
          href="/login"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-[#2D6A4F] transition hover:bg-emerald-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver
        </Link>

        <article className="space-y-5 rounded-3xl border border-border-subtle bg-surface-card p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-[#2D6A4F]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-ink">
                Política de Privacidad
              </h1>
              <p className="text-xs text-ink-subtle">Resumen claro conforme al RGPD</p>
            </div>
          </div>

          <section className="space-y-2 text-sm leading-relaxed text-stone-700">
            <h2 className="text-sm font-bold text-ink">
              1. Capturas y fotos procesadas solo en memoria
            </h2>
            <p>
              Las capturas de pantalla o fotos que subes para leer horarios, horas extras o
              medicación se procesan exclusivamente en memoria durante la petición y no se guardan
              en disco ni en almacenamiento permanente (Storage).
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-stone-700">
            <h2 className="text-sm font-bold text-ink">
              2. Datos de salud aislados (Art. 9 RGPD)
            </h2>
            <p>
              Tus medicamentos y registros de tomas son datos especialmente protegidos y permanecen
              vinculados únicamente a tu usuario personal. Nunca se comparten con organizaciones,
              empresas ni otros miembros del equipo.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-stone-700">
            <h2 className="text-sm font-bold text-ink">
              3. Cookies estrictamente técnicas
            </h2>
            <p>
              Esta aplicación utiliza únicamente cookies técnicas necesarias para mantener tu sesión
              autenticada. No usamos rastreadores, analítica invasiva ni publicidad de terceros.
            </p>
          </section>

          <div className="border-t border-stone-100 pt-4 text-xs text-ink-subtle">
            Puedes ver también las{' '}
            <Link href="/terms" className="font-semibold text-[#2D6A4F] underline underline-offset-2">
              Condiciones de uso
            </Link>
            .
          </div>
        </article>
      </div>
    </main>
  );
}
