import {describe, expect, it} from 'vitest';
import {cleanBiomarkers} from '@domain/health-tracking';
import {addLabSuggestions, availableLabSuggestions, extractLabSuggestions, planLabImport} from '@domain/lab-extraction';

const table = [
    'Determinación  Resultado  Unidad  Valores de referencia',
    'Glucemia  94,5  mg/dL  70 - 100',
    'Leucocitos  6.250,75  células/µL  4.000 - 10.000',
    'Colesterol  180*  mg/dL  < 200',
    'Marcador  < 0,1  mg/dL  < 0,3',
    'Lectura ambigua  5.400  mg/dL  1 - 2',
    'Sin resultado    mg/dL  2 - 4',
    'Fecha de toma  12  días  1 - 30',
].join('\n');

describe('laboratory extraction', () => {
    it('keeps numeric results, units, reference text and source page distinct', () => {
        const rows = extractLabSuggestions(table, 3);
        expect(rows.map(row => row.biomarker)).toEqual([
            {indicator: 'Glucemia', value: 94.5, unit: 'mg/dL', reference: '70 - 100'},
            {indicator: 'Leucocitos', value: 6250.75, unit: 'células/µL', reference: '4.000 - 10.000'},
            {indicator: 'Colesterol', value: 180, unit: 'mg/dL', reference: '< 200'},
        ]);
        expect(rows[0]).toMatchObject({page: 3, excerpt: 'Glucemia  94,5  mg/dL  70 - 100'});
        expect(extractLabSuggestions('Glucemia  94,5  mg/dL  70 - 100', 1)).toEqual([]);
        expect(extractLabSuggestions('Análisis  Valor de referencia  Resultado\nSodio  135 - 145  140', 1)[0]?.biomarker.value).toBe(140);
    });

    it('preserves corrected rows through cleaning and skips a repeat extraction', () => {
        const rows = extractLabSuggestions(table, 1);
        const existing = [{indicator: 'GLUCEMIA', value: 95, unit: 'mg/dL'}];
        expect(availableLabSuggestions(existing, [...rows, ...rows])).toHaveLength(2);
        const draft = addLabSuggestions(existing, [...rows, ...rows]);
        expect(draft).toHaveLength(3);
        expect(draft[0]).toEqual(existing[0]);
        const corrected = draft.map(row => row.indicator === 'Leucocitos'
            ? {...row, indicator: 'Glóbulos blancos', unit: 'por µL', value: 6250}
            : row);
        const stored = cleanBiomarkers(JSON.parse(JSON.stringify(corrected)));
        expect(availableLabSuggestions(stored, rows)).toEqual([]);
        expect(addLabSuggestions(stored, rows)).toEqual(stored);
    });

    it('imports unique rows with units and keeps conflicts for manual review', () => {
        const rows = extractLabSuggestions([
            'Determinación  Resultado  Unidad',
            'Glucemia  94,5  mg/dL',
            'Sodio  140  mmol/L',
            'Sodio  141  mmol/L',
            'Potasio  4,5  mmol/L',
            'Potasio  4,5  mmol/L',
            'Determinación  Resultado',
            'TSH  1,7',
        ].join('\n'), 2);
        const existing = [{indicator: 'Glucosa', value: 93, unit: 'mg/dL',
            source: {indicator: 'Glucemia', unit: 'mg/dL'}}];
        const result = planLabImport(existing, rows);
        expect(result.needsReview.map(row => row.biomarker.indicator)).toEqual(['Sodio', 'Sodio', 'TSH']);
        expect(result.imported).toHaveLength(1);
        expect(cleanBiomarkers(JSON.parse(JSON.stringify(result.imported)))[0]).toMatchObject({
            indicator: 'Potasio', value: 4.5, unit: 'mmol/L',
            source: {indicator: 'Potasio', unit: 'mmol/L', page: 2, pendingReview: true},
        });
        expect(planLabImport([...existing, ...result.imported], rows).imported).toEqual([]);
    });
});
