import {cleanBiomarkers} from '@domain/health-tracking';
import {buildLabJsonPrompt, labIndicatorKey, parseLabJson, type LabSuggestion} from '@domain/lab-extraction';
import {canonicalLabUnit, formatLabIndicatorName} from '@domain/lab-normalization';
import type {Biomarker} from '@domain/models';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MAX_INLINE_BYTES = 20 * 1024 * 1024;
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

const RESPONSE_SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: {
            indicator: {type: 'STRING'},
            value: {type: 'NUMBER'},
            unit: {type: 'STRING'},
            reference: {type: 'STRING'},
            page: {type: 'INTEGER'},
        },
        required: ['indicator', 'value', 'unit'],
    },
} as const;

export interface GeminiLabOptions {
    apiKey: string;
    model?: string;
    knownIndicators?: readonly string[];
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    retryDelaysMs?: readonly number[];
}

export interface LabNormalizationEntry {
    indicator: string;
    unit: string;
}

export interface LabNormalizationMapping {
    fromIndicator: string;
    fromUnit: string;
    toIndicator: string;
    toUnit: string;
}

const NORMALIZATION_SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: {
            fromIndicator: {type: 'STRING'},
            fromUnit: {type: 'STRING'},
            toIndicator: {type: 'STRING'},
            toUnit: {type: 'STRING'},
        },
        required: ['fromIndicator', 'fromUnit', 'toIndicator', 'toUnit'],
    },
} as const;

interface GeminiCandidate {
    content?: {
        parts?: Array<{text?: string}>;
    };
}

interface GeminiResponse {
    candidates?: GeminiCandidate[];
    error?: {message?: string};
}

function bytesToBase64(bytes: Uint8Array): string {
    const chunkSize = 0x8000;
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal!.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, {once: true});
    });
}

function retryWaitMs(response: Response, fallbackMs: number): number {
    const header = response.headers.get('retry-after');
    if (!header) return fallbackMs;
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 60_000);
    return fallbackMs;
}

export async function extractLabSuggestionsWithGemini(
    file: File,
    {
        apiKey,
        model = DEFAULT_GEMINI_MODEL,
        knownIndicators,
        fetchImpl = fetch,
        signal,
        retryDelaysMs = RETRY_DELAYS_MS,
    }: GeminiLabOptions,
): Promise<LabSuggestion[]> {
    const key = apiKey.trim();
    if (!key) throw new Error('Configurá una clave API de Gemini antes de ejecutar la extracción.');
    if (file.size > MAX_INLINE_BYTES) {
        throw new Error('El archivo supera el límite de 20 MB para envío directo a Gemini.');
    }

    const mimeType = file.type.split(';')[0] || 'application/pdf';
    const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    signal?.throwIfAborted();

    const url = `${GEMINI_API_BASE}${encodeURIComponent(model)}:generateContent`;
    const body = JSON.stringify({
        contents: [{
            parts: [
                {text: buildLabJsonPrompt(knownIndicators)},
                {inline_data: {mime_type: mimeType, data}},
            ],
        }],
        generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
        },
    });

    let response: Response | undefined;
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        const timeout = AbortSignal.timeout(120_000);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        response = await fetchImpl(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': key,
            },
            body,
            signal: requestSignal,
        });
        if (response.ok) break;
        const retryable = response.status === 429 || response.status === 503;
        const waitMs = retryDelaysMs[attempt];
        if (!retryable || waitMs === undefined) {
            const payload = await response.json().catch(() => undefined) as GeminiResponse | undefined;
            const detail = payload?.error?.message?.trim();
            throw new Error(detail ? `Gemini devolvió ${response.status}: ${detail}` : `Gemini devolvió HTTP ${response.status}.`);
        }
        await waitWithSignal(retryWaitMs(response, waitMs), signal);
    }

    const payload = await response!.json() as GeminiResponse;
    const text = payload.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('').trim() ?? '';
    if (!text || text === '[]') return [];

    const parsed = parseLabJson(text);
    if (parsed.error) {
        if (parsed.suggestions.length === 0 && text.startsWith('[')) return [];
        throw new Error(`No pudimos interpretar la respuesta de Gemini: ${parsed.error}`);
    }

    const seen = new Set<string>();
    const unique: LabSuggestion[] = [];
    for (const suggestion of parsed.suggestions) {
        const dedupKey = labIndicatorKey(suggestion.biomarker);
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        unique.push({
            ...suggestion,
            excerpt: suggestion.excerpt.replace(/^JSON · /, 'Gemini · '),
        });
    }
    return unique;
}

