import { maskOtherUserEventNotes } from '@/lib/security/coworkerPrivacy';
import { CalendarView } from '@/components/CalendarView';
import {
  isMissingSchemaError,
  listOrgDepartments,
  listOrgEmployees,
  type DepartmentRow,
  type EmployeeRow,
  type OrganizationWithRole,
} from '@/lib/services/organizationService';
import { isEmployeeOnlyView, listOrgMembersWithProfiles } from '@/lib/services/hrService';
import { loadUserShiftTemplates } from '@/lib/services/shiftTemplateService';
import { listOrgShiftSwaps } from '@/lib/services/shiftSwapService';
import {
  getCurrentUserActiveOrganization,
  getCurrentUserCalendars,
  getCurrentUserOrganizations,
  getCurrentUserSettings,
  getRequestSupabase,
  requireAuthenticatedUser,
} from '@/lib/services/requestContextService';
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
  const [supabase, user] = await Promise.all([
    getRequestSupabase(),
    requireAuthenticatedUser(),
  ]);

  const [settings, orgsResult] = await Promise.all([
    getCurrentUserSettings(user.id),
    getCurrentUserOrganizations(),
  ]);

  const timeZone = settings?.timezone ?? 'Europe/Madrid';
  const rosterName = settings?.roster_name ?? null;
  const todayMonth = getLocalDateParts(new Date(), timeZone).dateStr.slice(0, 7);

  const params = await searchParams;
  const rawMonth = Array.isArray(params.month) ? params.month[0] : params.month;
  const activeMonth = rawMonth && MONTH_PARAM_REGEX.test(rawMonth) ? rawMonth : todayMonth;
  const rawScope = Array.isArray(params.scope) ? params.scope[0] : params.scope;
  const initialScope: 'org' | 'personal' | undefined =
    rawScope === 'personal' ? 'personal' : rawScope === 'org' ? 'org' : undefined;
  const rawNew = Array.isArray(params.new) ? params.new[0] : params.new;
  const openNewOnLoad = rawNew === 'true';

  const organizations: OrganizationWithRole[] = orgsResult.ok ? [...orgsResult.data] : [];
  const primaryOrg = await getCurrentUserActiveOrganization();
  const activeOrgId = primaryOrg?.id ?? null;
  const employeeOnly = isEmployeeOnlyView(organizations);
  const canManage = primaryOrg
    ? primaryOrg.mode === 'coworker_group' ||
      primaryOrg.role === 'owner' ||
      primaryOrg.role === 'manager'
    : true;

  // Ventana acotada de ±45 días alrededor del mes visible para evitar cargar años completos.
  const [year, mon] = activeMonth.split('-').map(Number);
  const windowStart = new Date(Date.UTC(year, mon - 1, -44, 0, 0, 0));
  const windowEnd = new Date(Date.UTC(year, mon, 46, 23, 59, 59));
  const rangeStartIso = windowStart.toISOString();
  const rangeEndIso = windowEnd.toISOString();

  const [
    calendarsContext,
    initialEventsResult,
    deptResult,
    empResult,
    shiftTemplatesResult,
    shiftSwapsResult,
    membersResult,
    contractHoursResult,
  ] =
    await Promise.all([
      getCurrentUserCalendars(),
      supabase
        .from('events')
        .select(
          'id, user_id, organization_id, calendar_id, employee_id, department_id, shift_type, split_group_id, title, notes, start_time, end_time, break_minutes, updated_at, updated_by',
        )
        .gte('end_time', rangeStartIso)
        .lte('start_time', rangeEndIso)
        .order('start_time', { ascending: true }),
      activeOrgId
        ? listOrgDepartments(supabase, activeOrgId).catch(() => ({ ok: false as const, error: '' }))
        : Promise.resolve({ ok: false as const, error: '' }),
      activeOrgId
        ? listOrgEmployees(supabase, activeOrgId, { activeOnly: true }).catch(() => ({
            ok: false as const,
            error: '',
          }))
        : Promise.resolve({ ok: false as const, error: '' }),
      loadUserShiftTemplates(supabase, user.id),
      activeOrgId
        ? listOrgShiftSwaps(supabase, activeOrgId)
        : Promise.resolve({ ok: true as const, data: [], schemaPending: false }),
      activeOrgId
        ? listOrgMembersWithProfiles(supabase, activeOrgId).catch(() => ({
            ok: false as const,
            error: '',
          }))
        : Promise.resolve({ ok: false as const, error: '' }),
      activeOrgId
        ? supabase
            .from('memberships')
            .select('user_id, weekly_contract_hours')
            .eq('organization_id', activeOrgId)
        : Promise.resolve({ data: [], error: null }),
    ]);

  let rawEventsData = initialEventsResult.data ?? [];
  if (initialEventsResult.error && isMissingSchemaError(initialEventsResult.error)) {
    const legacyEventsResult = await supabase
      .from('events')
      .select(
        'id, user_id, organization_id, calendar_id, employee_id, department_id, shift_type, split_group_id, title, notes, start_time, end_time',
      )
      .gte('end_time', rangeStartIso)
      .lte('start_time', rangeEndIso)
      .order('start_time', { ascending: true });
    rawEventsData = (legacyEventsResult.data ?? []).map((row) => ({
      ...row,
      break_minutes: 0,
      updated_at: null,
      updated_by: null,
    }));
  }

  const departments: DepartmentRow[] = deptResult.ok ? deptResult.data : [];
  const employees: EmployeeRow[] = empResult.ok ? empResult.data : [];

  const activeAllCalendars = [...calendarsContext.calendars];
  const { trashedIds } = calendarsContext;
  const rawEvents = rawEventsData.filter((ev) => !trashedIds.has(ev.calendar_id));

  let calendars = activeAllCalendars;
  let events = rawEvents;
  let visibleDepartments = departments;
  let visibleEmployees = employees;

  if (employeeOnly) {
    const myEmployees = employees.filter((emp) => emp.is_active && emp.user_id === user.id);
    const myEmployeeIds = new Set(myEmployees.map((emp) => emp.id));
    const myLegacyCalIds = new Set(
      myEmployees
        .map((emp) => emp.legacy_calendar_id)
        .filter((id): id is string => Boolean(id)),
    );

    calendars = activeAllCalendars.filter(
      (c) => (!c.organization_id && c.user_id === user.id) || myLegacyCalIds.has(c.id),
    );
    events = rawEvents.filter((ev) => {
      if (!ev.organization_id) return ev.user_id === user.id;
      if (ev.employee_id && myEmployeeIds.has(ev.employee_id)) return true;
      return myLegacyCalIds.has(ev.calendar_id);
    });
    visibleEmployees = myEmployees;
    visibleDepartments = [];
  }

  const coworkerOrgIds = new Set(
    organizations.filter((o) => o.mode === 'coworker_group').map((o) => o.id),
  );
  const safeEvents = maskOtherUserEventNotes(events, user.id, coworkerOrgIds);
  const editorNameByUserId: Record<string, string> = {};
  if (membersResult.ok) {
    for (const member of membersResult.data) {
      if (member.full_name) {
        editorNameByUserId[member.user_id] = member.full_name;
      }
    }
  }

  const contractHoursByUserId: Record<string, number> = {};
  for (const row of contractHoursResult.data ?? []) {
    if (typeof row.weekly_contract_hours === 'number' && row.weekly_contract_hours > 0) {
      contractHoursByUserId[row.user_id] = row.weekly_contract_hours;
    }
  }

  return (
    <CalendarView
      userId={user.id}
      timeZone={timeZone}
      calendars={calendars}
      events={safeEvents}
      editorNameByUserId={editorNameByUserId}
      contractHoursByUserId={contractHoursByUserId}
      organizations={organizations}
      activeOrgId={activeOrgId}
      canManage={canManage}
      employeeOnly={employeeOnly}
      rosterName={rosterName}
      departments={visibleDepartments}
      employees={visibleEmployees}
      swapTargetEmployees={employees}
      initialShiftSwaps={shiftSwapsResult.ok ? shiftSwapsResult.data : []}
      shiftSwapsSchemaPending={shiftSwapsResult.ok ? shiftSwapsResult.schemaPending : false}
      initialMonth={activeMonth}
      initialScope={initialScope}
      openNewOnLoad={openNewOnLoad}
      loadedRange={{
        start: rangeStartIso.slice(0, 10),
        end: rangeEndIso.slice(0, 10),
      }}
      initialShiftTemplates={shiftTemplatesResult.templates}
      shiftTemplatesSchemaPending={shiftTemplatesResult.schemaPending}
    />
  );
}
