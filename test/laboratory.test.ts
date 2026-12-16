import {render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {driveAuth, driveStudyRepo} from '@data';
import {mountPage, reloadLibrary, $} from './page';

afterEach(async () => {
    const app = document.getElementById('app');
    if (app) await act(() => render(null, app));
    await driveAuth.signOut();
});

describe('laboratory and biomarkers flow', () => {
    it('saves biomarkers from EditorDialog, displays them in StudyDetailDialog, and charts trends in LaboratoryView', async () => {
        await mountPage();
        const token = await driveAuth.getAccessToken();
        await driveStudyRepo.save({
            title: 'Control glucemia marzo',
            date: '2026-03-10',
            types: ['Análisis'],
            doctor: 'Dra. Gómez',
            specialty: 'Endocrinología',
            portal: 'Lab',
            viewer: '',
            reportName: '',
            operationId: '',
            biomarkers: [{indicator: 'Glucemia', value: 94, unit: 'mg/dL', reference: '70-100'}],
        }, token);
        await reloadLibrary();

        await act(async () => {
            $<HTMLButtonElement>('.mobile-add-study').click();
        });
        const editor = document.querySelector<HTMLFormElement>('#editor-form')!;
        const titleInput = editor.elements.namedItem('title') as HTMLInputElement;
        const dateInput = editor.elements.namedItem('date') as HTMLInputElement;
        await act(async () => {
            titleInput.value = 'Control glucemia abril';
            titleInput.dispatchEvent(new Event('input', {bubbles: true}));
            dateInput.value = '2026-04-12';
            dateInput.dispatchEvent(new Event('input', {bubbles: true}));
        });
        await act(async () => {
            editor.querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
        });
        await act(async () => {
            editor.querySelector<HTMLLIElement>('[role="option"]')!.click();
        });

        const detailsList = [...editor.querySelectorAll<HTMLDetailsElement>('details.editor-advanced')];
        const bioDetails = detailsList.find(el => el.textContent?.includes('Resultados de laboratorio'))!;
        bioDetails.open = true;
        const addIndicatorBtn = [...bioDetails.querySelectorAll('button')].find(btn => btn.textContent?.includes('+ Indicador'))!;
        await act(async () => {
            addIndicatorBtn.click();
        });

        const indicatorInput = editor.querySelector<HTMLInputElement>('input[aria-label="Indicador del biomarcador"]')!;
        const valueInput = editor.querySelector<HTMLInputElement>('input[aria-label="Valor del biomarcador"]')!;
        const unitInput = editor.querySelector<HTMLInputElement>('input[aria-label="Unidad del biomarcador"]')!;
        const refInput = editor.querySelector<HTMLInputElement>('input[aria-label="Referencia del biomarcador"]')!;
        await act(async () => {
            indicatorInput.value = 'Glucemia';
            indicatorInput.dispatchEvent(new Event('input', {bubbles: true}));
            valueInput.value = '102';
            valueInput.dispatchEvent(new Event('input', {bubbles: true}));
            unitInput.value = 'mg/dL';
            unitInput.dispatchEvent(new Event('input', {bubbles: true}));
            refInput.value = '70-100';
            refInput.dispatchEvent(new Event('input', {bubbles: true}));
        });

        await act(async () => {
            editor.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });

        await vi.waitFor(() => {
            expect(document.body.textContent).toContain('Control glucemia abril');
        });

        await act(async () => {
            $('#nav-laboratorio').click();
        });

        const lab = $('.laboratory');
        expect(lab.textContent).toContain('Glucemia');
        expect(lab.textContent).toContain('2 mediciones');
        const sparkline = lab.querySelector('svg[role="img"]');
        expect(sparkline).not.toBeNull();
        expect(sparkline?.querySelector('title')?.textContent).toContain('Glucemia');

        const searchInput = lab.querySelector<HTMLInputElement>('input[type="search"]')!;
        await act(async () => {
            searchInput.value = 'Colesterol';
            searchInput.dispatchEvent(new Event('input', {bubbles: true}));
        });
        expect(lab.textContent).toContain('No hay indicadores que coincidan');

        const clearBtn = [...lab.querySelectorAll('button')].find(btn => btn.textContent === 'Limpiar búsqueda')!;
        await act(async () => {
            clearBtn.click();
        });

        const studyTrigger = [...lab.querySelectorAll<HTMLButtonElement>('.laboratory-points button')].find(btn => btn.textContent?.includes('Control glucemia abril'))!;
        await act(async () => {
            studyTrigger.click();
        });
        const detail = document.querySelector('dialog[open]');
        expect(detail?.textContent).toContain('Resultados de laboratorio');
        expect(detail?.textContent).toContain('102');
    });

    it('imports biomarkers from Gemini JSON in EditorDialog and saves them', async () => {
        await mountPage();
        await act(async () => {
            $<HTMLButtonElement>('.mobile-add-study').click();
        });
        const editor = document.querySelector<HTMLFormElement>('#editor-form')!;
        const titleInput = editor.elements.namedItem('title') as HTMLInputElement;
        const dateInput = editor.elements.namedItem('date') as HTMLInputElement;
        await act(async () => {
            titleInput.value = 'Laboratorio completo';
            titleInput.dispatchEvent(new Event('input', {bubbles: true}));
            dateInput.value = '2026-05-10';
            dateInput.dispatchEvent(new Event('input', {bubbles: true}));
        });
        await act(async () => {
            editor.querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
        });
        await act(async () => {
            editor.querySelector<HTMLLIElement>('[role="option"]')!.click();
        });

        const detailsList = [...editor.querySelectorAll<HTMLDetailsElement>('details.editor-advanced')];
        const bioDetails = detailsList.find(el => el.textContent?.includes('Resultados de laboratorio'))!;
        bioDetails.open = true;
        const importBtn = [...bioDetails.querySelectorAll('button')].find(btn => btn.textContent?.includes('Importar JSON'))!;
        await act(async () => {
            importBtn.click();
        });

        const textarea = bioDetails.querySelector<HTMLTextAreaElement>('textarea')!;
        await act(async () => {
            textarea.value = '```json\n[{"indicator":"TSH","value":2.1,"unit":"µUI/mL","reference":"0.4 - 4.0"}]\n```';
            textarea.dispatchEvent(new Event('input', {bubbles: true}));
        });
        const parseBtn = [...bioDetails.querySelectorAll('button')].find(btn => btn.textContent === 'Leer JSON')!;
        await act(async () => {
            parseBtn.click();
        });

        const addSelectedBtn = [...bioDetails.querySelectorAll('button')].find(btn => btn.textContent?.includes('Agregar resultados seleccionados'))!;
        expect(addSelectedBtn.textContent).toContain('(1)');
        await act(async () => {
            addSelectedBtn.click();
        });

        const indicatorInput = bioDetails.querySelector<HTMLInputElement>('input[aria-label="Indicador del biomarcador"]')!;
        expect(indicatorInput.value).toBe('TSH');

        await act(async () => {
            editor.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });
        await vi.waitFor(() => {
            expect(document.body.textContent).toContain('Laboratorio completo');
        });

        await act(async () => {
            $('#nav-laboratorio').click();
        });
        expect($('.laboratory').textContent).toContain('TSH');
        expect($('.laboratory').textContent).toContain('2,1 µUI/mL');
    });
});
