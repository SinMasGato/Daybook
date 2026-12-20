'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  CalendarCheck2,
  CalendarDays,
  Clock,
  Home,
  LogOut,
  Pill,
  Settings,
  Upload,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import type { Database } from '@/types/database';
import type { OrganizationWithRole } from '@/lib/services/organizationService';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

interface ProtectedShellProps {
  children: React.ReactNode;
  userEmail: string;
  calendars: CalendarRow[];
  timezone: string;
  showMedications?: boolean;
  organizations?: OrganizationWithRole[];
}

export function ProtectedShell({
  children,
  userEmail,
  calendars,
  timezone,
  showMedications = true,
  organizations = [],
}: ProtectedShellProps) {
  const navItems = [
    { href: '/', label: 'Hoy', icon: Home },
    { href: '/calendar', label: 'Calendario', icon: CalendarDays },
    { href: '/overtime', label: 'Horas Extras', icon: Clock },
    showMedications
      ? { href: '/meds', label: 'Medicinas', icon: Pill }
      : { href: '/team', label: 'Equipo', icon: Users },
  ] as const;
  const managedOrganizations = organizations.filter(
    (o) => o.role === 'owner' || o.role === 'manager',
  );
  const pathname = usePathname();
  const router = useRouter();
  const [importOpen, setImportOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[#F7F5F2]">
      <header className="sticky top-0 z-20 border-b border-stone-200/60 bg-[#F7F5F2]/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center gap-2 text-base font-bold tracking-tight text-[#1C1917] select-none"
            >
              <CalendarCheck2 className="h-5 w-5 shrink-0 text-[#2D6A4F]" />
              Daybook
            </Link>
            <p className="-mt-2 truncate text-xs text-[#6B7280]">{userEmail}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-all duration-150 select-none hover:bg-emerald-800 active:scale-[0.98]"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar
            </button>

            <Link
              href="/team"
              aria-label="Equipo"
              className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-stone-200/70 bg-white/85 text-stone-600 transition-all duration-150 select-none hover:bg-emerald-50 hover:text-[#2D6A4F] active:scale-[0.98]"
            >
              <Users className="h-4 w-4" />
            </Link>

            <Link
              href="/settings"
              aria-label="Ajustes"
              className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-stone-200/70 bg-white/85 text-stone-600 transition-all duration-150 select-none hover:bg-emerald-50 hover:text-[#2D6A4F] active:scale-[0.98]"
            >
              <Settings className="h-4 w-4" />
            </Link>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              aria-label="Cerrar sesión"
              className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-stone-200/70 bg-white/85 text-stone-600 transition-all duration-150 select-none hover:bg-rose-50 hover:text-rose-600 active:scale-[0.98] disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-5 pb-32">{children}</main>

      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200/70 bg-white/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1 px-2 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-2xl px-2 py-1.5 text-[11px] font-medium transition-all duration-150 select-none active:scale-[0.98] ${
                  active
                    ? 'bg-emerald-50/90 text-[#2D6A4F]'
                    : 'text-[#6B7280] hover:bg-stone-100/70 hover:text-[#1C1917]'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <ScreenshotImporter
        open={importOpen}
        onClose={() => setImportOpen(false)}
        calendars={calendars}
        timezone={timezone}
        managedOrganizations={managedOrganizations}
      />
    </div>
  );
}
