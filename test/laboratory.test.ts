import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { driveAuth, driveStudyRepo } from '@data';
import { mountPage, reloadLibrary, $ } from './page';

afterEach(async () => {
  const app = document.getElementById('app');
  if (app) await act(() => render(null, app));
  await driveAuth.signOut();
});

describe('laboratory and biomarkers flow', () => {
  it('saves biomarkers from EditorDialog, displays them in StudyDetailDialog, and charts trends in LaboratoryView', async () => {
    await mountPage();
    const token = await driveAuth.getAccessToken();
    await driveStudyRepo.save(
      {
        title: 'Control glucemia marzo',
        date: '2026-03-10',
        types: ['Análisis'],
        doctor: 'Dra. Gómez',
        specialty: 'Endocrinología',
        portal: 'Lab',
        viewer: '',
        reportName: '',
        operationId: '',
        biomarkers: [{ indicator: 'Glucemia', value: 94, unit: 'mg/dL', reference: '70-100' }],
      },
      token
    );
    await reloadLibrary();

    await act(async () => {
      $<HTMLButtonElement>('.mobile-add-study').click();
    });
    const editor = document.querySelector<HTMLFormElement>('#editor-form')!;
    const titleInput = editor.elements.namedItem('title') as HTMLInputElement;
    const dateInput = editor.elements.namedItem('date') as HTMLInputElement;
    await act(async () => {
      titleInput.value = 'Control glucemia abril';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.value = '2026-04-12';
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      editor.querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
    });
    await act(async () => {
      editor.querySelector<HTMLLIElement>('[role="option"]')!.click();
    });

    const detailsList = [...editor.querySelectorAll<HTMLDetailsElement>('details.editor-advanced')];
    const bioDetails = detailsList.find(el =>
      el.textContent?.includes('Resultados de laboratorio')
    )!;
    bioDetails.open = true;
    const addIndicatorBtn = [...bioDetails.querySelectorAll('button')].find(btn =>
      btn.textContent?.includes('+ Indicador')
    )!;
    await act(async () => {
      addIndicatorBtn.click();
    });

    const indicatorInput = editor.querySelector<HTMLInputElement>(
      'input[aria-label="Indicador del biomarcador"]'
    )!;
    const valueInput = editor.querySelector<HTMLInputElement>(
      'input[aria-label="Valor del biomarcador"]'
    )!;
    const unitInput = editor.querySelector<HTMLInputElement>(
      'input[aria-label="Unidad del biomarcador"]'
    )!;
    const refInput = editor.querySelector<HTMLInputElement>(
      'input[aria-label="Referencia del biomarcador"]'
    )!;
    await act(async () => {
      indicatorInput.value = 'Glucemia';
      indicatorInput.dispatchEvent(new Event('input', { bubbles: true }));
      valueInput.value = '102';
      valueInput.dispatchEvent(new Event('input', { bubbles: true }));
      unitInput.value = 'mg/dL';
      unitInput.dispatchEvent(new Event('input', { bubbles: true }));
      refInput.value = '70-100';
      refInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      editor.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('Control glucemia abril');
    });

    await act(async () => {
      $('#nav-laboratorio').click();
    });

    const lab = $('.laboratory');
    expect(lab.textContent).toContain('Glucemia');
    const evolution = [...lab.querySelectorAll<HTMLButtonElement>('button')].find(
      btn => btn.textContent === 'Evolución'
    )!;
    await act(async () => evolution.click());
    const detail = document.querySelector<HTMLDialogElement>('dialog.lab-detail[open]')!;
    expect(detail.querySelector('svg[role="img"]')).not.toBeNull();
    expect(detail.textContent).toContain('Original 102 mg/dL');
    expect(detail.textContent).toContain('Original 94 mg/dL');
    const unit = [...detail.querySelectorAll<HTMLSelectElement>('select')][1]!;
    unit.value = 'mmol/L';
    await act(async () => {
      unit.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(detail.textContent).toContain('mmol/L');
    expect(detail.textContent).toContain('Referencia original: 70-100 mg/dL');
    const report = [...detail.querySelectorAll<HTMLButtonElement>('button')].find(
      btn => btn.textContent === 'Informe'
    )!;
    await act(async () => report.click());
    expect(document.querySelector('dialog[open]')?.textContent).toContain(
      'Resultados de laboratorio'
    );
    const close =
      document.querySelector<HTMLButtonElement>('dialog[open] button[aria-label="Cerrar"]') ??
      [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
        btn => btn.textContent === 'Cerrar'
      );
    if (close) await act(async () => close.click());
    const searchInput = lab.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      searchInput.value = 'Colesterol';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(lab.textContent).toContain('No hay indicadores que coincidan');
  });

  it('no hereda el estado de una referencia anterior cuando falta en el último resultado', async () => {
    await mountPage();
    const token = await driveAuth.getAccessToken();
    for (const [date, reference] of [
      ['2025-01-01', '70-100'],
      ['2026-01-01', undefined],
    ] as const) {
      await driveStudyRepo.save(
        {
          title: 'Control sintético',
          date,
          types: ['Análisis'],
          doctor: 'Dra. Gómez',
          specialty: 'Clínica',
          portal: 'Lab',
          viewer: '',
          reportName: '',
          operationId: '',
          biomarkers: [{ indicator: 'Glucemia', value: 90, unit: 'mg/dL', reference }],
        },
        token
      );
    }
    await reloadLibrary();
    await act(async () => $('#nav-laboratorio').click());
    const row = $('.lab-table-row');
    expect(row.textContent).toContain('Sin referencia');
    expect(row.textContent).not.toContain('En rango');
    expect(row.querySelector('svg[aria-label="Tendencia temporal"]')).not.toBeNull();
  });

  it('permite revisar un resultado provisional sin página desde la bandeja', async () => {
    await mountPage();
    const token = await driveAuth.getAccessToken();
    await driveStudyRepo.save(
      {
        title: 'Informe sintético pendiente',
        date: '2026-04-12',
        types: ['Análisis'],
        doctor: 'Dra. Gómez',
        specialty: 'Clínica',
        portal: 'Lab',
        viewer: '',
        reportName: '',
        operationId: '',
        biomarkers: [
          {
            indicator: 'Glucemia',
            value: 100,
            unit: 'mg/dL',
            reference: '70-100',
            source: { indicator: 'Glucemia', unit: 'mg/dL', pendingReview: true },
          },
        ],
      },
      token
    );
    await reloadLibrary();
    await act(async () => $('#nav-laboratorio').click());
    const review = [...$('.laboratory').querySelectorAll<HTMLButtonElement>('button')].find(
      button => button.textContent?.startsWith('Revisión')
    )!;
    await act(async () => review.click());
    const correct = [...$('.laboratory').querySelectorAll<HTMLButtonElement>('button')].find(
      button => button.textContent === 'Corregir estudio'
    )!;
    await act(async () => correct.click());
    const editor = document.querySelector<HTMLFormElement>('#editor-form')!;
    const checkbox = editor.querySelector<HTMLInputElement>('.biomarker-review input')!;
    expect(checkbox.checked).toBe(false);
    await act(async () => checkbox.click());
    expect(checkbox.checked).toBe(true);
    await act(async () => {
      editor.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(document.querySelector('dialog[open] #editor-form')).toBeNull());
    await reloadLibrary();
    expect($('.laboratory').textContent).toContain('Revisión (0)');
    const reviewTab = [...$('.laboratory').querySelectorAll<HTMLButtonElement>('button')].find(
      button => button.textContent?.startsWith('Revisión')
    )!;
    await act(async () => reviewTab.click());
    expect($('.laboratory').textContent).toContain('No hay resultados para revisar');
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
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.value = '2026-05-10';
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      editor.querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
    });
    await act(async () => {
      editor.querySelector<HTMLLIElement>('[role="option"]')!.click();
    });

    const detailsList = [...editor.querySelectorAll<HTMLDetailsElement>('details.editor-advanced')];
    const bioDetails = detailsList.find(el =>
      el.textContent?.includes('Resultados de laboratorio')
    )!;
    bioDetails.open = true;
    const importBtn = [...bioDetails.querySelectorAll('button')].find(btn =>
      btn.textContent?.includes('Importar JSON')
    )!;
    await act(async () => {
      importBtn.click();
    });

    const textarea = bioDetails.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      textarea.value =
        '```json\n[{"indicator":"TSH","value":2.1,"unit":"µUI/mL","reference":"0.4 - 4.0"}]\n```';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const parseBtn = [...bioDetails.querySelectorAll('button')].find(
      btn => btn.textContent === 'Leer JSON'
    )!;
    await act(async () => {
      parseBtn.click();
    });

    const addSelectedBtn = [...bioDetails.querySelectorAll('button')].find(btn =>
      btn.textContent?.includes('Agregar resultados seleccionados')
    )!;
    expect(addSelectedBtn.textContent).toContain('(1)');
    await act(async () => {
      addSelectedBtn.click();
    });

    const indicatorInput = bioDetails.querySelector<HTMLInputElement>(
      'input[aria-label="Indicador del biomarcador"]'
    )!;
    expect(indicatorInput.value).toBe('TSH');

    await act(async () => {
      editor.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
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
