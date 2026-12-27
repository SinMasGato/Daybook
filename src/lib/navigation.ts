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
  showMedications: boolean;
}): ProtectedNavItem[] {
  const { employeeOnly, showMedications } = params;

  const baseItems: ProtectedNavItem[] = employeeOnly
    ? [
        { href: '/', label: 'Panel', mobileLabel: 'Panel' },
        { href: '/calendar', label: 'Mi horario', mobileLabel: 'Horario' },
        { href: '/overtime', label: 'Mi bolsa', mobileLabel: 'Mi bolsa' },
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
