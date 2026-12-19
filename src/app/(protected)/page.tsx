import Link from 'next/link';
import { CalendarDays, Clock, Pill, Settings } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';

const QUICK_LINKS = [
  {
    href: '/calendar',
    title: 'Calendario',
    description: 'Trabajo, boxeo y eventos personales.',
    icon: CalendarDays,
  },
  {
    href: '/overtime',
    title: 'Horas Extras',
    description: 'Registro de horas ganadas y disfrutadas.',
    icon: Clock,
  },
  {
    href: '/meds',
    title: 'Medicinas',
    description: 'Horarios y seguimiento de tomas diarias.',
    icon: Pill,
  },
  {
    href: '/settings',
    title: 'Ajustes',
    description: 'Zona horaria y recordatorios push.',
    icon: Settings,
  },
] as const;

export default async function TodayPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">Hoy</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Hola</h1>
        <p className="mt-1 text-sm text-slate-600">
          Sesión iniciada como <span className="font-medium text-slate-900">{user?.email}</span>.
          Esta es la vista base de la Fase 1.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {QUICK_LINKS.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-slate-300 hover:shadow-sm"
            >
              <div className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700 transition group-hover:bg-slate-900 group-hover:text-white">
                <Icon className="h-5 w-5" />
              </div>
              <h2 className="text-sm font-semibold text-slate-900">{item.title}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{item.description}</p>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
