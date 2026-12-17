import { describe, expect, it, vi } from 'vitest';
import {
  buildAttachmentSummaryPrompt,
  summarizeMedicalAttachmentWithGemini,
} from '@data/gemini-attachments';

describe('gemini attachments', () => {
  it('sends inline file data with structured JSON schema and cleans order summaries', async () => {
    const file = new File(['%PDF-1.7\norden'], 'orden.pdf', { type: 'application/pdf' });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ summary: '  - "Hemograma completo\ny TSH"  ' }) }],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const summary = await summarizeMedicalAttachmentWithGemini(file, {
      apiKey: '  AIzaTestKey  ',
      category: 'order',
      fetchImpl,
      retryDelaysMs: [],
    });

    expect(summary).toBe('Hemograma completo y TSH');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toContain('generateContent');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaTestKey');
    const body = JSON.parse(String(init?.body));
    expect(body.contents[0].parts[0].text).toBe(buildAttachmentSummaryPrompt('order'));
    expect(body.contents[0].parts[1].inline_data.mime_type).toBe('application/pdf');
    expect(body.generationConfig.responseSchema.required).toEqual(['summary']);
  });

  it('builds prescription prompt, retries on 429, and handles empty or malformed responses', async () => {
    const image = new File([new Uint8Array([137, 80, 78, 71])], 'receta.png', {
      type: 'image/png',
    });
    const fetchRetry = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"summary":"Ibuprofeno 600 mg"}' }] } }],
          }),
          { status: 200 }
        )
      );

    const result = await summarizeMedicalAttachmentWithGemini(image, {
      apiKey: 'AIzaTestKey',
      category: 'prescription',
      fetchImpl: fetchRetry,
      retryDelaysMs: [0],
    });
    expect(result).toBe('Ibuprofeno 600 mg');
    expect(fetchRetry).toHaveBeenCalledTimes(2);
    expect(buildAttachmentSummaryPrompt('prescription')).toContain('receta médica');

    const fetchEmpty = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '' }] } }] }), {
        status: 200,
      })
    );
    await expect(
      summarizeMedicalAttachmentWithGemini(image, {
        apiKey: 'AIzaTestKey',
        category: 'prescription',
        fetchImpl: fetchEmpty,
        retryDelaysMs: [],
      })
    ).resolves.toBe('');

    const fetchBadJson = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'no-json' }] } }] }),
        {
          status: 200,
        }
      )
    );
    await expect(
      summarizeMedicalAttachmentWithGemini(image, {
        apiKey: 'AIzaTestKey',
        category: 'prescription',
        fetchImpl: fetchBadJson,
        retryDelaysMs: [],
      })
    ).rejects.toThrow('No pudimos interpretar la respuesta de Gemini.');
  });

  it('validates apiKey, size limit, HTTP errors, and abort signals', async () => {
    const file = new File(['%PDF-1.7\nA'], 'receta.pdf', { type: 'application/pdf' });
    await expect(
      summarizeMedicalAttachmentWithGemini(file, {
        apiKey: '   ',
        category: 'prescription',
      })
    ).rejects.toThrow('Configurá una clave API de Gemini en Preferencias');

    const hugeFile = {
      size: 21 * 1024 * 1024,
      type: 'application/pdf',
      arrayBuffer: vi.fn(),
    } as unknown as File;
    await expect(
      summarizeMedicalAttachmentWithGemini(hugeFile, {
        apiKey: 'AIzaTestKey',
        category: 'order',
      })
    ).rejects.toThrow('20 MB');

    const fetchError = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Clave inválida' } }), { status: 400 })
      );
    await expect(
      summarizeMedicalAttachmentWithGemini(file, {
        apiKey: 'AIzaTestKey',
        category: 'order',
        fetchImpl: fetchError,
        retryDelaysMs: [],
      })
    ).rejects.toThrow('Gemini devolvió 400: Clave inválida');

    const controller = new AbortController();
    controller.abort(new DOMException('Cancelado', 'AbortError'));
    await expect(
      summarizeMedicalAttachmentWithGemini(file, {
        apiKey: 'AIzaTestKey',
        category: 'order',
        signal: controller.signal,
      })
    ).rejects.toThrow();
  });
});
