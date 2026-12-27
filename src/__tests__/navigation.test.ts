import { describe, expect, it } from 'vitest';
import { getProtectedNavItems } from '../lib/navigation';

describe('getProtectedNavItems', () => {
  it('incluye Medicación al final cuando showMedications=true para gestor/propietario', () => {
    const items = getProtectedNavItems({ employeeOnly: false, showMedications: true });
    expect(items).toEqual([
      { href: '/', label: 'Panel', mobileLabel: 'Panel' },
      { href: '/calendar', label: 'Calendario', mobileLabel: 'Calendario' },
      { href: '/overtime', label: 'Horas Extras', mobileLabel: 'Horas' },
      { href: '/team', label: 'Equipo y Turnos', mobileLabel: 'Equipo' },
      { href: '/meds', label: 'Medicación', mobileLabel: 'Medicinas' },
    ]);
  });

  it('oculta Medicación cuando showMedications=false para gestor/propietario', () => {
    const items = getProtectedNavItems({ employeeOnly: false, showMedications: false });
    expect(items).toHaveLength(4);
    expect(items.some((item) => item.href === '/meds')).toBe(false);
  });

  it('adapta etiquetas de empleado e incluye Medicación si showMedications=true', () => {
    const items = getProtectedNavItems({ employeeOnly: true, showMedications: true });
    expect(items).toEqual([
      { href: '/', label: 'Panel', mobileLabel: 'Panel' },
      { href: '/calendar', label: 'Mi horario', mobileLabel: 'Horario' },
      { href: '/overtime', label: 'Mi bolsa', mobileLabel: 'Mi bolsa' },
      { href: '/meds', label: 'Medicación', mobileLabel: 'Medicinas' },
    ]);
  });

  it('devuelve 3 elementos en vista empleado con showMedications=false', () => {
    const items = getProtectedNavItems({ employeeOnly: true, showMedications: false });
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.href)).toEqual(['/', '/calendar', '/overtime']);
  });
});
