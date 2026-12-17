import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type { Study } from '@domain/models';
import { StudyDetailDialog } from '../src/presentation/components/StudyDetailDialog';
import { visibleStudies, studies } from '../src/presentation/state/store';

const study: Study = {
  id: 'synthetic',
  title: 'Control sintético',
  date: '2026-03-10',
  types: ['Análisis'],
  doctor: '',
  portal: '',
  viewer: 'https://example.com/images',
  reportName: 'informe.pdf',
  hasPdf: true,
  driveFileId: 'synthetic-file',
  driveModifiedTime: '',
  revision: '1',
  biomarkers: [{ indicator: 'Glucemia', value: 94, unit: 'mg/dL', reference: '70-100' }],
};

let root: HTMLDivElement;
function mount() {
  studies.value = [study];
  expect(visibleStudies.value).toContainEqual(study);
  root = document.createElement('div');
  document.body.append(root);
  act(() =>
    render(
      h(StudyDetailDialog, {
        study,
        returnFocus: null,
        onClose: vi.fn(),
        onEdit: vi.fn(),
        onDelete: vi.fn(),
        onPrint: vi.fn(),
      }),
      root
    )
  );
}
function click(label: string) {
  const button = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  expect(button).toBeDefined();
  act(() => button!.click());
}
afterEach(() => {
  if (root) {
    act(() => render(null, root));
    root.remove();
  }
  studies.value = [];
});

it('muestra resultados agrupados solo al abrirlos y permite volver', () => {
  mount();
  expect(root.textContent).not.toContain('Glucemia');
  expect(root.textContent).toContain('Abrir informe');
  expect(root.querySelector('a')?.textContent).toContain('Abrir imágenes');
  click('Ver resultados de laboratorio');
  expect(root.textContent).toContain('Glucemia');
  expect(root.textContent).toContain('94');
  expect(root.textContent).toContain('70-100');
  click('Ver evolución');
  expect(root.querySelector('.lab-detail')?.textContent).toContain('Glucemia');
  click('Cerrar');
  click('Volver a la ficha');
  expect(root.textContent).not.toContain('Glucemia');
});
