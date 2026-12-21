import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { CalendarView } from '@/components/CalendarView';
import {
  listOrgDepartments,
  listOrgEmployees,
  listUserOrganizations,
  type DepartmentRow,
  type EmployeeRow,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { isEmployeeOnlyView } from '@/lib/services/hrService';
import { getLocalDateParts } from '@/lib/time';

export const dynamic = 'force-dynamic';

interface CalendarPageProps {
  searchParams: Promise<{
    month?: string | string[];
    scope?: string | string[];
    new?: string | string[];
  }>;
}

const MONTH_PARAM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export default async function CalendarPage({ searchParams }: CalendarPageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const settingsResult = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  const timeZone = settingsResult.data?.timezone ?? 'Europe/Madrid';
  const rosterName = settingsResult.data?.roster_name ?? null;
  const todayMonth = getLocalDateParts(new Date(), timeZone).dateStr.slice(0, 7);

  const params = await searchParams;
  const rawMonth = Array.isArray(params.month) ? params.month[0] : params.month;
  const activeMonth = rawMonth && MONTH_PARAM_REGEX.test(rawMonth) ? rawMonth : todayMonth;
  const rawScope = Array.isArray(params.scope) ? params.scope[0] : params.scope;
  const initialScope: 'org' | 'personal' | undefined =
    rawScope === 'personal' ? 'personal' : rawScope === 'org' ? 'org' : undefined;
  const rawNew = Array.isArray(params.new) ? params.new[0] : params.new;
  const openNewOnLoad = rawNew === 'true';

  // Ventana acotada de ±45 días alrededor del mes visible para evitar cargar años completos.
  const [year, mon] = activeMonth.split('-').map(Number);
  const windowStart = new Date(Date.UTC(year, mon - 1, -44, 0, 0, 0));
  const windowEnd = new Date(Date.UTC(year, mon, 46, 23, 59, 59));
  const rangeStartIso = windowStart.toISOString();
  const rangeEndIso = windowEnd.toISOString();

  const [calendarsResult, eventsResult, orgsResult] = await Promise.all([
    // Sin filtro por user_id: RLS devuelve los calendarios propios y los de la organización.
    // select('*') evita errores si la migración 005 (deleted_at) aún no se ejecutó.
    supabase
      .from('calendars')
      .select('*')
      .order('created_at', { ascending: true }),
    supabase
      .from('events')
      .select('*')
      .gte('end_time', rangeStartIso)
      .lte('start_time', rangeEndIso)
      .order('start_time', { ascending: true }),
    listUserOrganizations(supabase).catch(() => ({ ok: false as const, error: '' })),
  ]);

  const organizations: OrganizationWithRole[] = orgsResult.ok ? orgsResult.data : [];
  const primaryOrg = organizations[0] ?? null;
  const activeOrgId = primaryOrg?.id ?? null;
  const employeeOnly = isEmployeeOnlyView(organizations);
  const canManage = primaryOrg
    ? primaryOrg.mode === 'coworker_group' ||
      primaryOrg.role === 'owner' ||
      primaryOrg.role === 'manager'
    : true;

  let departments: DepartmentRow[] = [];
  let employees: EmployeeRow[] = [];

  if (activeOrgId) {
    const [deptResult, empResult] = await Promise.all([
      listOrgDepartments(supabase, activeOrgId).catch(() => ({ ok: false as const, error: '' })),
      listOrgEmployees(supabase, activeOrgId).catch(() => ({ ok: false as const, error: '' })),
    ]);
    if (deptResult.ok) departments = deptResult.data;
    if (empResult.ok) employees = empResult.data;
  }

  const allCalendars = calendarsResult.data ?? [];
  const activeAllCalendars = allCalendars.filter((c) => !c.deleted_at);
  const trashedCalendars = allCalendars.filter((c) => Boolean(c.deleted_at));
  const trashedIds = new Set(trashedCalendars.map((c) => c.id));
  const rawEvents = (eventsResult.data ?? []).filter((ev) => !trashedIds.has(ev.calendar_id));

  let calendars = activeAllCalendars;
  let visibleTrashedCalendars = trashedCalendars;
  let events = rawEvents;
  let visibleDepartments = departments;
  let visibleEmployees = employees;

  if (employeeOnly) {
    const myEmployees = employees.filter((emp) => emp.user_id === user.id);
    const myEmployeeIds = new Set(myEmployees.map((emp) => emp.id));
    const myLegacyCalIds = new Set(
      myEmployees
        .map((emp) => emp.legacy_calendar_id)
        .filter((id): id is string => Boolean(id)),
    );

    calendars = activeAllCalendars.filter(
      (c) => (!c.organization_id && c.user_id === user.id) || myLegacyCalIds.has(c.id),
    );
    visibleTrashedCalendars = trashedCalendars.filter(
      (c) => !c.organization_id && c.user_id === user.id,
    );
    events = rawEvents.filter((ev) => {
      if (!ev.organization_id) return ev.user_id === user.id;
      if (ev.employee_id && myEmployeeIds.has(ev.employee_id)) return true;
      return myLegacyCalIds.has(ev.calendar_id);
    });
    visibleEmployees = myEmployees;
    visibleDepartments = [];
  }

  return (
    <CalendarView
      userId={user.id}
      timeZone={timeZone}
      calendars={calendars}
      trashedCalendars={visibleTrashedCalendars}
      events={events}
      organizations={organizations}
      activeOrgId={activeOrgId}
      canManage={canManage}
      employeeOnly={employeeOnly}
      rosterName={rosterName}
      departments={visibleDepartments}
      employees={visibleEmployees}
      initialMonth={activeMonth}
      initialScope={initialScope}
      openNewOnLoad={openNewOnLoad}
      loadedRange={{
        start: rangeStartIso.slice(0, 10),
        end: rangeEndIso.slice(0, 10),
      }}
    />
  );
}
