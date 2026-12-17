import { describe, expect, it } from 'vitest';
import type { Biomarker } from '@domain/models';
import { compareLabs } from '../src/bot/lab-comparison';

const glucose = (value: number, unit = 'mg/dL'): Biomarker => ({
  indicator: 'Glucemia',
  value,
  unit,
  reference: '70 - 100',
});
const pending = (value: number): Biomarker => ({
  ...glucose(value),
  source: { indicator: 'Glucemia', unit: 'mg/dL', page: 1, pendingReview: true },
});

describe('compareLabs', () => {
  it('actualiza provisionales y agrega lecturas pendientes sin mutar entradas', () => {
    const before = [pending(90)];
    const extracted = [
      { ...glucose(95), source: { indicator: 'Glucemia', unit: 'mg/dL', page: 2 } },
      { indicator: 'Sodio', value: 140, unit: 'mmol/L' },
    ];
    const result = compareLabs(before, extracted);
    expect(result.changed).toBe(true);
    expect(result.next[0]).toMatchObject({ value: 95, source: { page: 2, pendingReview: true } });
    expect(result.next[1]?.source?.pendingReview).toBe(true);
    expect(before[0]?.value).toBe(90);
    expect(result.lines[0]).toContain('página 2');
  });

  it('preserva validados, ediciones de identidad y filas ausentes', () => {
    const manual = { ...pending(80), indicator: 'Glucosa editada' };
    const before = [glucose(85), manual, { indicator: 'Sodio', value: 140, unit: 'mmol/L' }];
    const result = compareLabs(before, [glucose(99)]);
    expect(result.next).toEqual(before);
    expect(result.changed).toBe(false);
    expect(result.protectedCount).toBe(3);
  });

  it('conserva duplicados y cambios de unidad sin crear propuestas', () => {
    const before = [pending(90), pending(91)];
    expect(compareLabs(before, [glucose(95)]).next).toEqual(before);
    const unitChange = compareLabs([pending(90)], [glucose(5, 'mmol/L')]);
    expect(unitChange.changed).toBe(false);
    expect(unitChange.lines.join(' ')).toContain('unidad ambigua');
    expect(compareLabs([], [glucose(90), glucose(91)]).next).toEqual([]);
  });

  it('acepta duplicados idénticos y equivalencias canónicas', () => {
    const result = compareLabs([], [glucose(90), glucose(90)]);
    expect(result.next).toHaveLength(1);
    expect(compareLabs(result.next, [glucose(90)]).changed).toBe(false);
  });

  it('rechaza entradas inválidas sin modificar las originales', () => {
    const before = [pending(90)];
    expect(() => compareLabs(before, [glucose(NaN)])).toThrow();
    expect(before[0]?.value).toBe(90);
    expect(() =>
      compareLabs(
        [],
        [{ ...glucose(90), source: { indicator: 'Glucemia', unit: 'mg/dL', page: 0 } }]
      )
    ).toThrow();
  });
});
