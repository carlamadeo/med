/** Main-thread boundary: validate the attachment, then delegate all PDF work. */
import {proxy, releaseProxy, wrap, type Remote} from 'comlink';
import {extractFields, type ExtractedFields} from '@domain/extract';
import {extractLabSuggestions, type LabSuggestion} from '@domain/lab-extraction';
import type {AnalysisProgress, PdfWorkerApi} from '@workers/protocol';
import type {OcrWorkerApi} from '@workers/ocr.worker';
import {extractLabSuggestionsWithGemini} from './gemini-lab';

export {signatureImages} from '@domain/pdf-signatures';
export type {AnalysisProgress} from '@workers/protocol';
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

async function runWorkerTask<Api, Result>(
    worker: Worker,
    signal: AbortSignal,
    startupError: string,
    run: (api: Remote<Api>, base: string) => Promise<Result>,
): Promise<Result> {
    const api = wrap<Api>(worker);
    try {
        signal.throwIfAborted();
        return await new Promise<Result>((resolve, reject) => {
            const stop = () => reject(signal.reason);
            const failed = () => reject(new Error(startupError));
            signal.addEventListener('abort', stop, {once: true});
            worker.addEventListener('error', failed);
            worker.addEventListener('messageerror', failed);
            const cleanup = () => {
                signal.removeEventListener('abort', stop);
                worker.removeEventListener('error', failed);
                worker.removeEventListener('messageerror', failed);
            };
            const base = new URL(`${import.meta.env.BASE_URL}vendor/`, document.baseURI).href;
            run(api, base).then(resolve, reject).finally(cleanup);
            // Abort must also clean up if the worker never answers the outstanding RPC.
            signal.addEventListener('abort', cleanup, {once: true});
        });
    } finally {
        api[releaseProxy]();
        worker.terminate();
    }
}

export async function validateDocument(file: Blob): Promise<'application/pdf' | 'image/jpeg' | 'image/png'> {
    if (file.size > MAX_DOCUMENT_BYTES) throw new Error('El informe supera el límite de 20 MB.');
    const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    if ([37, 80, 68, 70, 45].every((value, index) => bytes[index] === value)) return 'application/pdf';
    if ([255, 216, 255].every((value, index) => bytes[index] === value)) return 'image/jpeg';
    if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'image/png';
    throw new Error('Elegí un archivo PDF, JPEG o PNG válido.');
}

export async function extractLabFromDocument(
    file: File,
    signal: AbortSignal,
    onPage: (page: number, total: number) => void,
    includeOcr = false,
    geminiApiKey?: string,
    knownIndicators?: readonly string[],
): Promise<LabSuggestion[]> {
    signal.throwIfAborted();
    const type = await validateDocument(file);
    signal.throwIfAborted();
    const key = geminiApiKey?.trim();
    if (key && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        onPage(1, 1);
        return extractLabSuggestionsWithGemini(file, {apiKey: key, knownIndicators, signal});
    }
    if (type !== 'application/pdf') {
        if (!includeOcr) throw new Error('Elegí un informe PDF.');
        onPage(1, 1);
        const text = await runWorkerTask<OcrWorkerApi, string>(
            new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), {type: 'module', name: 'lab-ocr'}),
            signal,
            'No pudimos iniciar la lectura de la imagen.',
            async (api, base) => {
                await api.initialize(base, proxy(() => {}));
                await api.sparseMode();
                return api.recognizeTable(file);
            },
        );
        return extractLabSuggestions(text, 1);
    }
    return runWorkerTask<PdfWorkerApi, LabSuggestion[]>(
        new Worker(new URL('../workers/pdf.worker.ts', import.meta.url), {type: 'module', name: 'lab-analysis'}),
        signal,
        'No pudimos iniciar la lectura de resultados.',
        (api, base) => api.extractLab(file, base, proxy((page: number, total: number) => {
            if (!signal.aborted) onPage(page, total);
        }), includeOcr),
    );
}

export async function analyzePdf(
    file: File,
    signal: AbortSignal,
    onScan: () => void,
    onProgress?: (event: AnalysisProgress) => void,
    institutions: readonly string[] = [],
): Promise<ExtractedFields> {
    signal.throwIfAborted();
    const type = await validateDocument(file);
    signal.throwIfAborted();
    if (type !== 'application/pdf') {
        onScan();
        const text = await runWorkerTask<OcrWorkerApi, string>(
            new Worker(new URL('../workers/ocr.worker.ts', import.meta.url), {type: 'module', name: 'ocr-analysis'}),
            signal,
            'No pudimos iniciar la lectura de la imagen.',
            (api, base) =>
                api.initialize(base, proxy((progress: number) => {
                    if (!signal.aborted) onProgress?.({stage: 'ocr', page: 1, total: 1, progress});
                })).then(() => api.recognize(new Blob([file], {type}))),
        );
        return extractFields(text, institutions);
    }
    let scanned = false;
    return runWorkerTask<PdfWorkerApi, ExtractedFields>(
        new Worker(new URL('../workers/pdf.worker.ts', import.meta.url), {type: 'module', name: 'pdf-analysis'}),
        signal,
        'No pudimos iniciar la lectura del PDF.',
        (api, base) =>
            api.analyze(file, base, proxy((event: AnalysisProgress) => {
                if (signal.aborted) return;
                if (event.stage === 'ocr' && !scanned) {
                    scanned = true;
                    onScan();
                }
                onProgress?.(event);
            }), institutions),
    );
}
