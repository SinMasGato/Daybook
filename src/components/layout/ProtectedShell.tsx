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
  Lock,
  NotebookPen,
  Pill,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { PushAutoSync } from '@/components/PushAutoSync';
import { ThemeQuickToggle } from '@/components/ThemeSync';
import { SwUpdateBanner } from '@/components/SwUpdateBanner';
import { PullToRefresh } from '@/components/layout/PullToRefresh';
import { TimezoneNotice } from '@/components/TimezoneNotice';
import { OfflineQueueSyncBanner } from '@/components/OfflineQueueSyncBanner';
import type { Database } from '@/types/database';
import {
  isCoworkerGroupOnlyView,
  resolveActiveOrganization,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { setActiveOrganizationAction } from '@/app/actions/organization';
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
  activeOrgId?: string | null;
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
  activeOrgId = null,
}: ProtectedShellProps) {
  const router = useRouter();
  const [switchingOrg, setSwitchingOrg] = useState(false);
  const activeOrg = resolveActiveOrganization(organizations, activeOrgId);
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
    <div className="flex min-h-dvh flex-col bg-surface text-ink">
      {/* Barra superior corporativa limpia (sin Importar duplicado ni Cerrar sesión accidental) */}
      <header className="sticky top-0 z-40 border-b border-border-subtle bg-surface-card/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-2.5 text-base font-bold tracking-tight text-ink select-none"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-white shadow-xs dark:bg-brand-primary dark:text-slate-950">
                <CalendarCheck2 className="h-4 w-4" />
              </span>
              <span>Daybook</span>
            </Link>

            <span className="hidden h-5 w-px bg-border-subtle sm:inline-block" aria-hidden="true" />

            <div className="flex min-w-0 items-center gap-2">
              {pathname.startsWith('/meds') || pathname.startsWith('/notes') ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-200">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>Espacio privado · Solo tú</span>
                </span>
              ) : organizations.length > 1 ? (
                <div className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-muted px-2 py-0.5 text-xs font-semibold text-ink">
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
                  <select
                    aria-label="Organización activa"
                    disabled={switchingOrg}
                    value={activeOrg?.id ?? ''}
                    onChange={async (event) => {
                      const nextId = event.target.value;
                      if (nextId === '__personal__') {
                        router.push('/calendar?scope=personal');
                        return;
                      }
                      if (!nextId || nextId === activeOrg?.id) return;
                      setSwitchingOrg(true);
                      try {
                        const result = await setActiveOrganizationAction(nextId);
                        if (result.ok) {
                          router.refresh();
                        }
                      } finally {
                        setSwitchingOrg(false);
                      }
                    }}
                    className="max-w-[160px] truncate bg-transparent py-0.5 text-xs font-semibold text-ink outline-none disabled:opacity-60 sm:max-w-[220px]"
                  >
                    {organizations.map((org) => (
                      <option key={org.id} value={org.id} className="bg-surface-card text-ink">
                        {org.name}
                      </option>
                    ))}
                    <option value="__personal__" className="bg-surface-card text-ink">
                      Solo mi espacio personal
                    </option>
                  </select>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-muted px-2.5 py-1 text-xs font-semibold text-ink">
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
                  <span className="max-w-[170px] truncate sm:max-w-[240px]">{contextLabel}</span>
                </span>
              )}
              <span className="hidden max-w-[200px] truncate text-xs text-ink-subtle md:inline">
                {userEmail}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ThemeQuickToggle />
            <Link
              href="/settings"
              aria-label="Ajustes y cuenta"
              className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition active:scale-[0.98] ${
                pathname.startsWith('/settings')
                  ? 'border-brand-primary/30 bg-surface-muted text-ink'
                  : 'border-border-subtle bg-surface-card text-ink-muted hover:bg-surface-muted hover:text-ink'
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
            <div className="rounded-xl border border-border-subtle bg-surface-card p-2.5 shadow-xs">
              <p className="px-2.5 pt-1 pb-2 text-[11px] font-bold tracking-wider text-ink-subtle uppercase">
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
                          ? 'bg-[#0F172A] font-semibold text-white dark:bg-brand-primary dark:text-slate-950'
                          : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-white dark:text-slate-950' : 'text-ink-subtle'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </nav>

              <div className="my-2.5 border-t border-border-subtle" />

              <Link
                href="/settings"
                className={`flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                  pathname.startsWith('/settings')
                    ? 'bg-[#0F172A] font-semibold text-white dark:bg-brand-primary dark:text-slate-950'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`}
              >
                <Settings
                  className={`h-4 w-4 shrink-0 ${
                    pathname.startsWith('/settings')
                      ? 'text-white dark:text-slate-950'
                      : 'text-ink-subtle'
                  }`}
                />
                <span>Ajustes y cuenta</span>
              </Link>
            </div>

            <div className="rounded-xl border border-border-subtle bg-surface-card p-3.5 text-xs shadow-xs">
              <p className="font-semibold text-ink">Sesión activa</p>
              <p className="mt-0.5 truncate text-ink-subtle">{userEmail}</p>
              <p className="mt-2 inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink">
                Zona: {timezone}
              </p>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <SwUpdateBanner />
          <OfflineQueueSyncBanner userId={userId} />
          <TimezoneNotice savedTimezone={timezone} />
          <PullToRefresh>{children}</PullToRefresh>
        </main>
      </div>

      {/* Barra inferior táctil en móvil / PWA */}
      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border-subtle bg-surface-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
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
                    ? 'bg-surface-muted font-semibold text-ink'
                    : 'text-ink-subtle hover:bg-surface-muted/60 hover:text-ink'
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
