export interface ProtectedNavItem {
  href: '/' | '/calendar' | '/overtime' | '/team' | '/meds';
  label: string;
  mobileLabel: string;
}

/**
 * Devuelve los elementos de navegación de la zona protegida según rol y preferencias.
 */
export function getProtectedNavItems(params: {
  employeeOnly: boolean;
  coworkerOnly?: boolean;
  showMedications: boolean;
}): ProtectedNavItem[] {
  const { employeeOnly, coworkerOnly = false, showMedications } = params;

  const baseItems: ProtectedNavItem[] = employeeOnly
    ? [
        { href: '/', label: 'Panel', mobileLabel: 'Panel' },
        { href: '/calendar', label: 'Mi horario', mobileLabel: 'Horario' },
        { href: '/overtime', label: 'Mi bolsa', mobileLabel: 'Mi bolsa' },
      ]
    : coworkerOnly
      ? [
          { href: '/', label: 'Panel', mobileLabel: 'Panel' },
          { href: '/calendar', label: 'Cuadrante', mobileLabel: 'Cuadrante' },
          { href: '/overtime', label: 'Mis horas', mobileLabel: 'Horas' },
          { href: '/team', label: 'Compañeros', mobileLabel: 'Grupo' },
        ]
      : [
          { href: '/', label: 'Panel', mobileLabel: 'Panel' },
          { href: '/calendar', label: 'Calendario', mobileLabel: 'Calendario' },
          { href: '/overtime', label: 'Horas Extras', mobileLabel: 'Horas' },
          { href: '/team', label: 'Equipo y Turnos', mobileLabel: 'Equipo' },
        ];

  if (showMedications) {
    baseItems.push({
      href: '/meds',
      label: 'Medicación',
      mobileLabel: 'Medicinas',
    });
  }

  return baseItems;
}

/**
 * Resuelve la etiqueta de contexto del encabezado superior según organización y modo de vista.
 */
export function resolveShellContextLabel(params: {
  activeOrgName: string | null;
  employeeOnly: boolean;
  coworkerOnly?: boolean;
}): string {
  const { activeOrgName, employeeOnly, coworkerOnly = false } = params;

  if (!activeOrgName) {
    return 'Centro de operaciones';
  }
  if (employeeOnly) {
    return `${activeOrgName} · Portal empleado`;
  }
  if (coworkerOnly) {
    return `${activeOrgName} · Grupo compartido`;
  }
  return `${activeOrgName} · Operaciones`;
}
