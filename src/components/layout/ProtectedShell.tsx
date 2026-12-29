'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  CalendarCheck2,
  CalendarDays,
  Clock,
  LayoutDashboard,
  NotebookPen,
  Pill,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { PushAutoSync } from '@/components/PushAutoSync';
import { SwUpdateBanner } from '@/components/SwUpdateBanner';
import { TimezoneNotice } from '@/components/TimezoneNotice';
import { OfflineQueueSyncBanner } from '@/components/OfflineQueueSyncBanner';
import type { Database } from '@/types/database';
import {
  isCoworkerGroupOnlyView,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { isEmployeeOnlyView } from '@/lib/services/hrService';
import {
  getProtectedNavItems,
  resolveShellContextLabel,
  type ProtectedNavItem,
} from '@/lib/navigation';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

interface ProtectedShellProps {
  children: React.ReactNode;
  userId?: string;
  userEmail: string;
  calendars?: CalendarRow[];
  timezone: string;
  showMedications?: boolean;
  organizations?: OrganizationWithRole[];
}

const NAV_ICONS: Record<ProtectedNavItem['href'], LucideIcon> = {
  '/': LayoutDashboard,
  '/calendar': CalendarDays,
  '/overtime': Clock,
  '/team': Users,
  '/meds': Pill,
  '/notes': NotebookPen,
};

const MOBILE_GRID_COLS: Record<3 | 4 | 5 | 6, string> = {
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6',
};

export function ProtectedShell({
  children,
  userId,
  userEmail,
  timezone,
  showMedications = true,
  organizations = [],
}: ProtectedShellProps) {
  const activeOrg = organizations[0] ?? null;
  const pathname = usePathname();
  const employeeOnly = isEmployeeOnlyView(organizations);
  const coworkerOnly = isCoworkerGroupOnlyView(organizations);
  const navItems = getProtectedNavItems({ employeeOnly, coworkerOnly, showMedications });
  const mobileGridClass = MOBILE_GRID_COLS[navItems.length as 3 | 4 | 5 | 6] ?? 'grid-cols-4';
  const contextLabel = resolveShellContextLabel({
    activeOrgName: activeOrg?.name ?? null,
    employeeOnly,
    coworkerOnly,
  });

  return (
    <div className="flex min-h-dvh flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Barra superior corporativa limpia (sin Importar duplicado ni Cerrar sesión accidental) */}
      <header className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-2.5 text-base font-bold tracking-tight text-[#0F172A] select-none"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-white shadow-xs">
                <CalendarCheck2 className="h-4 w-4" />
              </span>
              <span>Daybook</span>
            </Link>

            <span className="hidden h-5 w-px bg-[#E2E8F0] sm:inline-block" aria-hidden="true" />

            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#334155]">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-[#1E3A8A]" />
                <span className="max-w-[170px] truncate sm:max-w-[240px]">{contextLabel}</span>
              </span>
              <span className="hidden max-w-[200px] truncate text-xs text-[#64748B] md:inline">
                {userEmail}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/settings"
              aria-label="Ajustes y cuenta"
              className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition active:scale-[0.98] ${
                pathname.startsWith('/settings')
                  ? 'border-[#1E3A8A]/30 bg-slate-100 text-[#0F172A]'
                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
              }`}
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">Ajustes</span>
            </Link>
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
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-2.5 shadow-xs">
              <p className="px-2.5 pt-1 pb-2 text-[11px] font-bold tracking-wider text-[#64748B] uppercase">
                Gestión operativa
              </p>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = NAV_ICONS[item.href];
                  const active =
                    item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                        active
                          ? 'bg-[#0F172A] font-semibold text-white'
                          : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#64748B]'}`}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </nav>

              <div className="my-2.5 border-t border-[#E2E8F0]" />

              <Link
                href="/settings"
                className={`flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                  pathname.startsWith('/settings')
                    ? 'bg-[#0F172A] font-semibold text-white'
                    : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <Settings
                  className={`h-4 w-4 shrink-0 ${
                    pathname.startsWith('/settings') ? 'text-white' : 'text-[#64748B]'
                  }`}
                />
                <span>Ajustes y cuenta</span>
              </Link>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-xs shadow-xs">
              <p className="font-semibold text-[#0F172A]">Sesión activa</p>
              <p className="mt-0.5 truncate text-[#64748B]">{userEmail}</p>
              <p className="mt-2 inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
                Zona: {timezone}
              </p>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <SwUpdateBanner />
          <OfflineQueueSyncBanner userId={userId} />
          <TimezoneNotice savedTimezone={timezone} />
          {children}
        </main>
      </div>

      {/* Barra inferior táctil en móvil / PWA */}
      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E2E8F0] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
      >
        <div className={`mx-auto grid max-w-3xl gap-1 px-2 py-1.5 ${mobileGridClass}`}>
          {navItems.map((item) => {
            const Icon = NAV_ICONS[item.href];
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10px] font-medium transition select-none active:scale-[0.98] sm:text-[11px] ${
                  active
                    ? 'bg-slate-100 font-semibold text-[#0F172A]'
                    : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.2]' : 'stroke-[1.75]'}`} />
                <span className="w-full truncate text-center">{item.mobileLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <PushAutoSync />
    </div>
  );
}
