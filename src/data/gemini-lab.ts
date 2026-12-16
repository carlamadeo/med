import {cleanBiomarkers} from '@domain/health-tracking';
import {LAB_JSON_PROMPT, labIndicatorKey, parseLabJson, type LabSuggestion} from '@domain/lab-extraction';
import type {Biomarker} from '@domain/models';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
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
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    retryDelaysMs?: readonly number[];
}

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
                {text: LAB_JSON_PROMPT},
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
