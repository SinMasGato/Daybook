'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Building2,
  CalendarCheck2,
  CalendarDays,
  Clock,
  LayoutDashboard,
  LogOut,
  Settings,
  Upload,
  Users,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { PushAutoSync } from '@/components/PushAutoSync';
import { ScreenshotImporter } from '@/components/ScreenshotImporter';
import { SwUpdateBanner } from '@/components/SwUpdateBanner';
import { TimezoneNotice } from '@/components/TimezoneNotice';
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

const NAV_ITEMS = [
  { href: '/', label: 'Panel', mobileLabel: 'Panel', icon: LayoutDashboard },
  { href: '/calendar', label: 'Calendario', mobileLabel: 'Calendario', icon: CalendarDays },
  { href: '/overtime', label: 'Horas Extras', mobileLabel: 'Horas', icon: Clock },
  { href: '/team', label: 'Equipo y Turnos', mobileLabel: 'Equipo', icon: Users },
] as const;

export function ProtectedShell({
  children,
  userEmail,
  calendars,
  timezone,
  organizations = [],
}: ProtectedShellProps) {
  const managedOrganizations = organizations.filter(
    (o) => o.role === 'owner' || o.role === 'manager',
  );
  const activeOrg = organizations[0] ?? null;
  const pathname = usePathname();
  const router = useRouter();
  const [importOpen, setImportOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      try {
        for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith('daybook_today_snapshot_')) {
            window.localStorage.removeItem(key);
          }
        }
      } catch {
        // Silencioso si localStorage no está disponible.
      }
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[#F4F5F7] text-[#172B4D]">
      {/* Barra superior estilo Jira / Salesforce Lightning */}
      <header className="sticky top-0 z-20 border-b border-[#DFE1E6] bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-2.5 text-base font-bold tracking-tight text-[#172B4D] select-none"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0052CC] text-white shadow-xs">
                <CalendarCheck2 className="h-4 w-4" />
              </span>
              <span>Daybook</span>
            </Link>

            <span className="hidden h-5 w-px bg-[#DFE1E6] sm:inline-block" aria-hidden="true" />

            <div className="hidden min-w-0 items-center gap-2 sm:flex">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#DFE1E6] bg-[#F4F5F7] px-2.5 py-1 text-xs font-semibold text-[#42526E]">
                <Building2 className="h-3.5 w-3.5 text-[#0052CC]" />
                <span className="max-w-[180px] truncate">
                  {activeOrg ? activeOrg.name : 'Espacio personal'}
                </span>
              </span>
              <span className="max-w-[200px] truncate text-xs text-[#5E6C84]">{userEmail}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#0052CC] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#0747A6] active:scale-[0.98] select-none"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Importar</span>
            </button>

            <Link
              href="/settings"
              aria-label="Ajustes"
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition active:scale-[0.98] ${
                pathname.startsWith('/settings')
                  ? 'border-[#0052CC]/30 bg-[#E9F2FF] text-[#0052CC]'
                  : 'border-[#DFE1E6] bg-white text-[#42526E] hover:bg-[#F4F5F7] hover:text-[#172B4D]'
              }`}
            >
              <Settings className="h-4 w-4" />
            </Link>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              aria-label="Cerrar sesión"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#DFE1E6] bg-white text-[#42526E] transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 active:scale-[0.98] disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Estructura escritorio (sidebar lateral + consola principal) y móvil */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-6 px-4 pt-5 pb-28 lg:px-6 lg:py-6">
        <aside
          aria-label="Navegación lateral"
          className="hidden w-60 shrink-0 lg:flex lg:flex-col lg:justify-between"
        >
          <div className="sticky top-20 space-y-5">
            <div className="rounded-xl border border-[#DFE1E6] bg-white p-2.5 shadow-xs">
              <p className="px-2.5 pt-1 pb-2 text-[11px] font-bold tracking-wider text-[#5E6C84] uppercase">
                Espacio operativo
              </p>
              <nav className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                        active
                          ? 'bg-[#E9F2FF] font-semibold text-[#0052CC]'
                          : 'text-[#42526E] hover:bg-[#F4F5F7] hover:text-[#172B4D]'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#0052CC]' : 'text-[#5E6C84]'}`} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </nav>

              <div className="my-2.5 border-t border-[#DFE1E6]" />

              <Link
                href="/settings"
                className={`flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                  pathname.startsWith('/settings')
                    ? 'bg-[#E9F2FF] font-semibold text-[#0052CC]'
                    : 'text-[#42526E] hover:bg-[#F4F5F7] hover:text-[#172B4D]'
                }`}
              >
                <Settings
                  className={`h-4 w-4 shrink-0 ${
                    pathname.startsWith('/settings') ? 'text-[#0052CC]' : 'text-[#5E6C84]'
                  }`}
                />
                <span>Ajustes y 2FA</span>
              </Link>
            </div>

            <div className="rounded-xl border border-[#DFE1E6] bg-white p-3.5 text-xs shadow-xs">
              <p className="font-semibold text-[#172B4D]">Sesión activa</p>
              <p className="mt-0.5 truncate text-[#5E6C84]">{userEmail}</p>
              <p className="mt-2 inline-flex items-center gap-1 rounded bg-[#E3FCEF] px-2 py-0.5 text-[11px] font-semibold text-[#006644]">
                Zona: {timezone}
              </p>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <SwUpdateBanner />
          <TimezoneNotice savedTimezone={timezone} />
          {children}
        </main>
      </div>

      {/* Barra inferior táctil en móvil / PWA */}
      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-[#DFE1E6] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1 px-2 py-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition select-none active:scale-[0.98] ${
                  active
                    ? 'bg-[#E9F2FF] font-semibold text-[#0052CC]'
                    : 'text-[#5E6C84] hover:bg-[#F4F5F7] hover:text-[#172B4D]'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.2]' : 'stroke-[1.75]'}`} />
                <span className="truncate">{item.mobileLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <PushAutoSync />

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