export async function extractBiomarkersWithGemini(
    file: File,
    options: GeminiLabOptions,
): Promise<Biomarker[]> {
    const suggestions = await extractLabSuggestionsWithGemini(file, options);
    return cleanBiomarkers(suggestions.map(({biomarker, page}) => ({
        ...biomarker,
        source: {
            indicator: biomarker.indicator,
            unit: biomarker.unit,
            page,
            pendingReview: true,
        },
    })));
}

export async function proposeLabNormalizationWithGemini(
    entries: readonly LabNormalizationEntry[],
    {
        apiKey,
        model = DEFAULT_GEMINI_MODEL,
        fetchImpl = fetch,
        signal,
        retryDelaysMs = RETRY_DELAYS_MS,
    }: GeminiLabOptions,
): Promise<LabNormalizationMapping[]> {
    const key = apiKey.trim();
    if (!key) throw new Error('Configurá una clave API de Gemini antes de normalizar.');
    if (!entries.length) return [];

    const prompt = [
        'Te paso una lista JSON de pares {indicator, unit} extraídos de análisis clínicos de distintos laboratorios en Argentina.',
        'Tu tarea es unificar los nombres y unidades que correspondan exactamente al mismo parámetro clínico y a la misma escala de medición.',
        'Reglas estrictas:',
        '- Agrupá sinónimos, abreviaturas y errores de OCR (ej. "Alanina Aminotransferasa (ALT)" + "ALT (TGP)" → "ALT (TGP)"; "Ancho de Distrib.Ent.(RDW)" → "RDW"; "ALBUMINA" → "Albúmina").',
        '- Normalizá unidades equivalentes sin punto final (ej. "gr/dL.", "g/dl" → "g/dL"; "U/I", "U/l", "UI/L" → "U/L"; "mg/dl" → "mg/dL").',
        '- NUNCA cambies ni mezcles escalas distintas (ej. jamás conviertas "%" a "g/dL" ni viceversa, ni "10^3/µL" a "%").',
        '- Usá nombres claros en español (evitá TODO MAYÚSCULAS salvo siglas como TSH, RDW, GGT, VCM, HCM, CHCM, HbA1c, ALT (TGP), AST (TGO)).',
        '- Devolvé ÚNICAMENTE los pares que necesitan cambiar (si un par ya está bien, omitilo).',
        '',
        JSON.stringify(entries),
    ].join('\n');

    const url = `${GEMINI_API_BASE}${encodeURIComponent(model)}:generateContent`;
    const body = JSON.stringify({
        contents: [{parts: [{text: prompt}]}],
        generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            responseSchema: NORMALIZATION_SCHEMA,
        },
    });

    let response: Response | undefined;
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        const timeout = AbortSignal.timeout(120_000);
        const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
        response = await fetchImpl(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': key,
            },
            body,
            signal: requestSignal,
        });
        if (response.ok) break;
        const retryable = response.status === 429 || response.status === 503;
        const waitMs = retryDelaysMs[attempt];
        if (!retryable || waitMs === undefined) {
            const payload = await response.json().catch(() => undefined) as GeminiResponse | undefined;
            const detail = payload?.error?.message?.trim();
            throw new Error(detail ? `Gemini devolvió ${response.status}: ${detail}` : `Gemini devolvió HTTP ${response.status}.`);
        }
        await waitWithSignal(retryWaitMs(response, waitMs), signal);
    }

    const payload = await response!.json() as GeminiResponse;
    const text = payload.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('').trim() ?? '';
    if (!text || text === '[]') return [];

    let rawList: unknown;
    try {
        rawList = JSON.parse(text);
    } catch {
        throw new Error('Gemini devolvió un JSON inválido al proponer la normalización.');
    }
    if (!Array.isArray(rawList)) return [];

    const validMappings: LabNormalizationMapping[] = [];
    for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const fromIndicator = typeof record.fromIndicator === 'string' ? record.fromIndicator.trim() : '';
        const fromUnit = typeof record.fromUnit === 'string' ? record.fromUnit.trim() : '';
        const toIndicator = typeof record.toIndicator === 'string'
            ? formatLabIndicatorName(record.toIndicator).slice(0, 120)
            : '';
        const toUnit = typeof record.toUnit === 'string' ? canonicalLabUnit(record.toUnit).slice(0, 120) : '';
        if (!fromIndicator || !toIndicator) continue;
        // Safety guardrail: never cross between percentage and non-percentage scales.
        if ((canonicalLabUnit(fromUnit) === '%') !== (toUnit === '%')) continue;
        if (fromIndicator === toIndicator && fromUnit === toUnit) continue;
        validMappings.push({fromIndicator, fromUnit, toIndicator, toUnit});
    }
    return validMappings;
}
