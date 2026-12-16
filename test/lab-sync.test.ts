import {describe, expect, it, vi} from 'vitest';
import type {Study} from '@domain/models';
import {extractBiomarkersWithGemini} from '@data/gemini-lab';
import {isLaboratoryStudy, parseCliOptions, syncLaboratoryBiomarkers} from '../src/bot/lab-sync';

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
        const calls: Array<{url: string; init?: RequestInit}> = [];
        const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
            calls.push({url: String(input), init});
            if (calls.length === 1) {
                return new Response(JSON.stringify({error: {message: 'rate limit'}}), {status: 429});
            }
            return new Response(JSON.stringify({
                candidates: [{
                    content: {
                        parts: [{
                            text: JSON.stringify([
                                {indicator: 'Glucemia', value: 94.5, unit: 'mg/dL', reference: '70 - 100', page: 1},
                                {indicator: 'GLUCEMIA', value: 94.5, unit: 'mg/dL', reference: '70 - 100', page: 1},
                                {indicator: 'TSH', value: 2.1, unit: 'µUI/mL', page: 2},
                            ]),
                        }],
                    },
                }],
            }), {status: 200, headers: {'Content-Type': 'application/json'}});
        });

        const file = new File(['%PDF-1.4 fake'], 'lab.pdf', {type: 'application/pdf'});
        const result = await extractBiomarkersWithGemini(file, {
            apiKey: 'test-key',
            fetchImpl,
            retryDelaysMs: [1],
        });

        expect(calls).toHaveLength(2);
        expect(calls[0]!.url).toContain('gemini-2.5-flash:generateContent');
        expect((calls[0]!.init?.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key');
        expect(result).toEqual([
            {
                indicator: 'Glucemia',
                value: 94.5,
                unit: 'mg/dL',
                reference: '70 - 100',
                source: {indicator: 'Glucemia', unit: 'mg/dL', page: 1, pendingReview: true},
            },
            {
                indicator: 'TSH',
                value: 2.1,
                unit: 'µUI/mL',
                reference: undefined,
                source: {indicator: 'TSH', unit: 'µUI/mL', page: 2, pendingReview: true},
            },
        ]);
    });

    it('returns an empty array when Gemini finds no numeric results', async () => {
        const fetchImpl: typeof fetch = vi.fn(async () => new Response(JSON.stringify({
            candidates: [{content: {parts: [{text: '[]'}]}}],
        }), {status: 200}));
        const file = new File(['%PDF-1.4'], 'empty.pdf', {type: 'application/pdf'});
        await expect(extractBiomarkersWithGemini(file, {apiKey: 'k', fetchImpl})).resolves.toEqual([]);
    });
});

