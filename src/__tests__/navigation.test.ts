import { describe, expect, it } from 'vitest';
import { getProtectedNavItems, resolveShellContextLabel } from '../lib/navigation';

describe('getProtectedNavItems', () => {
  it('incluye Medicación al final cuando showMedications=true para gestor/propietario', () => {
    const items = getProtectedNavItems({ employeeOnly: false, showMedications: true });
    expect(items).toEqual([
      { href: '/', label: 'Panel', mobileLabel: 'Panel' },
      { href: '/calendar', label: 'Calendario', mobileLabel: 'Calendario' },
      { href: '/overtime', label: 'Horas Extras', mobileLabel: 'Horas' },
      { href: '/team', label: 'Equipo y Turnos', mobileLabel: 'Equipo' },
      { href: '/meds', label: 'Medicación', mobileLabel: 'Medicinas' },
      { href: '/notes', label: 'Bitácora', mobileLabel: 'Bitácora' },
    ]);
  });

  it('oculta Medicación cuando showMedications=false para gestor/propietario', () => {
    const items = getProtectedNavItems({ employeeOnly: false, showMedications: false });
    expect(items).toHaveLength(5);
    expect(items.some((item) => item.href === '/meds')).toBe(false);
    expect(items.some((item) => item.href === '/notes')).toBe(true);
  });

  it('adapta etiquetas de empleado e incluye Medicación si showMedications=true', () => {
    const items = getProtectedNavItems({ employeeOnly: true, showMedications: true });
    expect(items).toEqual([
      { href: '/', label: 'Panel', mobileLabel: 'Panel' },
      { href: '/calendar', label: 'Mi horario', mobileLabel: 'Horario' },
      { href: '/overtime', label: 'Mi bolsa', mobileLabel: 'Mi bolsa' },
      { href: '/meds', label: 'Medicación', mobileLabel: 'Medicinas' },
      { href: '/notes', label: 'Bitácora', mobileLabel: 'Bitácora' },
    ]);
  });

  it('devuelve 4 elementos en vista empleado con showMedications=false', () => {
    const items = getProtectedNavItems({ employeeOnly: true, showMedications: false });
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.href)).toEqual(['/', '/calendar', '/overtime', '/notes']);
  });

  it('adapta etiquetas para grupo compartido (coworkerOnly=true) con showMedications=true', () => {
    const items = getProtectedNavItems({
      employeeOnly: false,
      coworkerOnly: true,
      showMedications: true,
    });
    expect(items).toEqual([
      { href: '/', label: 'Panel', mobileLabel: 'Panel' },
      { href: '/calendar', label: 'Cuadrante', mobileLabel: 'Cuadrante' },
      { href: '/overtime', label: 'Mis horas', mobileLabel: 'Horas' },
      { href: '/team', label: 'Compañeros', mobileLabel: 'Grupo' },
      { href: '/meds', label: 'Medicación', mobileLabel: 'Medicinas' },
      { href: '/notes', label: 'Bitácora', mobileLabel: 'Bitácora' },
    ]);
  });

  it('oculta Medicación en grupo compartido (coworkerOnly=true) con showMedications=false', () => {
    const items = getProtectedNavItems({
      employeeOnly: false,
      coworkerOnly: true,
      showMedications: false,
    });
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.label)).toEqual([
      'Panel',
      'Cuadrante',
      'Mis horas',
      'Compañeros',
      'Bitácora',
    ]);
  });

  it('prioriza employeeOnly sobre coworkerOnly cuando ambos son true', () => {
    const items = getProtectedNavItems({
      employeeOnly: true,
      coworkerOnly: true,
      showMedications: false,
    });
    expect(items).toEqual([
      { href: '/', label: 'Panel', mobileLabel: 'Panel' },
      { href: '/calendar', label: 'Mi horario', mobileLabel: 'Horario' },
      { href: '/overtime', label: 'Mi bolsa', mobileLabel: 'Mi bolsa' },
      { href: '/notes', label: 'Bitácora', mobileLabel: 'Bitácora' },
    ]);
  });
});

describe('resolveShellContextLabel', () => {
  it('devuelve Centro de operaciones cuando no hay organización activa', () => {
    expect(
      resolveShellContextLabel({
        activeOrgName: null,
        employeeOnly: false,
        coworkerOnly: false,
      })
    ).toBe('Centro de operaciones');
  });

  it('devuelve Portal empleado cuando employeeOnly=true', () => {
    expect(
      resolveShellContextLabel({
        activeOrgName: 'Clínica Norte',
        employeeOnly: true,
        coworkerOnly: true,
      })
    ).toBe('Clínica Norte · Portal empleado');
  });

  it('devuelve Grupo compartido cuando coworkerOnly=true y no es empleado', () => {
    expect(
      resolveShellContextLabel({
        activeOrgName: 'Equipo Guardia',
        employeeOnly: false,
        coworkerOnly: true,
      })
    ).toBe('Equipo Guardia · Grupo compartido');
  });

  it('devuelve Operaciones por defecto cuando hay organización activa', () => {
    expect(
      resolveShellContextLabel({
        activeOrgName: 'Hospital Central',
        employeeOnly: false,
      })
    ).toBe('Hospital Central · Operaciones');
  });
});
