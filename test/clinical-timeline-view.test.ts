import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
import {ClinicalTimeline} from '@presentation/components/ClinicalTimeline';
import {appointments, episodes, studies, view} from '@presentation/state/store';

const root = document.createElement('div');

afterEach(() => {
    render(null, root);
    root.remove();
    studies.value = [];
    appointments.value = [];
    episodes.value = [];
    view.value = 'cronologia';
});

function seed() {
    studies.value = [{
        id: 's1', title: 'Ecografía abdominal', date: '2025-03-10', types: ['Ecografía'], doctor: 'Dra. Lopez',
        portal: 'Hospital', viewer: '', reportName: '', hasPdf: false, driveFileId: 's1', driveModifiedTime: '',
        revision: '1',
    }];
    appointments.value = [{
        id: 'a1', revision: '1', date: '2024-02-01', time: '09:00', timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dr. Gomez', notes: '', status: 'completed', cost: null, coverage: null,
    }];
    episodes.value = [{
        id: 'ep1', illness: 'Gripe', revision: '1', medications: [],
        observations: [{date: '2025-06-01', text: '', symptoms: []}],
    }];
}

async function mount() {
    document.body.append(root);
    await act(() => render(h(ClinicalTimeline, {onEditStudy: vi.fn(), onDeleteStudy: vi.fn(), onRetryDirectories: async () => {}}), root));
}

it('groups records by year, filters them and opens a study', async () => {
    seed();
    await mount();
    expect([...root.querySelectorAll('.clinical-timeline-year h3')].map(item => item.textContent)).toEqual(['2025', '2024']);
    expect(root.querySelectorAll('.clinical-timeline-card')).toHaveLength(3);

    const kind = root.querySelectorAll<HTMLSelectElement>('.clinical-timeline-filters select')[0]!;
    kind.value = 'episode';
    await act(() => {
        kind.dispatchEvent(new Event('change', {bubbles: true}));
    });
    expect([...root.querySelectorAll('.clinical-timeline-card strong')].map(item => item.textContent)).toEqual(['Gripe']);

    kind.value = 'all';
    await act(() => {
        kind.dispatchEvent(new Event('change', {bubbles: true}));
    });
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'zzz';
    await act(() => {
        search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(root.textContent).toContain('No hay registros que coincidan');

    search.value = 'ecografia';
    await act(() => {
        search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
    };
    await act(() => root.querySelector<HTMLButtonElement>('.clinical-timeline-card')!.click());
    expect(root.querySelector('.study-detail-dialog')?.textContent).toContain('Ecografía abdominal');
});

it('sends appointments to the appointments view', async () => {
    seed();
    await mount();
    const card = [...root.querySelectorAll<HTMLButtonElement>('.clinical-timeline-card')]
        .find(button => button.textContent?.includes('Dr. Gomez'))!;
    await act(() => card.click());
    expect(view.value).toBe('turnos');
});