describe('lab-sync batch orchestration', () => {
    it('identifies laboratory studies and parses CLI options', () => {
        expect(isLaboratoryStudy(makeStudy({id: '1', title: 'Control anual', date: '2025-01-01', types: ['Análisis de laboratorio']}))).toBe(true);
        expect(isLaboratoryStudy(makeStudy({id: '2', title: '2013-06-28 Análisis de laboratorio', date: '2013-06-28', types: ['Otro']}))).toBe(true);
        expect(isLaboratoryStudy(makeStudy({id: '3', title: 'Ecografía abdominal', date: '2025-02-01', types: ['Ecografía']}))).toBe(false);

        expect(parseCliOptions(['--reset', '--limit', '5', '--delay', '0', '--dry-run'])).toEqual({
            authorize: false,
            reset: true,
            clearOnly: false,
            all: false,
            dryRun: true,
            limit: 5,
            delayMs: 0,
            help: false,
        });
    });

    it('clears all existing biomarkers first on --reset and then extracts fresh ones with updated revisions', async () => {
        const labWithOld = makeStudy({
            id: 'lab-1',
            title: '2024-05-01 Análisis de laboratorio',
            date: '2024-05-01',
            revision: '3',
            biomarkers: [{indicator: 'Viejo', value: 1, unit: 'mg/dL'}],
        });
        const labFresh = makeStudy({
            id: 'lab-2',
            title: '2025-01-10 Análisis de laboratorio',
            date: '2025-01-10',
            revision: '1',
        });
        const ecoWithOld = makeStudy({
            id: 'eco-1',
            title: 'Ecografía abdominal',
            date: '2024-06-01',
            types: ['Ecografía'],
            revision: '2',
            biomarkers: [{indicator: 'Basura', value: 2, unit: 'cm'}],
        });

        const saves: Array<{id: string; revision: string; count: number}> = [];
        const extracted: string[] = [];
        const summary = await syncLaboratoryBiomarkers({
            listStudies: async () => [labWithOld, labFresh, ecoWithOld],
            downloadAttachment: async study => new File(['%PDF-1.4'], `${study.id}.pdf`, {type: 'application/pdf'}),
            extractBiomarkers: async file => {
                extracted.push(file.name);
                return [{indicator: 'Glucemia', value: 92, unit: 'mg/dL'}];
            },
            saveStudy: async (study, biomarkers) => {
                saves.push({id: study.id, revision: study.revision, count: biomarkers.length});
                return {...study, revision: String(Number(study.revision) + 1), biomarkers};
            },
            sleep: async () => {},
            log: () => {},
        }, {reset: true, clearOnly: false, all: false, dryRun: false, delayMs: 0});

        expect(summary).toEqual({cleared: 2, clearFailed: 0, processed: 2, saved: 2, empty: 0, failed: 0});
        // Phase 1 clears both studies that had biomarkers (newest first: eco-1, then lab-1)
        expect(saves.slice(0, 2)).toEqual([
            {id: 'eco-1', revision: '2', count: 0},
            {id: 'lab-1', revision: '3', count: 0},
        ]);
        // Phase 2 only extracts the 2 lab studies (skipping eco-1), using lab-1's updated revision "4"!
        expect(extracted).toEqual(['lab-2.pdf', 'lab-1.pdf']);
        expect(saves.slice(2)).toEqual([
            {id: 'lab-2', revision: '1', count: 1},
            {id: 'lab-1', revision: '4', count: 1},
        ]);
    });

    it('supports --clear-only and --dry-run without unintended writes', async () => {
        const labWithOld = makeStudy({
            id: 'lab-1',
            title: 'Análisis de laboratorio',
            date: '2024-05-01',
            biomarkers: [{indicator: 'Glucemia', value: 90, unit: 'mg/dL'}],
        });
        const saveStudy = vi.fn(async (study: Study, biomarkers: Study['biomarkers']) => ({...study, biomarkers}));
        const extractBiomarkers = vi.fn(async () => []);

        const drySummary = await syncLaboratoryBiomarkers({
            listStudies: async () => [labWithOld],
            downloadAttachment: async () => new File(['%PDF-1.4'], 'a.pdf', {type: 'application/pdf'}),
            extractBiomarkers,
            saveStudy,
            log: () => {},
        }, {reset: true, clearOnly: false, all: false, dryRun: true, delayMs: 0});

        expect(drySummary.cleared).toBe(1);
        expect(saveStudy).not.toHaveBeenCalled();
        expect(extractBiomarkers).not.toHaveBeenCalled();

        const clearOnly = await syncLaboratoryBiomarkers({
            listStudies: async () => [labWithOld],
            downloadAttachment: async () => new File(['%PDF-1.4'], 'a.pdf', {type: 'application/pdf'}),
            extractBiomarkers,
            saveStudy,
            log: () => {},
        }, {reset: false, clearOnly: true, all: false, dryRun: false, delayMs: 0});

        expect(clearOnly).toEqual({cleared: 1, clearFailed: 0, processed: 0, saved: 0, empty: 0, failed: 0});
        expect(saveStudy).toHaveBeenCalledTimes(1);
        expect(extractBiomarkers).not.toHaveBeenCalled();
    });
});
