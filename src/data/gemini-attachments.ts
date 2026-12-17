import { cleanAttachmentSummary } from '@domain/appointments';
import type { AppointmentAttachmentCategory } from '@domain/models';
import { DEFAULT_GEMINI_MODEL } from './gemini-lab';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MAX_INLINE_BYTES = 20 * 1024 * 1024;
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];

const SUMMARY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: {
      type: 'STRING',
      description:
        'Resumen breve en español del estudio solicitado o medicamento recetado (máximo 140 caracteres), sin datos del paciente ni del médico.',
    },
  },
  required: ['summary'],
} as const;

export interface GeminiAttachmentOptions {
  apiKey: string;
  category: AppointmentAttachmentCategory;
  model?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
}

interface GeminiCandidate {
  content?: {
    parts?: Array<{ text?: string }>;
  };
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
  error?: { message?: string };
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
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryWaitMs(response: Response, fallbackMs: number): number {
  const header = response.headers.get('retry-after');
  if (!header) return fallbackMs;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 60_000);
  return fallbackMs;
}

export function buildAttachmentSummaryPrompt(category: AppointmentAttachmentCategory): string {
  if (category === 'order') {
    return [
      'Analizá esta orden o solicitud de estudios médicos.',
      'Devolvé únicamente un JSON con el campo "summary" en español indicando de forma concisa qué estudio o estudios se solicitan.',
      'Reglas estrictas:',
      '- Máximo 140 caracteres, en una sola línea, sin viñetas ni Markdown.',
      '- Ejemplos: "Hemograma completo, glucemia y TSH", "Ecografía abdominal", "Radiografía de tórax frente y perfil".',
      '- No incluyas nombre del paciente, DNI, obra social, médico, matrícula, domicilio ni fecha.',
      '- Si la imagen o PDF es ilegible o no corresponde a una orden médica, devolvé {"summary": ""}.',
    ].join('\n');
  }
  return [
    'Analizá esta receta médica.',
    'Devolvé únicamente un JSON con el campo "summary" en español indicando de forma concisa qué medicamento o medicamentos fueron recetados y su dosis o presentación si es legible.',
    'Reglas estrictas:',
    '- Máximo 140 caracteres, en una sola línea, sin viñetas ni Markdown.',
    '- Ejemplos: "Amoxicilina 500 mg cada 8 hs", "Ibuprofeno 600 mg, Omeprazol 20 mg", "Levotiroxina 50 mcg".',
    '- No incluyas nombre del paciente, DNI, obra social, médico, matrícula, domicilio ni fecha.',
    '- Si la imagen o PDF es ilegible o no corresponde a una receta médica, devolvé {"summary": ""}.',
  ].join('\n');
}

export async function summarizeMedicalAttachmentWithGemini(
  file: File,
  {
    apiKey,
    category,
    model = DEFAULT_GEMINI_MODEL,
    fetchImpl = fetch,
    signal,
    retryDelaysMs = RETRY_DELAYS_MS,
  }: GeminiAttachmentOptions
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Configurá una clave API de Gemini en Preferencias para analizar con IA.');
  }
  if (file.size > MAX_INLINE_BYTES) {
    throw new Error('El archivo supera el límite de 20 MB para envío directo a Gemini.');
  }

  const mimeType = file.type.split(';')[0] || 'application/pdf';
  const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
  signal?.throwIfAborted();

  const url = `${GEMINI_API_BASE}${encodeURIComponent(model)}:generateContent`;
  const body = JSON.stringify({
    contents: [
      {
        parts: [
          { text: buildAttachmentSummaryPrompt(category) },
          { inline_data: { mime_type: mimeType, data } },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: SUMMARY_SCHEMA,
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
      const payload = (await response.json().catch(() => undefined)) as GeminiResponse | undefined;
      const detail = payload?.error?.message?.trim();
      throw new Error(
        detail
          ? `Gemini devolvió ${response.status}: ${detail}`
          : `Gemini devolvió HTTP ${response.status}.`
      );
    }
    await waitWithSignal(retryWaitMs(response, waitMs), signal);
  }

  const payload = (await response!.json()) as GeminiResponse;
  const text =
    payload.candidates?.[0]?.content?.parts
      ?.map(part => part.text ?? '')
      .join('')
      .trim() ?? '';
  if (!text) return '';

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('No pudimos interpretar la respuesta de Gemini.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('No pudimos interpretar la respuesta de Gemini.');
  }
  return cleanAttachmentSummary((parsed as { summary?: unknown }).summary) ?? '';
}
