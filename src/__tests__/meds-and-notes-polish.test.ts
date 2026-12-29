import { describe, expect, it } from 'vitest';
import {
  formatMedicationDosageLabel,
  parseMedsTabParam,
} from '@/lib/services/medicationAdherenceService';
import { formatShortDateEs } from '@/lib/time';

describe('meds and notes polish', () => {
  it('parseMedsTabParam valida con lista blanca estricta today | catalog | notes', () => {
    expect(parseMedsTabParam('today')).toBe('today');
    expect(parseMedsTabParam('catalog')).toBe('catalog');
    expect(parseMedsTabParam('notes')).toBe('notes');
    expect(parseMedsTabParam(['notes', 'today'])).toBe('notes');

    expect(parseMedsTabParam('../admin')).toBe('today');
    expect(parseMedsTabParam('unknown')).toBe('today');
    expect(parseMedsTabParam('')).toBe('today');
    expect(parseMedsTabParam(undefined)).toBe('today');
    expect(parseMedsTabParam(undefined, 'next')).toBe('today');
  });

  it('formatMedicationDosageLabel añade "dosis" solo a valores puramente numéricos', () => {
    expect(formatMedicationDosageLabel('1')).toBe('1 dosis');
    expect(formatMedicationDosageLabel('2')).toBe('2 dosis');
    expect(formatMedicationDosageLabel('1.5')).toBe('1.5 dosis');
    expect(formatMedicationDosageLabel('500 mg')).toBe('500 mg');
    expect(formatMedicationDosageLabel('1 comp.')).toBe('1 comp.');
    expect(formatMedicationDosageLabel('')).toBeNull();
    expect(formatMedicationDosageLabel('   ')).toBeNull();
    expect(formatMedicationDosageLabel(null)).toBeNull();
  });

  it('formatShortDateEs("2026-12-29") incluye "29 dic" para Hoy · 29 dic', () => {
    expect(formatShortDateEs('2026-12-29')).toContain('29 dic');
  });
});
