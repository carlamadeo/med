import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { StudyCompareDialog } from '@presentation/components/StudyCompareDialog';
import type { Study } from '@domain/models';

const root = document.createElement('div');

afterEach(() => {
  render(null, root);
  vi.restoreAllMocks();
});

it('aligns duplicate and provisional measurements by study and separates incompatible units', async () => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {});
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(() => {});
  const base = {
    date: '2024-01-01',
    types: [],
    doctor: '',
    portal: '',
    viewer: '',
    reportName: '',
    hasPdf: false,
    driveFileId: '',
    driveModifiedTime: '',
    revision: '1',
  };
  const studies: Study[] = [
    {
      ...base,
      id: 'a',
      title: 'Uno',
      biomarkers: [
        { indicator: 'Glucemia', value: 90, unit: 'mg/dL' },
        {
          indicator: 'Glucemia',
          value: 91,
          unit: 'mg/dL',
          source: { indicator: 'Glucemia', unit: 'mg/dL', pendingReview: true },
        },
      ],
    },
    {
      ...base,
      id: 'b',
      title: 'Dos',
      biomarkers: [
        { indicator: 'Glucemia', value: 5, unit: 'mmol/L' },
        { indicator: 'Glucemia', value: 3, unit: '%' },
      ],
    },
  ];
  await act(() => render(h(StudyCompareDialog, { studies, onClose: () => {} }), root));
  const rows = [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const glucose = rows.find(row => row.cells[1]?.querySelectorAll('li').length === 2)!;
  expect(glucose.cells[1]?.querySelectorAll('li')).toHaveLength(2);
  expect(glucose.cells[1]?.textContent).toContain('Provisional');
  expect(glucose.cells[2]?.textContent).toContain('Validado');
  expect(rows.filter(row => row.querySelector('li'))).toHaveLength(2);
});
