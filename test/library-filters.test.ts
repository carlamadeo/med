import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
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
    await act(() => root.querySelector<HTMLButtonElement>('.library-toggle-filters')!.click());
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
    expect(root.querySelector('#count')?.textContent).toContain('2');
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

    expect(root.querySelector('.library-controls input[type="search"]')).not.toBeNull();
    expect(root.querySelector('.library-search-head button')?.textContent).toBe('Seleccionar estudios');
    expect(root.querySelector('.library-controls #toggle-study-selection')).toBeNull();
    expect(root.querySelector('select[aria-label="Filtrar por institución"]')).toBeNull();
    expect(root.querySelector('.library-list-toolbar')).toBeNull();
    expect(root.querySelector('.library-clear-filters')).toBeNull();
    await act(() => root.querySelector<HTMLButtonElement>('.library-toggle-filters')!.click());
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
    expect(root.querySelector('.library-controls input[type="search"]')).not.toBeNull();
    expect(root.querySelector('.library-search-head button')?.textContent).toBe('Seleccionar estudios');
    expect(root.querySelector('.library-controls #toggle-study-selection')).toBeNull();
    expect(root.querySelector('select[aria-label="Filtrar por institución"]')).toBeNull();
    expect(root.querySelector('.library-list-toolbar')).toBeNull();
    expect(filteredStudies.value).toHaveLength(3);
    expect([...root.querySelectorAll('.study-title')].map(title => title.textContent))
        .toEqual(['Radiografía de rodilla', 'Radiografía de tórax', 'Ecografía abdominal']);
});

it('filters the library by year, professional, and specialty dropdowns and resets them', async () => {
    view.value = 'cronologia';
    const base = {viewer: '', reportName: '', hasPdf: false, driveModifiedTime: '', revision: '1', driveFileId: 'drive-id'};
    setStudies([
        {
            ...base, id: '1', date: '2025-05-10', title: 'Ecografía abdominal',
            doctor: 'Dra. Núñez', portal: 'Clínica Sur', specialty: 'Cardiología', types: ['Ecografía'],
        },
        {
            ...base, id: '2', date: '2024-03-20', title: 'Radiografía de tórax',
            doctor: 'Dr. Méndez', portal: 'Hospital Central', specialty: 'CLINICA MEDICA', types: ['Radiografía'],
        },
        {
            ...base, id: '3', date: '2024-08-01', title: 'Análisis clínico',
            doctor: 'Dra. Núñez', portal: 'Hospital Central', specialty: 'Clínica médica', types: ['Análisis'],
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

    await act(() => root.querySelector<HTMLButtonElement>('.library-toggle-filters')!.click());
    const yearSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por año"]')!;
    const doctorSelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por profesional"]')!;
    const specialtySelect = root.querySelector<HTMLSelectElement>('select[aria-label="Filtrar por especialidad"]')!;
    const selectValue = (select: HTMLSelectElement, value: string) => act(() => {
        select.value = value;
        select.dispatchEvent(new Event('change', {bubbles: true}));
    });
    const titles = () => [...root.querySelectorAll('.study-title')].map((el) => el.textContent);

    expect([...yearSelect.options].map(o => o.value)).toEqual(['', '2025', '2024']);
    expect([...doctorSelect.options].map(o => o.value)).toEqual(['', 'Dr. Méndez', 'Dra. Núñez']);
    expect([...specialtySelect.options].map(o => o.value)).toEqual(['', 'Cardiología', 'CLINICA MEDICA']);

    await selectValue(yearSelect, '2024');
    expect(titles()).toEqual(['Análisis clínico', 'Radiografía de tórax']);

    await selectValue(doctorSelect, 'Dra. Núñez');
    expect(titles()).toEqual(['Análisis clínico']);

    await selectValue(specialtySelect, 'CLINICA MEDICA');
    expect(titles()).toEqual(['Análisis clínico']);

    const activeClear = root.querySelector<HTMLButtonElement>('.library-clear-filters')!;
    expect(activeClear).not.toBeNull();
    await act(() => activeClear.click());
    expect(yearSelect.value).toBe('');
    expect(doctorSelect.value).toBe('');
    expect(specialtySelect.value).toBe('');
    expect(titles()).toHaveLength(3);

    await selectValue(yearSelect, '2024');
    await selectValue(specialtySelect, 'Cardiología');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('No hay resultados');

    const clearButton = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Limpiar filtros')!;
    await act(() => clearButton.click());
    expect(yearSelect.value).toBe('');
    expect(doctorSelect.value).toBe('');
    expect(specialtySelect.value).toBe('');
    expect(titles()).toHaveLength(3);
});

it('keeps a selected study available to share when searching by professional leaves no results', async () => {
    view.value = 'cronologia';
    document.body.append(root);
    setStudies([{
        id: 'study', title: 'Ecografía', doctor: 'Dra. Núñez', portal: 'Centro A',
        date: '2024-03-01', types: ['Ecografía'], viewer: 'https://example.org/visor',
        reportName: '', hasPdf: false, driveFileId: '', driveModifiedTime: '', revision: '1',
    }]);
    const onShareMultiple = vi.fn();
    await act(() => render(h(StudyListContainer, {
        onShareMultiple,
        onEdit: vi.fn(), onDelete: vi.fn(), onRetryLoad: vi.fn(), onAddStudy: vi.fn(),
        onOpenCandidate: vi.fn(), typesReady: true, availableTypes: ['Ecografía'],
        offline: false, onRetryDirectories: async () => {}, pendingChangesCount: 0,
    }), root));
    await act(() => root.querySelector<HTMLButtonElement>('#toggle-study-selection')!.click());
    await act(() => root.querySelector<HTMLButtonElement>('.study-title')!.click());

    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(() => {
        search.value = 'Otro profesional';
        search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(root.querySelector('.study-row')).toBeNull();
    expect(root.textContent).toContain('No hay resultados');
    expect(root.querySelector('.library-selection-count')?.textContent).toContain('1 fuera del filtro');
    await act(() => root.querySelector<HTMLButtonElement>('#share-selected-studies')!.click());
    expect(onShareMultiple).toHaveBeenCalledWith([expect.objectContaining({id: 'study'})]);
    await act(() => {
        search.value = 'Núñez';
        search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(root.querySelector('.study-title')?.getAttribute('aria-pressed')).toBe('true');
});
