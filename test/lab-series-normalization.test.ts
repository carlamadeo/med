import { describe, expect, it } from 'vitest';
import { biomarkerSeries } from '@domain/health-tracking';
import {
  alternativeLabUnits,
  canonicalLabUnit,
  convertLabValue,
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
    expect(series?.points[2]).toMatchObject({ status: 'provisional', referenceStatus: 'unknown' });
    expect(series?.points[2]?.referenceBounds).toBeUndefined();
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
    expect(labReferenceStatus(100, '<100')).toBe('high');
    expect(labReferenceStatus(100, '≤100')).toBe('within');
    expect(labReferenceStatus(5, 'según edad')).toBe('unknown');
    expect(parseLabReference('100 - 70')).toBeUndefined();
  });
});
