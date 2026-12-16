import {describe, expect, it} from 'vitest';
import {cleanBiomarkers} from '@domain/health-tracking';
import {
    addLabSuggestions,
    availableLabSuggestions,
    extractLabPage,
    extractLabSuggestions,
    LAB_JSON_PROMPT,
    parseLabJson,
    planLabImport,
} from '@domain/lab-extraction';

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

    it('parses Gemini JSON output including markdown fences, Spanish keys and localized numbers', () => {
        expect(LAB_JSON_PROMPT).toContain('"indicator"');
        const fenced = [
            'Aquí tenés los resultados:',
            '```json',
            JSON.stringify([
                {indicator: 'Glucemia', value: 94.5, unit: 'mg/dL', reference: '70 - 100', page: 2},
                {indicador: 'Leucocitos', valor: '6.250,75', unidad: 'células/µL', referencia: '4.000 - 10.000'},
                {indicator: 'Orina', value: 'Negativo', unit: ''},
            ]),
            '```',
        ].join('\n');
        const result = parseLabJson(fenced);
        expect(result.error).toBeUndefined();
        expect(result.skipped).toBe(1);
        expect(result.suggestions.map(row => ({...row.biomarker, page: row.page}))).toEqual([
            {indicator: 'Glucemia', value: 94.5, unit: 'mg/dL', reference: '70 - 100', page: 2},
            {indicator: 'Leucocitos', value: 6250.75, unit: 'células/µL', reference: '4.000 - 10.000', page: 1},
        ]);

        const wrapped = parseLabJson('{"resultados":[{"parametro":"TSH","resultado":"1,85","unidad":"µUI/mL"}]}');
        expect(wrapped.error).toBeUndefined();
        expect(wrapped.suggestions[0]?.biomarker).toEqual({
            indicator: 'TSH', value: 1.85, unit: 'µUI/mL', reference: undefined,
        });

        expect(parseLabJson('   ').error).toContain('Pegá el JSON');
        expect(parseLabJson('no es json').error).toContain('JSON válido');
        expect(parseLabJson('{"foo":123}').error).toContain('lista de resultados');
        expect(parseLabJson('[{"indicator":"Orina","value":"Negativo"}]').error).toContain('resultados numéricos válidos');
    });

    it('handles missing trailing columns, value+unit in one cell, multi-page tables and inline colon rows', () => {
        const page1 = [
            'Determinación  Resultado  Unidad  Valores de referencia',
            'Creatinina  0,92  mg/dL',
            'Sodio  140 mmol/L',
        ].join('\n');
        const first = extractLabPage(page1, 1);
        expect(first.suggestions.map(row => row.biomarker)).toEqual([
            {indicator: 'Creatinina', value: 0.92, unit: 'mg/dL', reference: undefined},
            {indicator: 'Sodio', value: 140, unit: 'mmol/L', reference: undefined},
        ]);

        // Page 2 continues the table without repeating headers
        const page2 = 'Potasio  4,4  mmol/L  3,5 - 5,1';
        const second = extractLabPage(page2, 2, first.columns);
        expect(second.suggestions.map(row => ({...row.biomarker, page: row.page}))).toEqual([
            {indicator: 'Potasio', value: 4.4, unit: 'mmol/L', reference: '3,5 - 5,1', page: 2},
        ]);

        // Inline colon rows without a table header
        const inline = [
            'Paciente: 12345',
            'Edad: 34 años',
            'Glucemia: 94,5 mg/dL (70 - 100)',
            'Hemoglobina: 13.8 g/dL Ref: 12.0 - 16.0',
            'TSH: 2,1 µUI/mL',
        ].join('\n');
        expect(extractLabSuggestions(inline, 1).map(row => row.biomarker)).toEqual([
            {indicator: 'Glucemia', value: 94.5, unit: 'mg/dL', reference: '70 - 100'},
            {indicator: 'Hemoglobina', value: 13.8, unit: 'g/dL', reference: '12.0 - 16.0'},
            {indicator: 'TSH', value: 2.1, unit: 'µUI/mL', reference: undefined},
        ]);
    });
});
