import {cleanLabReference} from './lab-normalization';
import type {Biomarker} from './models';
import {normalize} from './utils';

export interface LabSuggestion {
    biomarker: Biomarker;
    page: number;
    excerpt: string;
}

export interface LabTableColumns {
    indicator: number;
    result: number;
    unit: number;
    reference: number;
    count: number;
}

const indicatorHeader = /^(analisis|determinacion|estudio|indicador|parametro|prueba)$/;
const resultHeader = /^resultados?$/;
const unitHeader = /^(unidad(?:es)?|u\.?m\.?)$/;
const referenceHeader = /^(rangos? de referencia|valores? de referencia|referencias?|intervalos? de referencia)$/;
const resultNumber = /^([+-]?\d+(?:[.,]\d+)?)\s*[*↑↓]?$/u;
const localizedNumber = /^([+-]?\d{1,3}(?:\.\d{3})+,\d+)\s*[*↑↓]?$/u;
const resultWithUnit = /^([+-]?\d{1,3}(?:\.\d{3})+,\d+|[+-]?\d+(?:[.,]\d+)?)\s*[*↑↓]?\s+([A-Za-zµμ%°/][A-Za-z0-9µμ%°/.^*-]{0,23})$/u;
const inlineColonLine = /^([^:]{2,120}):\s+([+-]?\d{1,3}(?:\.\d{3})+,\d+|[+-]?\d+(?:[.,]\d+)?)\s*[*↑↓]?(?:\s+([A-Za-zµμ%°/][A-Za-z0-9µμ%°/.^*-]{0,23}))?(?:\s+(?:\(([^)]{1,120})\)|(?:ref(?:erencia)?|v\.?\s*r\.?)\s*:?\s*(.{1,120})))?$/iu;
const ambiguousThousands = /^[+-]?[1-9]\d{0,2}\.\d{3}$/;
const excludedIndicator = /^(fecha|hora|paciente|protocolo|orden|documento|dni|pagina|metodo|tecnica|observaciones?|muestra|edad|telefono|matricula|medico|solicitante|obra social|afiliado)\b/;

function parseTableNumber(raw: string): number | undefined {
    const trimmed = raw.trim();
    const valueText = trimmed.match(localizedNumber)?.[1]?.replaceAll('.', '') ?? trimmed.match(resultNumber)?.[1];
    if (!valueText || ambiguousThousands.test(valueText)) return undefined;
    const value = Number(valueText.replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
}

function parseResultCell(raw: string): {value: number; inlineUnit: string} | undefined {
    const exact = parseTableNumber(raw);
    if (exact !== undefined) return {value: exact, inlineUnit: ''};
    const match = raw.trim().match(resultWithUnit);
    if (!match) return undefined;
    const value = parseTableNumber(match[1]!);
    if (value === undefined) return undefined;
    return {value, inlineUnit: match[2]!.trim()};
}

function isValidIndicator(name: string): boolean {
    const trimmed = name.trim();
    return Boolean(trimmed) && /\p{L}/u.test(trimmed) && !excludedIndicator.test(normalize(trimmed)) && trimmed.length <= 120;
}

export function extractLabPage(
    text: string,
    page: number,
    initialColumns?: LabTableColumns,
): {suggestions: LabSuggestion[]; columns?: LabTableColumns} {
    const suggestions: LabSuggestion[] = [];
    let columns: LabTableColumns | undefined = initialColumns;

    for (const line of text.split('\n')) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        const cells = trimmedLine.split(/\s{2,}|\t/);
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

        if (columns && cells.length >= Math.max(columns.indicator, columns.result) + 1 && cells.length <= columns.count) {
            const name = cells[columns.indicator]?.trim() ?? '';
            const parsedResult = parseResultCell(cells[columns.result] ?? '');
            if (parsedResult && isValidIndicator(name)) {
                const separateUnit = columns.unit >= 0 ? (cells[columns.unit]?.trim() ?? '') : '';
                const unit = separateUnit || parsedResult.inlineUnit;
                const reference = columns.reference >= 0 ? cells[columns.reference]?.trim() || undefined : undefined;
                if (unit.length <= 25 && (reference?.length ?? 0) <= 120) {
                    suggestions.push({
                        biomarker: {indicator: name, value: parsedResult.value, unit, reference},
                        page,
                        excerpt: trimmedLine,
                    });
                    continue;
                }
            }
        }

        if (cells.length <= 2) {
            const inline = trimmedLine.match(inlineColonLine);
            if (inline) {
                const name = inline[1]!.trim();
                const value = parseTableNumber(inline[2]!);
                const unit = inline[3]?.trim() ?? '';
                const reference = (inline[4] ?? inline[5])?.trim() || undefined;
                if (value !== undefined && isValidIndicator(name) && unit.length <= 25 && (reference?.length ?? 0) <= 120) {
                    suggestions.push({
                        biomarker: {indicator: name, value, unit, reference},
                        page,
                        excerpt: trimmedLine,
                    });
                }
            }
        }
    }
    return {suggestions, columns};
}

