import { describe, expect, it, vi } from 'vitest';
import type { Study } from '@domain/models';
import { extractBiomarkersWithGemini, proposeLabNormalizationWithGemini } from '@data/gemini-lab';
import { buildLabJsonPrompt } from '@domain/lab-extraction';
import {
  isLaboratoryStudy,
  normalizeLaboratoryBiomarkers,
  parseCliOptions,
  syncLaboratoryBiomarkers,
} from '../src/bot/lab-sync';

function makeStudy(overrides: Partial<Study> & Pick<Study, 'id' | 'title' | 'date'>): Study {
  return {
    types: ['Análisis de laboratorio'],
    doctor: 'Dra. Pérez',
    portal: 'Lab',
    viewer: '',
    reportName: 'informe.pdf',
    hasPdf: true,
    driveFileId: overrides.id,
    driveModifiedTime: '2026-01-01T00:00:00Z',
    revision: '1',
    ...overrides,
  };
}

describe('Gemini lab extraction', () => {
  it('sends PDF inline with x-goog-api-key, retries on 429, deduplicates and marks pendingReview', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      calls.push({ url: String(input), init });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      {
                        indicator: 'Glucemia',
                        value: 94.5,
                        unit: 'mg/dL',
                        reference: '70 - 100',
                        page: 1,
                      },
                      {
                        indicator: 'GLUCEMIA',
                        value: 94.5,
                        unit: 'mg/dL',
                        reference: '70 - 100',
                        page: 1,
                      },
                      { indicator: 'TSH', value: 2.1, unit: 'µUI/mL', page: 2 },
                      {
                        indicator: 'Eritrocitos',
                        value: 5.35,
                        unit: 'mil/mm3',
                        reference:
                          '4.00 - 5.20_MODIFIED_CHECK_VALUE_OR_OMIT_IF_UNSURE_FORMAT_AS_STRINGS_PER_SCHEMA_WAIT_THE_PROMPT_SAYS_REFERENCE_IS_A_STRING_EXACT_OCR',
                        page: 1,
                      },
                    ]),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const file = new File(['%PDF-1.4 fake'], 'lab.pdf', { type: 'application/pdf' });
    const result = await extractBiomarkersWithGemini(file, {
      apiKey: 'test-key',
      fetchImpl,
      retryDelaysMs: [1],
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('gemini-3.5-flash-lite:generateContent');
    expect((calls[0]!.init?.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
    expect(result).toEqual([
      {
        indicator: 'Glucemia',
        value: 94.5,
        unit: 'mg/dL',
        reference: '70 - 100',
        source: { indicator: 'Glucemia', unit: 'mg/dL', page: 1, pendingReview: true },
      },
      {
        indicator: 'TSH',
        value: 2.1,
        unit: 'µUI/mL',
        reference: undefined,
        source: { indicator: 'TSH', unit: 'µUI/mL', page: 2, pendingReview: true },
      },
      {
        indicator: 'Eritrocitos',
        value: 5.35,
        unit: 'mil/mm3',
        reference: '4.00 - 5.20',
        source: { indicator: 'Eritrocitos', unit: 'mil/mm3', page: 1, pendingReview: true },
      },
    ]);
  });

  it('returns an empty array when Gemini finds no numeric results', async () => {
    const fetchImpl: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '[]' }] } }],
          }),
          { status: 200 }
        )
    );
    const file = new File(['%PDF-1.4'], 'empty.pdf', { type: 'application/pdf' });
    await expect(extractBiomarkersWithGemini(file, { apiKey: 'k', fetchImpl })).resolves.toEqual(
      []
    );
  });
});

