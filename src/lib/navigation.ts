export interface ProtectedNavItem {
  href: '/' | '/calendar' | '/overtime' | '/team' | '/meds' | '/notes';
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

  baseItems.push({
    href: '/notes',
    label: 'Bitácora',
    mobileLabel: 'Bitácora',
  });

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

export interface IosShortcutOption {
  id: 'overtime_now' | 'meds_next';
  label: string;
  description: string;
  path: '/overtime?quick=now' | '/meds?focus=next';
}

/**
 * Devuelve las opciones de atajos rápidos de iOS disponibles según preferencias.
 */
export function getIosShortcutOptions(params: {
  showMedications: boolean;
}): IosShortcutOption[] {
  const options: IosShortcutOption[] = [
    {
      id: 'overtime_now',
      label: 'Registrar horas extras ahora',
      description: 'Abre directamente el formulario rápido de horas extras.',
      path: '/overtime?quick=now',
    },
  ];

  if (params.showMedications) {
    options.push({
      id: 'meds_next',
      label: 'Siguiente toma de medicación',
      description: 'Abre la vista de medicación enfocada en la próxima toma.',
      path: '/meds?focus=next',
    });
  }

  return options;
}

/**
 * Construye una URL segura para atajos externos validando origen y ruta relativa.
 */
export function buildSafeShortcutUrl(
  origin: string | null | undefined,
  shortcutPath: string
): string {
  const safePath =
    shortcutPath.startsWith('/') && !shortcutPath.startsWith('//') ? shortcutPath : '/';
  if (!origin) {
    return safePath;
  }

  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.origin + safePath;
    }
  } catch {
    // Origen inválido: devolvemos solo la ruta relativa segura.
  }

  return safePath;
}
