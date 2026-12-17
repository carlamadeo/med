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
    const evolution = [...lab.querySelectorAll<HTMLButtonElement>('button')].find(btn =>
      btn.classList.contains('lab-row-open')
    )!;
    await act(async () => evolution.click());
    const detail = document.querySelector<HTMLDialogElement>('dialog.lab-detail[open]')!;
    expect(detail.querySelector('svg[role="group"]')).not.toBeNull();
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
      'Ver resultados de laboratorio'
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
    expect(row.textContent).toContain('90');
  });

  it('muestra resultados extraídos sin una bandeja de revisión', async () => {
    await mountPage();
    const token = await driveAuth.getAccessToken();
    await driveStudyRepo.save(
      {
        title: 'Informe sintético',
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
            reference: '70-100 mg/dL',
            source: { indicator: 'Glucemia', unit: 'mg/dL', pendingReview: true },
          },
        ],
      },
      token
    );
    await reloadLibrary();
    await act(async () => $('#nav-laboratorio').click());
    const lab = $('.laboratory');
    expect(lab.textContent).toContain('Cotejalos con el informe original');
    expect(lab.textContent).not.toContain('Revisión (');
    const row = lab.querySelector('.lab-table-row')!;
    expect(row.textContent).toContain('100');
    expect(row.textContent).toContain('70-100 mg/dL');
    expect(row.textContent).not.toContain('Provisional');
    expect(row.textContent).not.toContain('mg/dL mg/dL');
  });

  it('filtra categorías y favoritos con recuentos', async () => {
    await mountPage();
    const token = await driveAuth.getAccessToken();
    await driveStudyRepo.save(
      {
        title: 'Panel sintético',
        date: '2026-04-12',
        types: ['Análisis'],
        doctor: 'Dra. Gómez',
        specialty: 'Clínica',
        portal: 'Lab',
        viewer: '',
        reportName: '',
        operationId: '',
        biomarkers: [
          { indicator: 'Glucemia', value: 90, unit: 'mg/dL', reference: '70-100' },
          { indicator: 'TSH', value: 2, unit: 'µUI/mL' },
        ],
      },
      token
    );
    await reloadLibrary();
    await act(async () => $('#nav-laboratorio').click());
    const lab = $('.laboratory');
    const button = (label: string) =>
      [...lab.querySelectorAll<HTMLButtonElement>('button')].find(b =>
        b.textContent?.includes(label)
      )!;
    const group = lab.querySelector<HTMLDetailsElement>('.lab-category')!;
    await act(async () => group.querySelector<HTMLElement>('summary')!.click());
    expect(group.open).toBe(false);
    const search = lab.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      search.value = 'Glucemia';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(lab.querySelector<HTMLDetailsElement>('.lab-category')?.open).toBe(true);
    await act(async () => {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(lab.textContent).toContain('1 indicador');
    await act(async () => button('Tiroides · 1').click());
    expect(lab.querySelectorAll('.lab-table-row')).toHaveLength(1);
    expect(lab.querySelector('.lab-table-row')?.textContent).toContain('Sin referencia');
    await act(async () => lab.querySelector<HTMLButtonElement>('.lab-favorite')!.click());
    await act(async () => button('Favoritos').click());
    expect(lab.querySelectorAll('.lab-table-row')).toHaveLength(1);
    await act(async () => button('Todas las categorías').click());
    await act(async () => button('Todos').click());
    expect(lab.querySelectorAll('.lab-table-row')).toHaveLength(2);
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
