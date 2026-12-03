import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
import {Episodes} from '@presentation/components/Episodes';
import {
    appointments,
    episodes,
    libraryQuery,
    medicalEvents,
    pendingAppointmentDetailId,
    pendingAppointmentsQuery,
    studies,
    view,
} from '@presentation/state/store';

const root = document.createElement('div');
afterEach(() => {
    render(null, root);
    root.remove();
    episodes.value = [];
    studies.value = [];
    appointments.value = [];
    medicalEvents.value = [];
    libraryQuery.value = '';
    pendingAppointmentDetailId.value = null;
    pendingAppointmentsQuery.value = null;
    view.value = 'resumen';
    vi.useRealTimers();
});

it('allows switching back from a period with no episodes', async () => {
    vi.setSystemTime(new Date(2026, 10, 21, 12));
    episodes.value = [{
        id: 'old', illness: 'Otitis', revision: '1', medications: [],
        observations: [{date: '2025-12-10', symptoms: [], text: ''}],
    }];
    document.body.append(root);
    await act(() => render(h(Episodes, {}), root));
    const periodButton = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.episodes-summary button')]
        .find(button => button.textContent?.trim() === name);

    await act(() => periodButton('Año actual')!.click());
    expect(root.querySelector('.episodes-summary')?.textContent).toContain('No hay episodios');
    expect(periodButton('12 meses')).toBeDefined();
    await act(() => periodButton('12 meses')!.click());
    expect(root.querySelector('.episodes-summary')?.textContent).toContain('Otitis');
});

it('shows episodes in summary view with key metrics', async () => {
    episodes.value = [
        {
            id: '1',
            illness: 'Gripe',
            revision: '1',
            medications: [],
            observations: [{date: '2024-01-03', text: 'Mejor', symptoms: []}, {
                date: '2024-01-01',
                text: 'Fiebre',
                symptoms: [{name: 'fiebre', intensity: 3}]
            }]
        },
        {
            id: '2',
            illness: 'Gripe',
            revision: '1',
            medications: [],
            observations: [{date: '2024-02-01', text: 'Otra vez', symptoms: []}]
        },
    ];
    document.body.append(root);
    await act(() => {
        render(h(Episodes, {}), root);
    });
    expect(root.textContent).toContain('2 episodios');
    expect(root.textContent).toContain('Gripe');
    expect(root.textContent).toContain('fiebre');
});

it('shows episode summary with duration and symptoms', async () => {
    episodes.value = [{
        id: '1',
        illness: 'Otitis',
        revision: '1',
        closed: true,
        endDate: '2024-03-12',
        medications: [],
        observations: [{date: '2024-03-09', text: 'Dolor', symptoms: []}],
    }];
    document.body.append(root);
    await act(() => render(h(Episodes, {}), root));
    expect(root.textContent).toContain('Otitis');
    expect(root.textContent).toContain('Finalizado');
    expect(root.textContent).toContain('4 días');
    expect(root.querySelector('time[datetime="2024-03-12"]')).not.toBeNull();
});

it('offers previously used medications as suggestions', async () => {
    episodes.value = [{
        id: '1',
        illness: 'Gripe',
        revision: '1',
        observations: [],
        medications: [{name: 'Paracetamol'}]
    }];
    document.body.append(root);
    await act(() => {
        render(h(Episodes, {}), root);
    });
    const input = root.querySelector<HTMLInputElement>('input[placeholder="Nombre del medicamento"]')!;
    const list = root.querySelector<HTMLDataListElement>(`#${input.getAttribute('list')}`);
    expect([...list!.options].map(option => option.value)).toContain('Paracetamol');
});

it('expands episode detail when clicking expand button', async () => {
    episodes.value = [{
        id: '1',
        illness: 'Gripe',
        revision: '1',
        medications: [],
        observations: [{date: '2024-01-01', text: 'Fiebre alta', symptoms: [{name: 'fiebre', intensity: 4}]}],
    }];
    document.body.append(root);
    await act(() => {
        render(h(Episodes, {}), root);
    });
    // In collapsed view, symptom name is shown
    expect(root.textContent).toContain('fiebre');

    const expandButton = root.querySelector<HTMLButtonElement>('button[aria-label="Ver detalle completo"]')!;
    await act(() => expandButton.click());
    // In expanded view, observation text and icon actions are shown without duplicated duration block
    expect(root.textContent).toContain('Fiebre alta');
    expect(root.querySelector('button[aria-label="Editar"]')).not.toBeNull();
    expect(root.querySelector('button[aria-label="Eliminar"]')).not.toBeNull();
    expect(root.querySelector('.episode-duration')).toBeNull();
    expect(root.textContent).toContain('1 día');
    expect(root.textContent).not.toContain('1 días');
});

it('draws an accessible temperature evolution and lists linked clinical records', async () => {
    studies.value = [{
        id: 'st-1', title: 'Radiografía de tórax', date: '2024-01-02', types: [], doctor: '', portal: '', viewer: '',
        reportName: '', hasPdf: false, driveFileId: 'st-1', driveModifiedTime: '', revision: '1',
    }];
    appointments.value = [{
        id: 'ap-1', professional: 'Dra. López', specialty: 'Clínica médica', date: '2024-01-02', time: '10:00',
        timeZone: 'America/Argentina/Buenos_Aires', status: 'completed', cost: null, coverage: null,
        notes: '', studyIds: [], attachments: [], revision: '1',
    }];
    medicalEvents.value = [{
        id: 'ev-1', kind: 'consultation', date: '2024-01-03', doctor: 'Dr. Gómez', specialty: 'Neumonología',
        notes: '', studyIds: [], documentIds: [], revision: '1',
    }];
    episodes.value = [{
        id: '1',
        illness: 'Bronquitis',
        revision: '1',
        medications: [],
        studyIds: ['st-1'],
        appointmentIds: ['ap-1', 'missing'],
        eventIds: ['ev-1'],
        observations: [
            {date: '2024-01-01', text: '', symptoms: [], temperature: 39},
            {date: '2024-01-03', text: '', symptoms: [], temperature: 37.2},
        ],
    }];
    document.body.append(root);
    await act(() => render(h(Episodes, {}), root));
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Ver detalle completo"]')!.click());

    const chart = root.querySelector('svg[role="img"]')!;
    expect(chart.getAttribute('aria-label')).toContain('Evolución de temperatura en Bronquitis');
    expect(chart.querySelectorAll('circle')).toHaveLength(2);
    const links = root.querySelector('.episode-links')!.textContent;
    expect(links).toContain('Estudio: Radiografía de tórax');
    expect(links).toContain('Turno: Dra. López');
    expect(links).toContain('Turno: No disponible');
    expect(links).toContain('Consulta: Dr. Gómez');

    const linkButtons = [...root.querySelectorAll<HTMLButtonElement>('.episode-link-chip')];
    expect(linkButtons[2]!.disabled).toBe(true);

    await act(() => linkButtons[0]!.click());
    expect(view.value).toBe('cronologia');
    expect(libraryQuery.value).toBe('Radiografía de tórax');

    await act(() => linkButtons[1]!.click());
    expect(view.value).toBe('turnos');
    expect(pendingAppointmentDetailId.value).toBe('ap-1');

    await act(() => linkButtons[3]!.click());
    expect(view.value).toBe('turnos');
    expect(pendingAppointmentsQuery.value).toBe('Dr. Gómez');
});
