import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { driveAuth, driveStudyRepo } from '@data';
import type { BiomarkerPoint } from '@domain/health-tracking';
import type { LabReferenceAssessmentState } from '@domain/lab-normalization';
import { describeLabEvolution } from '@presentation/utils/labStatus';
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
    expect(row.querySelector('.lab-cell-value')?.textContent).not.toContain('En rango');
    expect(row.querySelector('.lab-status')).toBeNull();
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

  it('muestra badges de estado, minibarras de rango y filtro Fuera de rango incluyendo sin revisar', async () => {
    await mountPage();
    const token = await driveAuth.getAccessToken();
    await driveStudyRepo.save(
      {
        title: 'Control completo',
        date: '2026-05-15',
        types: ['Análisis'],
        doctor: 'Dra. Gómez',
        specialty: 'Clínica',
        portal: 'Lab',
        viewer: '',
        reportName: '',
        operationId: '',
        biomarkers: [
          {
            indicator: 'CHCM',
            value: 30,
            unit: 'g/dL',
            reference: '32 - 36',
            source: { indicator: 'CHCM', unit: 'g/dL', pendingReview: true },
          },
          {
            indicator: 'Eritrocitos',
            value: 5.5,
            unit: 'mil/mm3',
            reference: '4 - 5.2',
          },
          {
            indicator: 'Sodio',
            value: 135.4,
            unit: 'mEq/L',
            reference: '135 - 145',
          },
          {
            indicator: 'Glucemia',
            value: 85,
            unit: 'mg/dL',
            reference: '70 - 100',
          },
          {
            indicator: 'Colesterol Total',
            value: 170,
            unit: 'mg/dL',
            reference: '< 200',
          },
        ],
      },
      token
    );
    await reloadLibrary();
    await act(async () => $('#nav-laboratorio').click());

    const lab = $('.laboratory');
    const rowByIndicator = (name: string) =>
      [...lab.querySelectorAll('.lab-table-row')].find(r => r.textContent?.includes(name))!;

    expect(rowByIndicator('CHCM').querySelector('.lab-status')?.textContent).toBe('↓ Bajo');
    expect(rowByIndicator('CHCM').querySelector('.lab-status')?.getAttribute('data-tone')).toBe(
      'danger'
    );
    expect(rowByIndicator('CHCM').querySelector('.lab-range-bar')).not.toBeNull();
    expect(rowByIndicator('CHCM').textContent).not.toContain('Provisional');

    expect(rowByIndicator('Eritrocitos').querySelector('.lab-status')?.textContent).toBe('↑ Alto');
    expect(rowByIndicator('Sodio').querySelector('.lab-status')?.textContent).toBe('Al límite');
    expect(rowByIndicator('Sodio').querySelector('.lab-status')?.getAttribute('data-tone')).toBe(
      'warning'
    );
    expect(rowByIndicator('Glucemia').querySelector('.lab-status')?.textContent).toBe('En rango');
    expect(rowByIndicator('Glucemia').querySelector('.lab-status')?.getAttribute('data-tone')).toBe(
      'success'
    );
    expect(rowByIndicator('Colesterol Total').querySelector('.lab-status')?.textContent).toBe(
      'En rango'
    );
    expect(rowByIndicator('Colesterol Total').querySelector('.lab-range-bar')).toBeNull();

    const outOfRangeBtn = [...lab.querySelectorAll<HTMLButtonElement>('.lab-tabs button')].find(b =>
      b.textContent?.includes('Fuera de rango')
    )!;
    expect(outOfRangeBtn.querySelector('.lab-tab-count')?.textContent).toBe('2');

    await act(async () => outOfRangeBtn.click());
    expect(lab.querySelectorAll('.lab-table-row')).toHaveLength(2);
    expect(lab.textContent).toContain('CHCM');
    expect(lab.textContent).toContain('Eritrocitos');
    expect(lab.textContent).not.toContain('Glucemia');

    await act(async () =>
      rowByIndicator('CHCM').querySelector<HTMLButtonElement>('.lab-row-open')!.click()
    );
    const detail = document.querySelector<HTMLDialogElement>('dialog.lab-detail[open]')!;
    expect(detail.querySelector('.lab-dot')?.getAttribute('data-tone')).toBe('danger');
    expect(detail.querySelector('.lab-history .lab-status')?.textContent).toBe('↓ Bajo');
  });

  it('muestra sparkline de evolución en series múltiples y omite la etiqueta repetida de referencia', async () => {
    const pt = (
      date: string,
      value: number,
      state: LabReferenceAssessmentState
    ): BiomarkerPoint => ({
      studyId: date,
      studyTitle: 'Control',
      date,
      indicator: 'Glucemia',
      value,
      unit: 'mg/dL',
      original: { indicator: 'Glucemia', value, unit: 'mg/dL' },
      status: 'validated',
      warnings: [],
      scaleSuspect: false,
      referenceStatus:
        state === 'low' || state === 'high' ? state : state === 'unknown' ? 'unknown' : 'within',
      referenceAssessment: { state },
    });

    expect(describeLabEvolution([pt('2026-01-01', 90, 'within')])).toBe('1 medición');
    expect(describeLabEvolution([pt('2025-01-01', 18, 'low'), pt('2026-01-01', 21, 'low')])).toBe(
      'Siempre bajo'
    );
    expect(
      describeLabEvolution([pt('2025-01-01', 110, 'within'), pt('2026-01-01', 148, 'high')])
    ).toBe('Antes en rango · ahora alto');
    expect(
      describeLabEvolution([pt('2025-01-01', 6.2, 'high'), pt('2026-01-01', 2.4, 'within')])
    ).toBe('Mejoró · volvió a rango');
    expect(
      describeLabEvolution([pt('2025-01-01', 84, 'within'), pt('2026-01-01', 98, 'near-high')])
    ).toBe('En subida · al límite');
    expect(
      describeLabEvolution([pt('2025-01-01', 13.4, 'within'), pt('2026-01-01', 13.6, 'within')])
    ).toBe('Siempre en rango');

    await mountPage();
    const token = await driveAuth.getAccessToken();
    for (const [date, value] of [
      ['2025-01-10', 95],
      ['2026-05-15', 148],
    ] as const) {
      await driveStudyRepo.save(
        {
          title: `Control LDL ${date}`,
          date,
          types: ['Análisis'],
          doctor: 'Dra. Gómez',
          specialty: 'Clínica',
          portal: 'Lab',
          viewer: '',
          reportName: '',
          operationId: '',
          biomarkers: [
            {
              indicator: 'Colesterol LDL',
              value,
              unit: 'mg/dL',
              reference: '< 130',
            },
          ],
        },
        token
      );
    }
    await reloadLibrary();
    await act(async () => $('#nav-laboratorio').click());

    const lab = $('.laboratory');
    expect(lab.querySelector('.lab-table-head')?.textContent).toContain('Evolución');
    expect(lab.textContent).not.toContain('Referencia del informe');

    const ldlRow = [...lab.querySelectorAll('.lab-table-row')].find(r =>
      r.textContent?.includes('Colesterol LDL')
    )!;
    const sparkline = ldlRow.querySelector('svg.lab-sparkline');
    expect(sparkline).not.toBeNull();
    const dots = [...ldlRow.querySelectorAll('.lab-spark-dot')];
    expect(dots).toHaveLength(2);
    expect(dots[0]?.getAttribute('data-tone')).toBe('success');
    expect(dots[1]?.getAttribute('data-tone')).toBe('danger');
    expect(ldlRow.querySelector('.lab-evolution-caption')?.textContent).toBe(
      'Antes en rango · ahora alto'
    );
  });
});
