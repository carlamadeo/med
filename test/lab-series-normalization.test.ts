import { describe, expect, it } from 'vitest';
import { biomarkerSeries } from '@domain/health-tracking';
import {
  alternativeLabUnits,
  canonicalLabUnit,
  cleanLabReference,
  convertLabValue,
  evaluateLabReference,
  labReferenceStatus,
  parseLabReference,
} from '@domain/lab-normalization';
import type { Biomarker, Study } from '@domain/models';

function study(date: string, biomarkers: Biomarker[]): Study {
  return {
    id: date,
    date,
    title: 'Laboratorio sintético',
    types: ['Laboratorio'],
    specialty: '',
    doctor: '',
    portal: '',
    viewer: '',
    reportName: '',
    hasPdf: false,
    driveFileId: date,
    driveModifiedTime: '',
    revision: '1',
    biomarkers,
  };
}

describe('series de laboratorio', () => {
  it('usa la unidad validada más reciente y conserva datos y referencias históricos', () => {
    const original = {
      indicator: 'Glucemia',
      value: 90,
      unit: 'mg/dL',
      reference: '70 - 100',
      source: { indicator: 'Glucosa', unit: 'mg/dL', page: 2 },
    };
    const records = [
      study('2024-01-01', [original]),
      study('2025-01-01', [
        { indicator: 'Glucosa', value: 0.95, unit: 'g/L', reference: '0,7 - 1' },
      ]),
      study('2026-01-01', [
        {
          indicator: 'Glucemia',
          value: 110,
          unit: 'mg/dL',
          reference: '70 - 100',
          source: { indicator: 'Glucemia', unit: 'mg/dL', pendingReview: true },
        },
      ]),
    ];
    const snapshot = JSON.stringify(records);
    const [series] = biomarkerSeries(records);
    expect(series?.unit).toBe('g/L');
    expect(series?.points.map(point => point.value)).toEqual([0.9, 0.95, 1.1]);
    expect(series?.points[0]).toMatchObject({
      original,
      reference: '70 - 100',
      referenceStatus: 'within',
      referenceBounds: { lower: 0.7, upper: 1 },
    });
    expect(series?.points[2]).toMatchObject({
      status: 'provisional',
      referenceStatus: 'high',
      referenceAssessment: { state: 'high' },
      referenceBounds: { lower: 0.7, upper: 1 },
    });
    expect(JSON.stringify(records)).toBe(snapshot);
    expect(biomarkerSeries(records.slice(0, 1))[0]?.key).toBe(series?.key);
  });

  it('separa porcentajes y métodos, e identifica series provisionales', () => {
    const [series] = biomarkerSeries([
      study('2025-01-01', [
        {
          indicator: 'PCR ultrasensible',
          value: 2,
          unit: 'mg/L',
          source: { indicator: 'PCR ultrasensible', unit: 'mg/L', pendingReview: true },
        },
      ]),
    ]);
    expect(series?.provisional).toBe(true);
    const groups = biomarkerSeries([
      study('2025-01-01', [
        { indicator: 'Albúmina', value: 4, unit: 'g/dL' },
        { indicator: 'Albúmina', value: 60, unit: '%' },
        { indicator: 'PCR', value: 2, unit: 'mg/L' },
        { indicator: 'PCR ultrasensible', value: 2, unit: 'mg/L' },
      ]),
    ]);
    expect(groups).toHaveLength(4);
  });

  it('convierte glucemia a mmol/L y marca discrepancias extremas sin perder originales', () => {
    expect(convertLabValue('Glucemia', 100, 'mg/dL', 'mmol/L')).toBe(5.55);
    expect(convertLabValue('Glucemia', 5.55, 'mmol/L', 'mg/dL')).toBe(100);
    expect(convertLabValue('Creatinina', 100, 'mg/dL', 'mmol/L')).toBeUndefined();
    const [series] = biomarkerSeries([
      study('2024-01-01', [{ indicator: 'Glucemia', value: 100, unit: 'mg/dL' }]),
      study('2025-01-01', [{ indicator: 'Glucemia', value: 5.55, unit: 'mmol/L' }]),
    ]);
    expect(series?.points.map(p => p.value)).toEqual([5.55, 5.55]);
    expect(series?.unit).toBe('mmol/L');
    const [extreme] = biomarkerSeries([
      study('2024-01-01', [{ indicator: 'Prueba', value: 1, unit: 'mg/L' }]),
      study('2025-01-01', [{ indicator: 'Prueba', value: 1000, unit: 'mg/L' }]),
    ]);
    expect(extreme?.points.every(p => p.scaleSuspect)).toBe(true);
    expect(extreme?.points[0]?.original.value).toBe(1);
  });

  it('convierte solo unidades compatibles y evalúa referencias explícitas', () => {
    expect(convertLabValue('Prueba', 1, 'mg/dL', 'mg/L')).toBe(10);
    expect(convertLabValue('Prueba', 1, 'mg/dL', 'mmol/L')).toBeUndefined();
    expect(alternativeLabUnits('%')).toEqual([]);
    expect(canonicalLabUnit('mUI/L')).toBe('mUI/L');
    expect(parseLabReference('70 a 100')).toMatchObject({ lower: 70, upper: 100 });
    expect(parseLabReference('70-100 mg/dL', 'mg/dL')).toMatchObject({ lower: 70, upper: 100 });
    expect(parseLabReference('Hasta 200 mg/dL', 'mg/dL')).toMatchObject({
      upper: 200,
      upperInclusive: true,
    });
    expect(labReferenceStatus(100, '<100')).toBe('high');
    expect(labReferenceStatus(100, '≤100')).toBe('within');
    expect(labReferenceStatus(5, 'según edad')).toBe('unknown');
    expect(parseLabReference('100 - 70')).toBeUndefined();
  });

  it('evalúa rangos, cercanía a los límites (10%) y posición visual en la barra', () => {
    const low = evaluateLabReference(30, '32 - 36');
    expect(low.state).toBe('low');
    expect(low.position).toBeLessThan(20);

    const nearLow = evaluateLabReference(32.2, '32 - 36');
    expect(nearLow.state).toBe('near-low');
    expect(nearLow.position).toBeGreaterThanOrEqual(20);
    expect(nearLow.position).toBeLessThanOrEqual(26);

    const center = evaluateLabReference(34, '32 - 36');
    expect(center.state).toBe('within');
    expect(center.position).toBeCloseTo(50, 5);

    const nearHigh = evaluateLabReference(35.8, '32 - 36');
    expect(nearHigh.state).toBe('near-high');
    expect(nearHigh.position).toBeGreaterThanOrEqual(74);
    expect(nearHigh.position).toBeLessThanOrEqual(80);

    const high = evaluateLabReference(49, '32 - 36');
    expect(high.state).toBe('high');
    expect(high.position).toBeGreaterThan(80);

    expect(evaluateLabReference(150, '< 200')).toEqual({
      state: 'within',
      bounds: { upper: 200, upperInclusive: false },
      position: undefined,
    });
    expect(evaluateLabReference(185, '< 200').state).toBe('near-high');
    expect(evaluateLabReference(200, '< 200').state).toBe('high');
    expect(evaluateLabReference(190, 'Hasta 200 mg/dL', 'mg/dL').state).toBe('near-high');
    expect(evaluateLabReference(42, '> 40').state).toBe('near-low');
    expect(evaluateLabReference(50, '> 40').state).toBe('within');
    expect(evaluateLabReference(35, '> 40').state).toBe('low');
    expect(evaluateLabReference(5, 'según edad')).toEqual({ state: 'unknown' });
  });

  it('limpia restos de razonamiento del modelo en referencias sin alterar rangos válidos', () => {
    expect(
      cleanLabReference(
        '4.00 - 5.20_suprio_typo_correction_or_exact_ocr_value_5.35_from_img_5.35_mil/mm3_ref_4.00_-_5.20_wait_let_us_check_origi'
      )
    ).toBe('4.00 - 5.20');
    expect(
      cleanLabReference(
        '4 - 5.2_MODIFIED_CHECK_VALUE_OR_OMIT_IF_UNSURE_FORMAT_AS_STRINGS_PER_SCHEMA_WAIT_THE_PROMPT_SAYS_REFERENCE_IS_A_STRING_E'
      )
    ).toBe('4 - 5.2');
    expect(cleanLabReference('70 - 100 mg/dL_wait_let_us_check')).toBe('70 - 100 mg/dL');
    expect(cleanLabReference('10 a 49._page 3')).toBe('10 a 49');
    expect(cleanLabReference('3.5 a 5.2_page 1')).toBe('3.5 a 5.2');
    expect(cleanLabReference('70 - 100 page 2')).toBe('70 - 100');
    expect(cleanLabReference('4 - 5.2 wait let us check original image')).toBe('4 - 5.2');
    expect(cleanLabReference('MODIFIED_CHECK_VALUE_OR_OMIT')).toBeUndefined();
    expect(cleanLabReference('_WAIT_CHECK')).toBeUndefined();
    expect(cleanLabReference('4.00 - _WAIT_CHECK')).toBeUndefined();

    for (const valid of [
      '70 - 100',
      '< 200',
      '≤ 100',
      'según edad',
      'H: 13 - 17 / M: 12 - 16',
      'Negativo (< 0,5)',
      '4.00 - 5.20 mil/mm3',
    ]) {
      expect(cleanLabReference(valid)).toBe(valid);
    }

    const [series] = biomarkerSeries([
      study('2018-01-17', [
        {
          indicator: 'Eritrocitos',
          value: 5.35,
          unit: 'mil/mm3',
          reference:
            '4.00 - 5.20_suprio_typo_correction_or_exact_ocr_value_5.35_from_img_5.35_mil/mm3_ref_4.00_-_5.20_wait_let_us_check_origi',
        },
      ]),
    ]);
    expect(series?.points[0]).toMatchObject({
      reference: '4.00 - 5.20',
      referenceStatus: 'high',
      referenceBounds: { lower: 4, upper: 5.2 },
    });
  });
});
