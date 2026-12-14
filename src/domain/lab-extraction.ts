import type {Biomarker} from './models';
import {normalize} from './utils';

export interface LabSuggestion {
    biomarker: Biomarker;
    page: number;
    excerpt: string;
}

const indicatorHeader = /^(analisis|determinacion|estudio|indicador|parametro|prueba)$/;
const resultHeader = /^resultados?$/;
const unitHeader = /^(unidad(?:es)?|u\.?m\.?)$/;
const referenceHeader = /^(rangos? de referencia|valores? de referencia|referencias?|intervalos? de referencia)$/;
const resultNumber = /^([+-]?\d+(?:[.,]\d+)?)\s*[*↑↓]?$/u;
const localizedNumber = /^([+-]?\d{1,3}(?:\.\d{3})+,\d+)\s*[*↑↓]?$/u;
const ambiguousThousands = /^[+-]?[1-9]\d{0,2}\.\d{3}$/;
const excludedIndicator = /^(fecha|hora|paciente|protocolo|orden|documento|dni|pagina|metodo|tecnica|observaciones?|muestra)\b/;

export function extractLabSuggestions(text: string, page: number): LabSuggestion[] {
    const suggestions: LabSuggestion[] = [];
    let columns: {indicator: number; result: number; unit: number; reference: number; count: number} | undefined;

    for (const line of text.split('\n')) {
        const cells = line.trim().split(/\s{2,}|\t/);
        const headings = cells.map(normalize);
        const result = headings.findIndex(label => resultHeader.test(label));
        const indicator = headings.findIndex(label => indicatorHeader.test(label));
        if (result >= 0) {
            columns = result > 0 && (indicator >= 0 || result === 1) ? {
                indicator: Math.max(0, indicator),
                result,
                unit: headings.findIndex(label => unitHeader.test(label)),
                reference: headings.findIndex(label => referenceHeader.test(label)),
                count: cells.length,
            } : undefined;
            continue;
        }
        if (!columns || cells.length !== columns.count) continue;

        const name = cells[columns.indicator] ?? '';
        const raw = cells[columns.result] ?? '';
        const valueText = raw.match(localizedNumber)?.[1]?.replaceAll('.', '') ?? raw.match(resultNumber)?.[1];
        if (!valueText || ambiguousThousands.test(valueText) || !/\p{L}/u.test(name) ||
            excludedIndicator.test(normalize(name)) || name.length > 120) continue;

        const unit = cells[columns.unit] ?? '';
        const reference = cells[columns.reference];
        const value = Number(valueText.replace(',', '.'));
        if (!Number.isFinite(value) || unit.length > 25 || (reference?.length ?? 0) > 120) continue;
        suggestions.push({biomarker: {indicator: name, value, unit, reference}, page, excerpt: line.trim()});
    }
    return suggestions;
}

export function labIndicatorKey({indicator, unit}: Pick<Biomarker, 'indicator' | 'unit'>): string {
    return JSON.stringify([normalize(indicator).replace(/\s+/g, ' '), unit.trim()]);
}

export function availableLabSuggestions(
    existing: readonly Biomarker[],
    suggestions: readonly LabSuggestion[],
): LabSuggestion[] {
    const saved = new Set(existing.flatMap(row => [labIndicatorKey(row), labIndicatorKey(row.source ?? row)]));
    const seen = new Set<string>();
    return suggestions.filter(({biomarker}) => {
        const indicator = labIndicatorKey(biomarker);
        const measurement = JSON.stringify([indicator, biomarker.value, biomarker.reference ?? '']);
        if (saved.has(indicator) || seen.has(measurement)) return false;
        seen.add(measurement);
        return true;
    });
}

export function addLabSuggestions(existing: Biomarker[], suggestions: readonly LabSuggestion[]): Biomarker[] {
    const added = [...existing];
    for (const {biomarker} of suggestions) {
        const key = labIndicatorKey(biomarker);
        if (added.some(row => labIndicatorKey(row) === key || (row.source && labIndicatorKey(row.source) === key))) continue;
        added.push({...biomarker, source: {indicator: biomarker.indicator, unit: biomarker.unit}});
    }
    return added;
}

export function planLabImport(existing: Biomarker[], suggestions: readonly LabSuggestion[]) {
    const available = availableLabSuggestions(existing, suggestions);
    const counts = new Map<string, number>();
    for (const {biomarker} of available) {
        const key = labIndicatorKey(biomarker);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ready = available.filter(({biomarker}) =>
        biomarker.unit.trim() && counts.get(labIndicatorKey(biomarker)) === 1);
    const imported = ready.map(({biomarker, page}) => ({
        ...biomarker,
        source: {indicator: biomarker.indicator, unit: biomarker.unit, page, pendingReview: true},
    }));
    const readyRows = new Set(ready);
    return {imported, needsReview: available.filter(row => !readyRows.has(row))};
}
