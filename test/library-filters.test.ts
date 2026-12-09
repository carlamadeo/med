import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it} from 'vitest';
import {StudyListContainer} from '@presentation/components/StudyListContainer';
import {categoryTypes, filteredStudies, resetLibraryFilters, setStudies, view, visibleStudies} from '@presentation/state/store';

const root = document.createElement('div');
afterEach(() => {
    render(null, root);
    root.remove();
    resetLibraryFilters();
    setStudies([]);
});

it('shows study type filters directly and filters the library', async () => {
    document.body.append(root);
    view.value = 'cronologia';
    const base = {
        date: '2024-01-01',
        doctor: '',
        portal: '',
        viewer: '',
        reportName: '',
        hasPdf: false,
        driveModifiedTime: '',
        revision: '1'
    };
    setStudies([
        {...base, id: '1', driveFileId: '1', title: 'Uno', types: ['Radiografía']},
        {...base, id: '2', driveFileId: '2', title: 'Dos', types: ['Análisis']},
        {...base, id: '3', driveFileId: '3', title: 'Tres', types: ['radiografia']},
    ]);
    await act(() => render(h(StudyListContainer, {
        onEdit: () => {
        }, onDelete: () => {
        }, onRetryLoad: () => {
        }, onAddStudy: () => {
        },
        onOpenCandidate: () => {
        }, typesReady: true, availableTypes: ['Radiografía', 'Análisis'],
        offline: false, onRetryDirectories: async () => {}, pendingChangesCount: 0,
    }), root));
    expect(root.querySelector('.library-views')).toBeNull();
    const trigger = root.querySelector<HTMLElement>('#categories [role="combobox"]')!;
    expect(trigger).not.toBeNull();
    await act(() => trigger.click());
    expect(document.activeElement).toBe(root.querySelector('.combobox-search'));
    const option = (name: string) =>
        [...root.querySelectorAll<HTMLLIElement>('#categories [role="option"]')]
            .find((el) => el.querySelector('span')?.textContent === name);
    await act(() => option('Radiografía')?.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(filteredStudies.value.map((study) => study.title)).toEqual(['Uno', 'Tres']);
    expect(visibleStudies.value.map((study) => study.title)).toEqual(['Uno', 'Dos', 'Tres']);
    expect(root.querySelector('.related-heading')?.textContent).toContain('Estudios de Radiografía');
    expect(root.querySelector('.related-heading')?.textContent).toContain('2 estudios');
    await act(() => trigger.click());
    expect(option('Radiografía')?.getAttribute('aria-selected')).toBe('true');
    await act(() => option('Radiografía')?.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(filteredStudies.value).toHaveLength(3);
});

it('combines multiple selected types with dropdown filters and clears active filters from the header', async () => {
    view.value = 'cronologia';
    const base = {date: '2024-01-01', viewer: '', reportName: '', hasPdf: false, driveModifiedTime: '', revision: '1'};
    setStudies([
        {
            ...base,
            id: '1',
            driveFileId: '1',
            title: 'Radiografía de tórax',
            doctor: 'Dra. Núñez',
            portal: 'Clínica Sur',
            types: ['Radiografía']
        },
        {
            ...base,
            id: '2',
            driveFileId: '2',
            title: 'Hemograma',
            doctor: 'Dr. Méndez',
            portal: 'Clínica Sur',
            types: ['Análisis']
        },
        {
            ...base,
            id: '3',
            driveFileId: '3',
            title: 'Ecografía renal',
            doctor: 'Dra. Núñez',
            portal: 'Clínica Sur',
            types: ['Ecografía']
        },
    ]);
    await act(() => render(h(StudyListContainer, {
        onEdit: () => {
        }, onDelete: () => {
        }, onRetryLoad: () => {
        }, onAddStudy: () => {
        },
        onOpenCandidate: () => {
        }, typesReady: true, availableTypes: ['Radiografía', 'Análisis', 'Ecografía'],
        offline: false, onRetryDirectories: async () => {}, pendingChangesCount: 0,
    }), root));

    expect(root.querySelector('input[aria-label="Buscar estudios"]')).toBeNull();
    expect(root.querySelector('.library-clear-filters')).toBeNull();
    const doctorSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por profesional"]')!;
    const titles = () => [...root.querySelectorAll('.study-title')].map((title) => title.textContent);

    await act(() => root.querySelector<HTMLElement>('#categories [role="combobox"]')?.click());
    const typeOption = (name: string) =>
        [...root.querySelectorAll<HTMLLIElement>('#categories [role="option"]')]
            .find((el) => el.querySelector('span')?.textContent === name);
    await act(() => typeOption('Radiografía')?.click());
    await act(() => root.querySelector<HTMLElement>('#categories [role="combobox"]')?.click());
    await act(() => typeOption('Análisis')?.click());
    await act(() => {
        doctorSelect.value = 'Dra. Núñez';
        doctorSelect.dispatchEvent(new Event('change', {bubbles: true}));
    });
    expect(titles()).toEqual(['Radiografía de tórax']);
    const headerClear = root.querySelector<HTMLButtonElement>('.library-clear-filters');
    expect(headerClear?.textContent?.trim()).toBe('Limpiar filtros');

    await act(() => headerClear?.click());
    expect(titles()).toHaveLength(3);
    expect(categoryTypes.value).toEqual([]);
    expect(doctorSelect.value).toBe('');
    expect(root.querySelector('.library-clear-filters')).toBeNull();

    await act(() => root.querySelector<HTMLElement>('#categories [role="combobox"]')?.click());
    await act(() => typeOption('Ecografía')?.click());
    await act(() => {
        doctorSelect.value = 'Dr. Méndez';
        doctorSelect.dispatchEvent(new Event('change', {bubbles: true}));
    });
    expect(root.querySelector('[role="status"]')?.textContent).toContain('No hay resultados');

    const emptyClear = [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Limpiar filtros');
    await act(() => emptyClear?.click());
    expect(titles()).toHaveLength(3);
    expect(categoryTypes.value).toEqual([]);
    expect(doctorSelect.value).toBe('');
    await act(() => setStudies([]));
    expect(root.textContent).toContain('Tu archivo empieza acá');
});

it('shows studies with and without printed copies in the library', async () => {
    view.value = 'cronologia';
    const base = {
        date: '2024-01-01', types: ['Otro'], doctor: '', portal: '', viewer: '', reportName: '',
        hasPdf: false, driveModifiedTime: '', revision: '1', driveFileId: ''
    };
    setStudies([
        {...base, id: '1', title: 'Radiografía de rodilla', printed: {report: true, image: false}},
        {...base, id: '2', title: 'Radiografía de tórax'},
        {...base, id: '3', title: 'Ecografía abdominal', printed: {report: false, image: true}},
    ]);
    await act(() => render(h(StudyListContainer, {
        onEdit: () => {
        }, onDelete: () => {
        }, onRetryLoad: () => {
        }, onAddStudy: () => {
        },
        onOpenCandidate: () => {
        }, typesReady: true, availableTypes: ['Otro'],
        offline: false, onRetryDirectories: async () => {}, pendingChangesCount: 0,
    }), root));

    expect(root.querySelector('.library-advanced')).toBeNull();
    expect(root.querySelector('input[aria-label="Buscar estudios"]')).toBeNull();
    expect(filteredStudies.value).toHaveLength(3);
    expect([...root.querySelectorAll('.study-title')].map(title => title.textContent))
        .toEqual(['Radiografía de rodilla', 'Radiografía de tórax', 'Ecografía abdominal']);
});

it('filters the library by year, professional, and institution dropdowns and resets them', async () => {
    view.value = 'cronologia';
    const base = {viewer: '', reportName: '', hasPdf: false, driveModifiedTime: '', revision: '1', driveFileId: 'drive-id'};
    setStudies([
        {
            ...base, id: '1', date: '2025-05-10', title: 'Ecografía abdominal',
            doctor: 'Dra. Núñez', portal: 'Clínica Sur', types: ['Ecografía'],
        },
        {
            ...base, id: '2', date: '2024-03-20', title: 'Radiografía de tórax',
            doctor: 'Dr. Méndez', portal: 'Hospital Central', types: ['Radiografía'],
        },
        {
            ...base, id: '3', date: '2024-08-01', title: 'Análisis clínico',
            doctor: 'Dra. Núñez', portal: 'Hospital Central', types: ['Análisis'],
        },
    ]);
    await act(() => render(h(StudyListContainer, {
        onEdit: () => {
        }, onDelete: () => {
        }, onRetryLoad: () => {
        }, onAddStudy: () => {
        },
        onOpenCandidate: () => {
        }, typesReady: true, availableTypes: ['Ecografía', 'Radiografía', 'Análisis'],
        offline: false, onRetryDirectories: async () => {}, pendingChangesCount: 0,
    }), root));

    const yearSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por año"]')!;
    const doctorSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por profesional"]')!;
    const portalSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por institución"]')!;
    const selectValue = (select: HTMLSelectElement, value: string) => act(() => {
        select.value = value;
        select.dispatchEvent(new Event('change', {bubbles: true}));
    });
    const titles = () => [...root.querySelectorAll('.study-title')].map((el) => el.textContent);

    expect([...yearSelect.options].map(o => o.value)).toEqual(['', '2025', '2024']);
    expect([...doctorSelect.options].map(o => o.value)).toEqual(['', 'Dr. Méndez', 'Dra. Núñez']);
    expect([...portalSelect.options].map(o => o.value)).toEqual(['', 'Clínica Sur', 'Hospital Central']);

    await selectValue(yearSelect, '2024');
    expect(titles()).toEqual(['Análisis clínico', 'Radiografía de tórax']);

    await selectValue(doctorSelect, 'Dra. Núñez');
    expect(titles()).toEqual(['Análisis clínico']);

    await selectValue(portalSelect, 'Hospital Central');
    expect(titles()).toEqual(['Análisis clínico']);

    const activeClear = root.querySelector<HTMLButtonElement>('.library-clear-filters')!;
    expect(activeClear).not.toBeNull();
    await act(() => activeClear.click());
    expect(yearSelect.value).toBe('');
    expect(doctorSelect.value).toBe('');
    expect(portalSelect.value).toBe('');
    expect(titles()).toHaveLength(3);

    await selectValue(yearSelect, '2024');
    await selectValue(portalSelect, 'Clínica Sur');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('No hay resultados');

    const clearButton = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Limpiar filtros')!;
    await act(() => clearButton.click());
    expect(yearSelect.value).toBe('');
    expect(doctorSelect.value).toBe('');
    expect(portalSelect.value).toBe('');
    expect(titles()).toHaveLength(3);
});

it('allows changing sort order by clicking table headers in the study list', async () => {
    view.value = 'cronologia';
    const base = {
        driveFileId: 'drive-id',
        viewer: '',
        reportName: '',
        hasPdf: false,
        driveModifiedTime: '',
        revision: '1'
    };
    setStudies([
        {
            ...base,
            id: '1',
            date: '2024-01-01',
            title: 'Radiografía',
            doctor: 'Dr. Zorrilla',
            portal: 'Centro B',
            types: ['Radiografía']
        },
        {
            ...base,
            id: '2',
            date: '2024-03-01',
            title: 'Análisis',
            doctor: 'Dr. Álvarez',
            portal: 'Centro C',
            types: ['Análisis']
        },
        {
            ...base,
            id: '3',
            date: '2023-01-01',
            title: 'Ecografía',
            doctor: 'Dr. Méndez',
            portal: 'Centro A',
            types: ['Ecografía']
        },
    ]);
    await act(() => render(h(StudyListContainer, {
        onEdit: () => {
        }, onDelete: () => {
        }, onRetryLoad: () => {
        }, onAddStudy: () => {
        },
        onOpenCandidate: () => {
        }, typesReady: true, availableTypes: ['Radiografía', 'Análisis', 'Ecografía'],
        offline: false, onRetryDirectories: async () => {}, pendingChangesCount: 0,
    }), root));

    expect(root.querySelector('#library-sort')).toBeNull();
    const titles = () => [...root.querySelectorAll('.study-title')].map((t) => t.textContent);
    const headerButton = (name: string) =>
        [...root.querySelectorAll<HTMLButtonElement>('thead th button')].find((b) => b.textContent?.trim() === name)!;

    // Default: date-desc
    expect(titles()).toEqual(['Análisis', 'Radiografía', 'Ecografía']);
    expect(headerButton('Fecha').closest('th')?.getAttribute('aria-sort')).toBe('descending');

    // Toggle Fecha to date-asc
    await act(() => headerButton('Fecha').click());
    expect(titles()).toEqual(['Ecografía', 'Radiografía', 'Análisis']);
    expect(headerButton('Fecha').closest('th')?.getAttribute('aria-sort')).toBe('ascending');

    // Sort by Estudio (A-Z) and toggle to Z-A
    await act(() => headerButton('Estudio').click());
    expect(titles()).toEqual(['Análisis', 'Ecografía', 'Radiografía']);
    await act(() => headerButton('Estudio').click());
    expect(titles()).toEqual(['Radiografía', 'Ecografía', 'Análisis']);

    // Sort by Profesional (A-Z)
    await act(() => headerButton('Profesional').click());
    expect(titles()).toEqual(['Análisis', 'Ecografía', 'Radiografía']);

    // Sort by Institución (A-Z)
    await act(() => headerButton('Institución').click());
    expect(titles()).toEqual(['Ecografía', 'Radiografía', 'Análisis']);
});
