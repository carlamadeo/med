import {selectAppointmentTab} from './appointment-view-helpers';
import {http, HttpResponse} from 'msw';
import {render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
import {driveAppointmentRepo, driveAuth, driveDoctorRepo} from '@data';
import {Outbox} from '@data/outbox';
import {defaultPreferences, preferences, setPreferences} from '@presentation/state/preferencesStore';
import {appointments} from '@presentation/state/store';
import {fakeCalendarEvents, fakeCalendars} from './fake-calendar';
import {fakeDriveFile, touchRemote} from './fake-drive';
import {$, mountPage} from './page';
import {server} from './server';

afterEach(async () => {
    const app = document.getElementById('app');
    if (app) await act(() => render(null, app));
    preferences.value = defaultPreferences;
    localStorage.removeItem('mis-estudios-preferences');
    await driveAuth.signOut();
});

it('creates a turn and preserves a zero cost', async () => {
    await mountPage();
    act(() => $('#nav-turnos').click());
    act(() => $('.appointments-head button').click());
    const form = document.querySelector<HTMLFormElement>('#appointment-form')!;
    const reminder = $<HTMLSelectElement>('#appointment-reminder', form);
    expect([...reminder.options].map(option => option.value)).toEqual(['', '60', '1440', 'day-and-two-hours', 'standard']);
    expect(reminder.textContent).toContain('1 día antes y 2 horas antes');
    expect(reminder.value).toBe('standard');
    reminder.value = 'day-and-two-hours';
    expect(document.querySelector('#appointment-timezone')).toBeNull();
    expect(document.querySelector('#appointment-dialog')?.textContent).toContain('Google Calendar');
    expect(document.querySelector('#appointment-dialog')?.textContent).not.toContain(
        'Activar recordatorios del navegador',
    );
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-20';
    (form.elements.namedItem('time') as HTMLInputElement).value = '10:30';
    (form.elements.namedItem('cost') as HTMLInputElement).value = '0';
    await act(async () => {
        form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect((await driveAppointmentRepo.list())[0]).toMatchObject({
        timeZone: 'America/Argentina/Buenos_Aires', calendarReminders: 'day-and-two-hours', cost: 0,
    });
    expect(document.querySelector('.appointments')?.textContent).toContain('Importe: $0');
    expect(document.querySelector('.appointments')?.textContent).not.toContain('Agregar al calendario');
    expect(fakeCalendars()).toHaveLength(1);
    const cal = fakeCalendars()[0]!;
    expect(cal.summary).toBe('Turnos');
    expect(fakeCalendarEvents(cal.id)[0]).toMatchObject({
        summary: 'Turno médico',
        status: 'confirmed',
        reminders: {useDefault: false, overrides: [{method: 'popup', minutes: 1440}, {method: 'popup', minutes: 120}]},
    });
});

it('creates a doctor profile for a new appointment without studies', async () => {
    await mountPage();
    act(() => $('#nav-turnos').click());
    act(() => $('.appointments-head button').click());
    const form = $<HTMLFormElement>('#appointment-form');
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-20';
    (form.elements.namedItem('time') as HTMLInputElement).value = '10:30';
    (form.elements.namedItem('professional') as HTMLInputElement).value = 'Dra. Nueva';
    (form.elements.namedItem('specialty') as HTMLInputElement).value = 'Cardiología';
    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect(await driveDoctorRepo.list()).toEqual(expect.arrayContaining([
        expect.objectContaining({name: 'Dra. Nueva', specialty: 'Cardiología'}),
    ]));
});

it('preserves an existing fifteen-minute reminder until the user changes it to the combined reminder', async () => {
    await mountPage();
    const stored = await driveAppointmentRepo.save({
        date: '2090-11-20', time: '14:30', timeZone: 'America/Lima', professional: 'Control de ejemplo',
        status: 'scheduled', cost: null, coverage: null, notes: '', reminderMinutes: 15,
    });
    await act(() => {
        appointments.value = [stored];
        $('#nav-turnos').click();
    });
    const openEditor = async () => {
        await act(() => $('.appointment-card-detail').click());
        const detail = $<HTMLDialogElement>('.appointment-detail-dialog');
        const edit = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar datos del turno')!;
        await act(() => edit.click());
        return $<HTMLFormElement>('#appointment-form');
    };
    const form = await openEditor();
    const reminder = $<HTMLSelectElement>('#appointment-reminder', form);
    expect(reminder.value).toBe('15');
    expect(reminder.selectedOptions[0]?.disabled).toBe(true);
    (form.elements.namedItem('time') as HTMLInputElement).value = '15:00';
    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect((await driveAppointmentRepo.list())[0]?.reminderMinutes).toBe(15);

    const detail = $<HTMLDialogElement>('.appointment-detail-dialog');
    const edit = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar datos del turno')!;
    await act(() => edit.click());
    const updateForm = $<HTMLFormElement>('#appointment-form');
    $<HTMLSelectElement>('#appointment-reminder', updateForm).value = 'day-and-two-hours';
    await act(() => updateForm.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    const updated = (await driveAppointmentRepo.list())[0]!;
    expect(updated.calendarReminders).toBe('day-and-two-hours');
    expect(updated.reminderMinutes).toBeUndefined();
    expect(fakeCalendarEvents(fakeCalendars()[0]!.id)[0]?.reminders.overrides).toEqual([
        {method: 'popup', minutes: 1440}, {method: 'popup', minutes: 120},
    ]);
    await act(() => edit.click());
    expect($<HTMLSelectElement>('#appointment-reminder').value).toBe('day-and-two-hours');
});

it('does not duplicate an existing doctor when saving an appointment', async () => {
    await mountPage();
    const existing = await driveDoctorRepo.save({name: 'Dra. Existente', specialty: 'Pediatría', addresses: []});
    const {doctors} = await import('@presentation/state/store');
    doctors.value = [existing];
    act(() => $('#nav-turnos').click());
    act(() => $('.appointments-head button').click());
    const form = $<HTMLFormElement>('#appointment-form');
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-20';
    (form.elements.namedItem('time') as HTMLInputElement).value = '10:30';
    (form.elements.namedItem('professional') as HTMLInputElement).value = 'DRA. EXISTENTE';
    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect(await driveDoctorRepo.list()).toHaveLength(1);
});

it('queues the new doctor alongside an offline appointment', async () => {
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {
        request: async (_name: string, callback: () => Promise<void>) => callback(),
    }});
    await mountPage();
    await vi.waitFor(() => expect(driveAuth.cachedAccountId()).toBe('account-one'));
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const queue = new Outbox();
    try {
        act(() => $('#nav-turnos').click());
        act(() => $('.appointments-head button').click());
        const form = $<HTMLFormElement>('#appointment-form');
        (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-20';
        (form.elements.namedItem('time') as HTMLInputElement).value = '10:30';
        (form.elements.namedItem('professional') as HTMLInputElement).value = 'Dra. Sin conexión';
        await act(() => form.requestSubmit());
        await vi.waitFor(async () => expect((await queue.list('account-one')).map(item => item.kind))
            .toEqual(expect.arrayContaining(['appointment-save', 'doctor-save'])));
    } finally {
        online.mockRestore();
        for (const item of await queue.list('account-one')) await queue.discard('account-one', item.id!);
    }
});

it('uses the selected zone for new appointments and preserves the original zone when editing', async () => {
    await mountPage();
    await act(() => {
        setPreferences({timeZone: 'America/Lima'});
        $('#nav-turnos').click();
    });
    await act(() => $('.appointments-head button').click());
    const form = $<HTMLFormElement>('#appointment-form');
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-20';
    (form.elements.namedItem('time') as HTMLInputElement).value = '14:30';
    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect((await driveAppointmentRepo.list())[0]?.timeZone).toBe('America/Lima');
    expect(fakeCalendarEvents(fakeCalendars()[0]!.id)[0]?.start).toMatchObject({timeZone: 'America/Lima'});

    await act(() => {
        setPreferences({timeZone: 'America/Argentina/Buenos_Aires'});
        $('.appointment-card-detail').click();
    });
    const detail = $<HTMLDialogElement>('.appointment-detail-dialog');
    const edit = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar datos del turno')!;
    await act(() => edit.click());
    await act(() => $<HTMLFormElement>('#appointment-form').requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect((await driveAppointmentRepo.list())[0]?.timeZone).toBe('America/Lima');
});

it.each(['details', 'attachment'] as const)('ignores Drive version-only changes and protects remote %s', async changed => {
    await mountPage();
    const stored = await driveAppointmentRepo.save({
        date: '2026-11-20', time: '14:30', timeZone: 'America/Lima', professional: 'Profesional de prueba',
        status: 'completed', cost: null, coverage: null, notes: 'Notas originales',
        newAttachments: [{id: 'order-1', category: 'order', file: new File(['%PDF-1.7\norden'], 'orden.pdf', {type: 'application/pdf'})}],
    });
    await act(() => {
        appointments.value = [stored];
        $('#nav-turnos').click();
    });
    await act(() => selectAppointmentTab('Consultas anteriores'));
    await act(() => $('.appointment-card-detail').click());
    const detail = $<HTMLDialogElement>('.appointment-detail-dialog');
    const edit = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar consulta')!;
    await act(() => edit.click());
    const dialog = $<HTMLDialogElement>('#appointment-dialog');
    const form = $<HTMLFormElement>('#appointment-form');
    expect(form.textContent).toContain('orden.pdf');
    touchRemote(stored.id);
    const remote = fakeDriveFile(stored.id)!;
    const revision = remote.version;

    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect(dialog.open, dialog.querySelector('[role="alert"]')?.textContent).toBe(false));
    expect(remote.version).toBe(revision);

    await act(() => edit.click());
    const editing = $<HTMLFormElement>('#appointment-form');
    (editing.elements.namedItem('notes') as HTMLTextAreaElement).value = 'Cambios locales';
    await act(() => editing.requestSubmit());
    await vi.waitFor(() => expect(dialog.open, dialog.querySelector('[role="alert"]')?.textContent).toBe(false));
    expect(JSON.parse(remote.description).notes).toBe('Cambios locales');
    expect(remote.version).toBe(revision + 1);

    await act(() => edit.click());
    const conflicting = $<HTMLFormElement>('#appointment-form');
    (conflicting.elements.namedItem('notes') as HTMLTextAreaElement).value = 'Otra edición local';
    if (changed === 'details') {
        remote.description = JSON.stringify({...JSON.parse(remote.description), notes: 'Edición remota'});
    } else {
        remote.content += 'Contenido remoto';
    }
    touchRemote(stored.id);
    const remoteDescription = remote.description;
    const remoteContent = remote.content;

    await act(() => conflicting.requestSubmit());
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('Este turno cambió en Drive'));
    expect(remote.description).toBe(remoteDescription);
    expect(remote.content).toBe(remoteContent);
    expect(remote.version).toBe(revision + 2);
});

it('hides costs and private text in consultation mode and preserves their values when saving', async () => {
    await mountPage();
    const stored = await driveAppointmentRepo.save({
        date: '2026-11-20', time: '14:30', timeZone: 'America/Lima', professional: 'Control de ejemplo',
        status: 'completed', cost: 2500, coverage: 'partial', notes: 'Detalle privado', reason: 'Motivo privado',
        calendarReminders: 'standard',
    });
    await act(() => {
        appointments.value = [stored];
        setPreferences({consultationMode: true});
        $('#nav-turnos').click();
    });
    const list = $('.appointments');
    expect(list.textContent).not.toMatch(/2\.500|Detalle privado|Motivo privado/);
    await act(() => selectAppointmentTab('Consultas anteriores'));
    await act(() => $('.appointment-card-detail').click());
    const detail = $<HTMLDialogElement>('.appointment-detail-dialog');
    expect(detail.textContent).not.toMatch(/2\.500|Detalle privado|Motivo privado/);
    const edit = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar datos del turno')!;
    await act(() => edit.click());
    const form = $<HTMLFormElement>('#appointment-form');
    expect(form.elements.namedItem('cost')).toBeNull();
    expect(form.elements.namedItem('reason')).toBeNull();
    const reminder = $<HTMLSelectElement>('#appointment-reminder', form);
    expect(reminder.value).toBe('standard');
    reminder.value = '60';
    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect((await driveAppointmentRepo.list())[0]).toMatchObject({
        cost: 2500, notes: 'Detalle privado', reason: 'Motivo privado', reminderMinutes: 60,
    });
    expect((await driveAppointmentRepo.list())[0]?.calendarReminders).toBeUndefined();
});

it('syncs appointment location, doctor, edits and deletes with Google Calendar', async () => {
    await mountPage();
    act(() => $('#nav-turnos').click());
    act(() => $('.appointments-head button').click());
    const form = document.querySelector<HTMLFormElement>('#appointment-form')!;
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-25';
    (form.elements.namedItem('time') as HTMLInputElement).value = '14:30';
    (form.elements.namedItem('professional') as HTMLInputElement).value = 'Dra. Perez';
    (form.elements.namedItem('specialty') as HTMLInputElement).value = 'Cardiología';
    (form.elements.namedItem('location') as HTMLInputElement).value = 'Av. Santa Fe 1234';
    (form.elements.namedItem('reason') as HTMLTextAreaElement).value = '  Control anual  ';
    await act(async () => {
        form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect($('.appointments').textContent).toContain('Av. Santa Fe 1234');
    expect($('.appointments').textContent).toContain('Dra. Perez');
    expect($('.appointments').textContent).not.toContain('Agregar al calendario');
    expect((await driveAppointmentRepo.list())[0]).toMatchObject({
        reason: 'Control anual', calendarReminders: 'standard',
    });

    const cal = fakeCalendars()[0]!;
    expect(cal.summary).toBe('Turnos');
    expect(fakeCalendarEvents(cal.id)[0]).toMatchObject({
        summary: 'Turno Dra. Perez',
        location: 'Av. Santa Fe 1234',
        description: 'Especialidad: Cardiología\nLugar: Av. Santa Fe 1234',
        reminders: {
            useDefault: false,
            overrides: [{method: 'popup', minutes: 10_290}, {method: 'popup', minutes: 1650}],
        },
    });

    const detailBtn = $<HTMLButtonElement>('#appointments-list button[aria-label="Ver turno de Dra. Perez"]');
    act(() => detailBtn.click());
    const detail = $('dialog[open][aria-labelledby="appointment-detail-title"]');
    expect(detail.textContent).toContain('Control anual');
    expect(detail.querySelector('input, textarea, select')).toBeNull();
    expect(document.querySelector('#appointment-form')).toBeNull();
    const editBtn = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar datos del turno')!;
    act(() => editBtn.click());
    const editForm = document.querySelector<HTMLFormElement>('#appointment-form')!;
    (editForm.elements.namedItem('time') as HTMLInputElement).value = '15:00';
    (editForm.elements.namedItem('location') as HTMLInputElement).value = 'Sede Belgrano';
    const reminder = $<HTMLSelectElement>('#appointment-reminder', editForm);
    expect(reminder.value).toBe('standard');
    reminder.value = '';
    (editForm.elements.namedItem('reason') as HTMLTextAreaElement).value = '   ';
    await act(async () => {
        editForm.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    expect($('.appointments').textContent).toContain('Sede Belgrano');
    expect(detail.textContent).toContain('15:00');
    expect((await driveAppointmentRepo.list())[0]?.reason).toBeUndefined();
    expect(fakeCalendarEvents(cal.id)[0]).toMatchObject({
        summary: 'Turno Dra. Perez',
        location: 'Sede Belgrano',
        reminders: {
            useDefault: false,
            overrides: [],
        },
    });

    const deleteBtn = [...detail.querySelectorAll('button')].find(
        (button) => button.textContent === 'Eliminar',
    )!;
    act(() => deleteBtn.click());
    const confirmBtn = [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
        (button) => button.textContent === 'Eliminar turno',
    )!;
    await act(async () => {
        confirmBtn.click();
    });
    await vi.waitFor(() => expect(fakeCalendarEvents(cal.id)[0]?.status).toBe('cancelled'));
});

it('preserves the appointment in Drive and warns inside the dialog if Google Calendar fails', async () => {
    server.use(
        http.post('https://www.googleapis.com/calendar/v3/calendars', () => new HttpResponse(null, {status: 403})),
    );
    await mountPage();
    act(() => $('#nav-turnos').click());
    act(() => $('.appointments-head button').click());
    const form = document.querySelector<HTMLFormElement>('#appointment-form')!;
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-11-25';
    (form.elements.namedItem('time') as HTMLInputElement).value = '14:30';
    (form.elements.namedItem('professional') as HTMLInputElement).value = 'Dra. Perez';
    (form.elements.namedItem('location') as HTMLInputElement).value = 'Av. Santa Fe 1234';
    await act(async () => {
        form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() =>
        expect($<HTMLDialogElement>('#appointment-dialog').textContent).toContain(
            'El turno se guardó en Drive, pero no se pudo sincronizar con Google Calendar',
        ),
    );
    expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(true);
    expect($('.appointments').textContent).toContain('Dra. Perez');
    expect($('.appointments').textContent).toContain('Av. Santa Fe 1234');
});

it('separates upcoming/overdue appointments above descending consultation history and offers direct closure', async () => {
    await mountPage();
    await driveAppointmentRepo.save({
        date: '2023-05-10',
        time: '09:00',
        timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dr. Antiguo',
        notes: '',
        status: 'completed',
        cost: null,
        coverage: null,
    });
    await driveAppointmentRepo.save({
        date: '2025-08-20',
        time: '11:00',
        timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dra. Reciente',
        notes: '',
        status: 'completed',
        cost: null,
        coverage: null,
    });
    await driveAppointmentRepo.save({
        date: '2024-01-15',
        time: '10:00',
        timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dr. Vencido',
        notes: '',
        status: 'scheduled',
        cost: null,
        coverage: null,
    });

    await act(async () => {
        $('#nav-turnos').click();
    });
    // Reload via store or re-mounting
    const list = await driveAppointmentRepo.list();
    const {appointments} = await import('@presentation/state/store');
    await act(() => {
        appointments.value = list;
    });

    const activeSection = $('[aria-labelledby="appointments-active-title"]');
    expect(activeSection.textContent).toContain('Dr. Vencido');
    expect(activeSection.querySelector('.appointment-register-btn')?.textContent).toBe('Registrar consulta');

    await act(() => selectAppointmentTab('Consultas anteriores'));
    const historySection = $('[aria-labelledby="appointments-history-title"]');
    const historyCards = [...historySection.querySelectorAll('.appointment-card')];
    expect(historyCards).toHaveLength(2);
    expect(historyCards[0]?.textContent).toContain('Dra. Reciente');
    expect(historyCards[1]?.textContent).toContain('Dr. Antiguo');
});

it('saves reimbursement tracking, shows annual expenses, and preserves it in consultation mode', async () => {
    await mountPage();
    act(() => $('#nav-turnos').click());
    act(() => $('.appointments-head button').click());
    const form = document.querySelector<HTMLFormElement>('#appointment-form')!;
    (form.elements.namedItem('date') as HTMLInputElement).value = '2026-04-10';
    (form.elements.namedItem('time') as HTMLInputElement).value = '10:00';
    const professionalInput = form.elements.namedItem('professional') as HTMLInputElement;
    await act(() => {
        professionalInput.value = 'Dr. Gastos';
        professionalInput.dispatchEvent(new Event('input', {bubbles: true}));
    });
    (form.elements.namedItem('cost') as HTMLInputElement).value = '10000';
    const reimbursementSelect = form.elements.namedItem('reimbursementStatus') as HTMLSelectElement;
    await act(() => {
        reimbursementSelect.value = 'paid';
        reimbursementSelect.dispatchEvent(new Event('change', {bubbles: true}));
    });
    const reimbursedInput = form.elements.namedItem('reimbursedAmount') as HTMLInputElement;
    reimbursedInput.value = '6500';
    await act(async () => {
        form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    await vi.waitFor(() => {
        expect($('.appointments').textContent).toContain('Dr. Gastos');
    });
    expect($('.appointments').textContent).toContain('Reintegro: Cobrado ($6.500)');

    // Complete the consultation so it counts toward annual expenses.
    await act(() => $<HTMLButtonElement>('.appointment-register-btn').click());
    const consultationForm = document.querySelector<HTMLFormElement>('#appointment-form')!;
    await act(async () => {
        consultationForm.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    await act(() => selectAppointmentTab('Gastos'));
    await vi.waitFor(() => {
        expect($('.appointments').textContent).toContain('Resumen anual de gastos médicos');
    });
    expect($('.annual-expenses').textContent).toContain('10.000');
    expect($('.annual-expenses').textContent).toContain('6.500');
    expect($('.annual-expenses').textContent).toContain('3.500');

    await act(() => setPreferences({...preferences.value, consultationMode: true}));
    await act(() => selectAppointmentTab('Consultas anteriores'));
    act(() => $<HTMLButtonElement>('.appointment-card-detail').click());
    const editBtn = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(b => b.textContent === 'Editar datos del turno')!;
    act(() => editBtn.click());
    const editForm = document.querySelector<HTMLFormElement>('#appointment-form')!;
    const editProfessional = editForm.elements.namedItem('professional') as HTMLInputElement;
    await act(() => {
        editProfessional.value = 'Dr. Gastos Modo Consulta';
        editProfessional.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await act(async () => {
        editForm.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    await act(() => setPreferences({...preferences.value, consultationMode: false}));
    await vi.waitFor(() => {
        expect($('.appointments').textContent).toContain('Dr. Gastos Modo Consulta');
    });
    const saved = appointments.value.find(item => item.professional === 'Dr. Gastos Modo Consulta');
    expect(saved?.reimbursementStatus).toBe('paid');
    expect(saved?.reimbursedAmount).toBe(6500);
});

it('auto-renames uploaded consultation orders and prescriptions with date, doctor surname, category, and 1-based index', async () => {
    await mountPage();
    const stored = await driveAppointmentRepo.save({
        date: '2026-06-12',
        time: '10:00',
        timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dra. Ana Pérez',
        notes: '',
        status: 'scheduled',
        cost: null,
        coverage: null,
    });
    await act(() => {
        appointments.value = [stored];
        $('#nav-turnos').click();
    });

    await act(() => $<HTMLButtonElement>('.appointment-register-btn').click());
    const dialog = $<HTMLDialogElement>('#appointment-dialog');
    const form = $<HTMLFormElement>('#appointment-form');
    const [prescriptionInput, orderInput] = [...form.querySelectorAll<HTMLInputElement>('input[type="file"]')];

    const uploadFiles = (input: HTMLInputElement, files: File[]) => {
        Object.defineProperty(input, 'files', {configurable: true, value: files});
        input.dispatchEvent(new Event('change', {bubbles: true}));
    };

    await act(() => {
        uploadFiles(orderInput!, [new File(['%PDF-1.7\norden'], 'scan-orden.pdf', {type: 'application/pdf'})]);
        uploadFiles(prescriptionInput!, [
            new File(['%PDF-1.7\nreceta-1'], '12345.pdf', {type: 'application/pdf'}),
            new File(['%PDF-1.7\nreceta-2'], 'foto.pdf', {type: 'application/pdf'}),
        ]);
    });

    const orderNameInput = form.querySelector<HTMLInputElement>('input[aria-label="Nombre del archivo: 2026-06-12 Pérez Orden 1.pdf"]');
    const rx1NameInput = form.querySelector<HTMLInputElement>('input[aria-label="Nombre del archivo: 2026-06-12 Pérez Receta 1.pdf"]');
    const rx2NameInput = form.querySelector<HTMLInputElement>('input[aria-label="Nombre del archivo: 2026-06-12 Pérez Receta 2.pdf"]');
    expect(orderNameInput?.value).toBe('2026-06-12 Pérez Orden 1');
    expect(rx1NameInput?.value).toBe('2026-06-12 Pérez Receta 1');
    expect(rx2NameInput?.value).toBe('2026-06-12 Pérez Receta 2');

    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect(dialog.open).toBe(false));

    let latest = (await driveAppointmentRepo.list()).find(item => item.id === stored.id)!;
    expect(latest.attachments?.map(item => item.name)).toEqual([
        '2026-06-12 Pérez Orden 1.pdf',
        '2026-06-12 Pérez Receta 1.pdf',
        '2026-06-12 Pérez Receta 2.pdf',
    ]);

    // Re-open consultation editor and add a second order: should become Orden 2.
    await act(() => selectAppointmentTab('Consultas anteriores'));
    await act(() => $('.appointment-card-detail').click());
    const detail = $<HTMLDialogElement>('.appointment-detail-dialog');
    const editBtn = [...detail.querySelectorAll('button')].find(button => button.textContent === 'Editar consulta')!;
    await act(() => editBtn.click());
    const editForm = $<HTMLFormElement>('#appointment-form');
    const [, editOrderInput] = [...editForm.querySelectorAll<HTMLInputElement>('input[type="file"]')];

    await act(() => {
        uploadFiles(editOrderInput!, [new File(['%PDF-1.7\norden-2'], 'otra-orden.pdf', {type: 'application/pdf'})]);
    });
    expect(
        editForm.querySelector<HTMLInputElement>('input[aria-label="Nombre del archivo: 2026-06-12 Pérez Orden 2.pdf"]')?.value,
    ).toBe('2026-06-12 Pérez Orden 2');

    await act(() => editForm.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));

    latest = (await driveAppointmentRepo.list()).find(item => item.id === stored.id)!;
    expect(latest.attachments?.map(item => item.name)).toContain('2026-06-12 Pérez Orden 2.pdf');

    // Re-open, mark Orden 1 for removal, and upload a replacement: should reuse Orden 1.
    await act(() => editBtn.click());
    const replaceForm = $<HTMLFormElement>('#appointment-form');
    const removeOrden1 = $<HTMLButtonElement>('button[aria-label="Quitar 2026-06-12 Pérez Orden 1.pdf"]', replaceForm);
    const [, replaceOrderInput] = [...replaceForm.querySelectorAll<HTMLInputElement>('input[type="file"]')];
    const originalOrder = latest.attachments?.find(item => item.name === '2026-06-12 Pérez Orden 1.pdf');

    await act(() => removeOrden1.click());
    expect(replaceForm.textContent).toContain('Se quitará al guardar');
    expect(new FormData(replaceForm).getAll('removeAttachmentId')).toEqual([originalOrder?.id]);
    expect((await driveAppointmentRepo.list()).find(item => item.id === stored.id)?.attachments).toContainEqual(originalOrder);

    const undo = $<HTMLButtonElement>('button[aria-label="Deshacer la quita de 2026-06-12 Pérez Orden 1.pdf"]', replaceForm);
    await act(() => undo.click());
    expect(replaceForm.textContent).not.toContain('Se quitará al guardar');
    expect(new FormData(replaceForm).getAll('removeAttachmentId')).toEqual([]);

    await act(() => removeOrden1.click());
    await act(() => {
        uploadFiles(replaceOrderInput!, [new File(['%PDF-1.7\nreemplazo'], 'reemplazo.pdf', {type: 'application/pdf'})]);
    });
    expect(
        replaceForm.querySelector<HTMLInputElement>('input[aria-label="Nombre del archivo: 2026-06-12 Pérez Orden 1.pdf"]')?.value,
    ).toBe('2026-06-12 Pérez Orden 1');
    await act(() => replaceForm.requestSubmit());
    await vi.waitFor(() => expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false));
    latest = (await driveAppointmentRepo.list()).find(item => item.id === stored.id)!;
    expect(latest.attachments?.some(item => item.id === originalOrder?.id)).toBe(false);
    expect(latest.attachments?.map(item => item.name)).toContain('2026-06-12 Pérez Orden 1.pdf');
});