export function extractLabSuggestions(text: string, page: number): LabSuggestion[] {
    return extractLabPage(text, page).suggestions;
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

export const LAB_JSON_PROMPT = [
    'Extraé todos los resultados numéricos de laboratorio de este informe y devolvé únicamente un JSON válido (sin texto adicional) con esta estructura:',
    '[{"indicator":"Glucemia","value":94.5,"unit":"mg/dL","reference":"70 - 100","page":1}]',
    'Reglas:',
    '- "value" debe ser un número JSON (usá punto para decimales y sin separador de miles, ej. 6250.75).',
    '- Omití resultados cualitativos (como "Negativo", "Normal", "< 0.1").',
    '- Normalizá las unidades estándar sin punto final (ej. "g/dL", "mg/dL", "U/L", "mEq/L", "mmol/L", "µUI/mL", "%").',
    '- Si falta la unidad dejá "" y si falta el rango de referencia omití "reference".',
].join('\n');

export function buildLabJsonPrompt(knownIndicators: readonly string[] = []): string {
    const unique = [...new Set(knownIndicators.map(item => item.trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'es-AR'))
        .slice(0, 200);
    if (!unique.length) return LAB_JSON_PROMPT;
    return [
        LAB_JSON_PROMPT,
        '- Si un análisis equivale clínicamente a uno de los indicadores ya cargados en el historial, usá exactamente ese nombre (respetando la unidad real del estudio; nunca mezcles escalas distintas como "%" con "g/dL"):',
        unique.join(', '),
    ].join('\n');
}

export interface LabJsonParseResult {
    suggestions: LabSuggestion[];
    skipped: number;
    error?: string;
}

const jsonListKeys = ['biomarkers', 'resultados', 'results', 'indicadores', 'items', 'datos', 'data', 'parametros', 'parámetros'];

function pickString(record: Record<string, unknown>, keys: readonly string[]): string {
    for (const key of keys) {
        const value = record[key];
        if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 120);
    }
    return '';
}

function parseJsonNumber(value: unknown): number | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    const text = trimmed.match(localizedNumber)?.[1]?.replaceAll('.', '') ?? trimmed.match(resultNumber)?.[1];
    if (!text) return undefined;
    const parsed = Number(text.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : undefined;
}

function parseRawJson(raw: string): unknown {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
    const candidate = fenced ?? raw.trim();
    try {
        return JSON.parse(candidate);
    } catch {
        const start = candidate.search(/[[{]/);
        const end = Math.max(candidate.lastIndexOf(']'), candidate.lastIndexOf('}'));
        if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
        throw new SyntaxError('invalid json');
    }
}

export function parseLabJson(raw: string): LabJsonParseResult {
    if (!raw.trim()) {
        return {suggestions: [], skipped: 0, error: 'Pegá el JSON con los resultados de laboratorio.'};
    }
    let parsed: unknown;
    try {
        parsed = parseRawJson(raw);
    } catch {
        return {suggestions: [], skipped: 0, error: 'El texto no es un JSON válido. Revisá que esté completo.'};
    }
    let list: unknown;
    if (Array.isArray(parsed)) {
        list = parsed;
    } else if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>;
        list = jsonListKeys.map(key => record[key]).find(Array.isArray);
    }
    if (!Array.isArray(list)) {
        return {
            suggestions: [],
            skipped: 0,
            error: 'El JSON debe ser una lista de resultados, por ejemplo: [{"indicator":"Glucemia","value":94,"unit":"mg/dL"}].',
        };
    }

    const suggestions: LabSuggestion[] = [];
    let skipped = 0;
    for (const item of list) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            skipped++;
            continue;
        }
        const record = item as Record<string, unknown>;
        const indicator = pickString(record, [
            'indicator', 'indicador', 'parametro', 'parámetro', 'determinacion', 'determinación', 'analisis', 'análisis', 'nombre', 'name',
        ]);
        const value = parseJsonNumber(record.value ?? record.valor ?? record.resultado ?? record.result);
        if (!indicator || value === undefined) {
            skipped++;
            continue;
        }
        const unit = pickString(record, ['unit', 'unidad', 'unidades', 'um']);
        const reference = cleanLabReference(pickString(record, [
            'reference', 'referencia', 'rango', 'rango_referencia', 'valores_de_referencia', 'valor_de_referencia', 'intervalo',
        ]));
        const rawPage = Number(record.page ?? record.pagina ?? record.página);
        const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
        const excerpt = `JSON · ${indicator}: ${value}${unit ? ` ${unit}` : ''}${reference ? ` (${reference})` : ''}`;
        suggestions.push({biomarker: {indicator, value, unit, reference}, page, excerpt});
    }
    if (!suggestions.length) {
        return {suggestions: [], skipped, error: 'No encontramos resultados numéricos válidos en el JSON.'};
    }
    return {suggestions, skipped};
}