describe('lab-sync batch orchestration', () => {
  it('identifies laboratory studies and parses CLI options', () => {
    expect(
      isLaboratoryStudy(
        makeStudy({
          id: '1',
          title: 'Control anual',
          date: '2025-01-01',
          types: ['Análisis de laboratorio'],
        })
      )
    ).toBe(true);
    expect(
      isLaboratoryStudy(
        makeStudy({
          id: '2',
          title: '2013-06-28 Análisis de laboratorio',
          date: '2013-06-28',
          types: ['Otro'],
        })
      )
    ).toBe(true);
    expect(
      isLaboratoryStudy(
        makeStudy({
          id: '3',
          title: 'Ecografía abdominal',
          date: '2025-02-01',
          types: ['Ecografía'],
        })
      )
    ).toBe(false);

    expect(parseCliOptions(['--reset', '--limit', '5', '--delay', '0', '--dry-run'])).toMatchObject(
      {
        reset: true,
        reprocess: true,
        all: false,
        dryRun: true,
        limit: 5,
        delayMs: 0,
      }
    );
    expect(parseCliOptions(['--normalize', '--dry-run']).normalize).toBe(true);
    expect(parseCliOptions(['--reprocess', '--study', 'lab-1']).studyId).toBe('lab-1');
    expect(parseCliOptions(['--preview', 'plan.json']).preview).toBe('plan.json');
    expect(parseCliOptions(['--apply', 'plan.json', '--only', '1,3', '--dry-run']).only).toEqual([
      1, 3,
    ]);
  });

  it.each([
    ['--apply', 'plan.json'],
    ['--only', '1'],
    ['--apply', 'plan.json', '--only', '1,1'],
    ['--apply', 'plan.json', '--only', '0'],
    ['--preview'],
    ['--preview', 'plan.json', '--reprocess'],
    ['--reset', '--reprocess'],
    ['--clear-only'],
    ['--clear-only', '--confirm-clear', '--normalize'],
    ['--confirm-clear'],
    ['--study', 'lab-1'],
    ['--reprocess', '--study', 'lab-1', '--all'],
    ['--limit', '1.5'],
    ['--delay', '--dry-run'],
    ['authorize', '--dry-run'],
  ])('rejects invalid options %j', (...args) => {
    expect(() => parseCliOptions(args)).toThrow();
  });

  it('rejects direct reset before accessing studies', async () => {
    const listStudies = vi.fn(async () => []);
    await expect(
      syncLaboratoryBiomarkers(
        {
          listStudies,
          downloadAttachment: async () => new File([], 'lab.pdf'),
          extractBiomarkers: async () => [],
          saveStudy: async study => study,
        },
        { reset: true, clearOnly: false, all: false, dryRun: false, delayMs: 0 }
      )
    ).rejects.toThrow('reprocessLabs');
    expect(listStudies).not.toHaveBeenCalled();
  });

  it('requires confirmation for actual clearing and supports simulation', async () => {
    const study = makeStudy({
      id: 'lab-1',
      title: 'Análisis de laboratorio',
      date: '2024-05-01',
      biomarkers: [{ indicator: 'Glucemia', value: 90, unit: 'mg/dL' }],
    });
    const saveStudy = vi.fn(async (entry: Study, biomarkers: Study['biomarkers']) => ({
      ...entry,
      biomarkers,
    }));
    const deps = {
      listStudies: async () => [study],
      downloadAttachment: async () => new File([], 'lab.pdf'),
      extractBiomarkers: async () => [],
      saveStudy,
      log: () => {},
    };
    const options = { clearOnly: true, all: false, dryRun: false, delayMs: 0 };
    await expect(syncLaboratoryBiomarkers(deps, options)).rejects.toThrow('confirmClear');
    expect((await syncLaboratoryBiomarkers(deps, { ...options, dryRun: true })).cleared).toBe(1);
    expect(saveStudy).not.toHaveBeenCalled();
    expect((await syncLaboratoryBiomarkers(deps, { ...options, confirmClear: true })).cleared).toBe(
      1
    );
    expect(saveStudy).toHaveBeenCalledWith(study, []);
  });

  it('includes known indicators in the prompt and normalizes existing studies in one Gemini call', async () => {
    const prompt = buildLabJsonPrompt(['TSH', 'Albúmina', 'TSH']);
    expect(prompt).toContain('Albúmina, TSH');

    const fetchImpl: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          fromIndicator: 'Alanina Aminotransferasa (ALT)',
                          fromUnit: 'U/l',
                          toIndicator: 'ALT (TGP)',
                          toUnit: 'U/L',
                        },
                        {
                          fromIndicator: 'ALBUMINA',
                          fromUnit: '%',
                          toIndicator: 'Albúmina',
                          toUnit: 'g/dL',
                        },
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
    );

    const mappings = await proposeLabNormalizationWithGemini(
      [
        { indicator: 'Alanina Aminotransferasa (ALT)', unit: 'U/l' },
        { indicator: 'ALBUMINA', unit: '%' },
      ],
      { apiKey: 'k', fetchImpl }
    );
    // Rejects the unsafe % -> g/dL mapping while keeping the valid ALT rename
    expect(mappings).toEqual([
      {
        fromIndicator: 'Alanina Aminotransferasa (ALT)',
        fromUnit: 'U/l',
        toIndicator: 'ALT (TGP)',
        toUnit: 'U/L',
      },
    ]);

    const saved: Array<{ id: string; biomarkers: Study['biomarkers'] }> = [];
    const summary = await normalizeLaboratoryBiomarkers(
      {
        listStudies: async () => [
          makeStudy({
            id: 's1',
            title: 'Lab 2018',
            date: '2018-01-11',
            biomarkers: [
              {
                indicator: 'Alanina Aminotransferasa (ALT)',
                value: 14,
                unit: 'U/l',
                reference: '10 a 49._page 3',
              },
              { indicator: 'ALBUMINA', value: 4.46, unit: 'gr/dL.', reference: '3.5 a 5.2_page 1' },
            ],
          }),
        ],
        proposeNormalization: async () => mappings,
        saveStudy: async (study, biomarkers) => {
          saved.push({ id: study.id, biomarkers });
          return { ...study, biomarkers };
        },
        log: () => {},
      },
      { dryRun: false }
    );

    expect(summary).toEqual({ mappings: 1, updated: 1, failed: 0 });
    expect(saved[0]?.biomarkers).toEqual([
      {
        indicator: 'ALT (TGP)',
        value: 14,
        unit: 'U/L',
        reference: '10 a 49',
        source: { indicator: 'Alanina Aminotransferasa (ALT)', unit: 'U/l' },
      },
      {
        indicator: 'Albumina',
        value: 4.46,
        unit: 'g/dL',
        reference: '3.5 a 5.2',
        source: { indicator: 'ALBUMINA', unit: 'gr/dL.' },
      },
    ]);
  });

  it('persists cleanup for studies flagged with dirty raw references during normalization', async () => {
    const saved: Array<{ id: string; biomarkers: Study['biomarkers'] }> = [];
    const summary = await normalizeLaboratoryBiomarkers(
      {
        listStudies: async () => [
          makeStudy({
            id: 's-dirty',
            title: 'Lab 2021',
            date: '2021-12-06',
            biomarkers: [
              { indicator: 'Eritrocitos', value: 3.99, unit: 'mil/mm3', reference: '4 - 5.2' },
            ],
          }),
        ],
        proposeNormalization: async () => [],
        saveStudy: async (study, biomarkers) => {
          saved.push({ id: study.id, biomarkers });
          return { ...study, biomarkers };
        },
        log: () => {},
      },
      { dryRun: false, dirtyStudyIds: new Set(['s-dirty']) }
    );

    expect(summary).toEqual({ mappings: 0, updated: 1, failed: 0 });
    expect(saved).toEqual([
      {
        id: 's-dirty',
        biomarkers: [
          {
            indicator: 'Eritrocitos',
            value: 3.99,
            unit: '10^6/µL',
            reference: '4 - 5.2',
            source: { indicator: 'Eritrocitos', unit: 'mil/mm3' },
          },
        ],
      },
    ]);
  });
});
