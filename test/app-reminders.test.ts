import {selectAppointmentTab} from './appointment-view-helpers';
import {render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
import {driveAuth} from '@data';
import {fakeCalendarEvents, fakeCalendars} from './fake-calendar';
import {$, mountPage} from './page';

afterEach(async () => {
    const app = document.getElementById('app');
    if (app) await act(() => render(null, app));
    await driveAuth.signOut();
});

async function saveReminder(date: string, time: string, professional?: string) {
    const form = $<HTMLFormElement>('#reminder-form');
    $<HTMLInputElement>('[name=date]', form).value = date;
    $<HTMLInputElement>('[name=time]', form).value = time;
    if (professional) $<HTMLInputElement>('[name=professional]', form).value = professional;
    await act(() => form.requestSubmit());
    await vi.waitFor(() => expect(document.querySelector('#reminder-form')).toBeNull());
}

it('schedules a private phone notification, updates it in place, and removes it when the appointment is saved', async () => {
    await mountPage();
    await act(() => $('#nav-turnos').click());
    await act(() => $('#new-booking-reminder').click());
    await saveReminder('2090-02-10', '09:45', 'Dra. Ejemplo');
    const calendar = fakeCalendars()[0]!;
    expect(calendar.summary).toBe('Turnos');
    const [event] = fakeCalendarEvents(calendar.id);
    expect(event).toMatchObject({
        summary: 'Pendiente en Mis estudios',
        start: {dateTime: '2090-02-10T12:45:00.000Z', timeZone: 'America/Argentina/Buenos_Aires'},
        reminders: {useDefault: false, overrides: [{method: 'popup', minutes: 0}]},
    });
    expect(JSON.stringify(event)).not.toContain('Dra. Ejemplo');

    await act(() => $('#reminders [data-action=reschedule]').click());
    await saveReminder('2090-03-12', '15:00');
    expect(fakeCalendarEvents(calendar.id)).toMatchObject([
        {id: event?.id, start: {dateTime: '2090-03-12T18:00:00.000Z'}},
    ]);

    await act(() => $('#reminders [data-action=book]').click());
    const form = $<HTMLFormElement>('#appointment-form');
    expect($<HTMLInputElement>('[name=professional]', form).value).toBe('Dra. Ejemplo');
    $<HTMLInputElement>('[name=date]', form).value = '2090-04-01';
    $<HTMLInputElement>('[name=time]', form).value = '12:00';
    await act(() => form.requestSubmit());
    await vi.waitFor(() => {
        const events = fakeCalendarEvents(calendar.id);
        expect(events.find(item => item.id === event?.id)?.status).toBe('cancelled');
        expect(events.find(item => item.summary === 'Turno Dra. Ejemplo')?.status).toBe('confirmed');
    });
});

it('keeps a prescription reminder in Drive when Calendar fails and retries its notification', async () => {
    const {http, HttpResponse} = await import('msw');
    const {server} = await import('./server');
    const {driveMedicalEventRepo, driveReminderRepo} = await import('@data');
    const {directoriesReady, medicalEvents} = await import('@presentation/state/store');
    server.use(http.post('https://www.googleapis.com/calendar/v3/calendars/:id/events', () =>
        new HttpResponse(null, {status: 503}),
    ));
    await mountPage();
    await vi.waitFor(() => expect(directoriesReady.value).toBe(true));
    const event = await driveMedicalEventRepo.save({
        kind: 'prescription', date: '2026-12-10', doctor: 'Dra. Receta', notes: '', studyIds: [], documentIds: [],
    });
    await act(() => {
        medicalEvents.value = [event];
        $('#nav-turnos').click();
    });
    await act(() => selectAppointmentTab('Órdenes y recetas'));
    await act(() => $('.event-card button[aria-label^="Configurar aviso"]').click());
    await saveReminder('2090-05-11', '11:30');
    expect((await driveReminderRepo.list())[0]).toMatchObject({
        source: {kind: 'prescription', eventId: event.id}, calendarStatus: 'pending',
    });
    expect($('.event-card').textContent).toContain('Por sincronizar con Google Calendar');
    expect($('#reminders').textContent).not.toContain('Dra. Receta');
    server.resetHandlers();
    await act(() => $('.event-card button[aria-label^="Editar aviso"]').click());
    await act(() => clickByText('#reminder-form', 'Reintentar aviso'));
    await vi.waitFor(() => expect($('.event-card').textContent).not.toContain('Por sincronizar con Google Calendar'));
    expect($('.event-card').textContent).toContain('11:30');
    expect(fakeCalendarEvents(fakeCalendars()[0]!.id)).toHaveLength(1);
    await act(() => clickByText('#reminder-form', 'Quitar aviso'));
    await vi.waitFor(() => expect(fakeCalendarEvents(fakeCalendars()[0]!.id)[0]?.status).toBe('cancelled'));
    expect((await driveReminderRepo.list())[0]).toMatchObject({completed: true, calendarStatus: 'synced'});
});

it('queues an order reminder offline and restores the link when it synchronizes', async () => {
    const {driveAppointmentRepo, driveReminderRepo} = await import('@data');
    const {appointments, directoriesReady} = await import('@presentation/state/store');
    const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {
        request: async (_name: string, callback: () => Promise<unknown>) => callback(),
    }});
    const online = vi.spyOn(navigator, 'onLine', 'get');
    try {
        await mountPage();
        await vi.waitFor(() => expect(directoriesReady.value).toBe(true));
        const appointment = await driveAppointmentRepo.save({
            date: '2026-12-01', time: '11:30', timeZone: 'America/Argentina/Buenos_Aires',
            status: 'completed', professional: 'Profesional de prueba', notes: '', cost: null, coverage: null,
            newAttachments: [{id: 'order-1', category: 'order',
                file: new File(['%PDF-1.7\norden'], 'orden.pdf', {type: 'application/pdf'})}],
        });
        online.mockReturnValue(false);
        await act(() => {
            appointments.value = [appointment];
            window.dispatchEvent(new Event('offline'));
            $('#nav-turnos').click();
        });
        await act(() => selectAppointmentTab('Órdenes y recetas'));
        await act(() => $('.pending-orders button[aria-label="Configurar aviso para orden.pdf"]').click());
        await saveReminder('2090-02-20', '18:05');
        await vi.waitFor(() => expect($('.pending-orders').textContent).toContain('Guardado en este dispositivo'));
        expect($('#reminders').textContent).not.toContain('orden.pdf');
        expect(fakeCalendars()).toHaveLength(0);
        online.mockReturnValue(true);
        await act(() => { window.dispatchEvent(new Event('online')); });
        await vi.waitFor(async () => {
            expect((await driveReminderRepo.list())[0]).toMatchObject({
                source: {kind: 'order', appointmentId: appointment.id, attachmentId: 'order-1'},
                date: '2090-02-20', time: '18:05', calendarStatus: 'synced',
            });
        });
        expect($('.pending-orders time[datetime="2090-02-20T21:05:00.000Z"]')).toBeTruthy();
        await act(() => selectAppointmentTab('Consultas anteriores'));
        await act(() => $('.appointment-card-detail').click());
        expect($('.appointment-detail-dialog button[aria-label="Editar aviso para orden.pdf"]')).toBeTruthy();
    } finally {
        online.mockRestore();
        if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
        else Reflect.deleteProperty(navigator, 'locks');
    }
});

it.each([true, false])('configures attachment alerts while uploading a consultation (online: %s)', async (connected) => {
    const {driveAppointmentRepo, driveReminderRepo} = await import('@data');
    const {appointments, directoriesReady} = await import('@presentation/state/store');
    const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
    Object.defineProperty(navigator, 'locks', {configurable: true, value: {
        request: async (_name: string, callback: () => Promise<unknown>) => callback(),
    }});
    const online = vi.spyOn(navigator, 'onLine', 'get');
    try {
        await mountPage();
        await vi.waitFor(() => expect(directoriesReady.value).toBe(true));
        const appointment = await driveAppointmentRepo.save({
            date: '2025-12-01', time: '11:30', timeZone: 'America/Argentina/Buenos_Aires',
            status: 'scheduled', professional: 'Profesional de prueba', notes: '', cost: null, coverage: null,
        });
        await act(() => {
            appointments.value = [appointment];
            $('#nav-turnos').click();
        });
        await act(() => $('.appointment-register-btn').click());
        const form = $<HTMLFormElement>('#appointment-form');
        const inputs = form.querySelectorAll<HTMLInputElement>('input[type=file]');
        await act(() => {
            for (const [index, name] of ['receta.pdf', 'orden.pdf'].entries()) {
                const input = inputs[index]!;
                Object.defineProperty(input, 'files', {configurable: true,
                    value: [new File(['%PDF-1.7\nArchivo'], name, {type: 'application/pdf'})]});
                input.dispatchEvent(new Event('change', {bubbles: true}));
            }
        });
        const buttons = form.querySelectorAll<HTMLButtonElement>('button[aria-label^="Configurar aviso"]');
        expect(buttons).toHaveLength(2);
        expect(buttons[0]?.textContent).toBe('');
        expect(buttons[0]?.querySelector('use')?.getAttribute('href')).toBe('#i-calendar-clock');
        await act(() => buttons[0]!.click());
        await saveReminder('2090-05-11', '11:30');
        await act(() => buttons[1]!.click());
        await saveReminder('2090-05-12', '15:05');
        expect(fakeCalendars()).toHaveLength(0);
        expect(form.textContent).toContain('11:30');

        online.mockReturnValue(connected);
        await act(() => form.requestSubmit());
        if (!connected) {
            await vi.waitFor(() => expect(form.textContent).toContain('pendientes de sincronización'));
            expect(fakeCalendars()).toHaveLength(0);
            online.mockReturnValue(true);
            await act(() => { window.dispatchEvent(new Event('online')); });
        }
        await vi.waitFor(async () => {
            expect(await driveReminderRepo.list()).toEqual(expect.arrayContaining([
                expect.objectContaining({source: expect.objectContaining({kind: 'prescription', appointmentId: appointment.id}),
                    date: '2090-05-11', time: '11:30', calendarStatus: 'synced'}),
                expect.objectContaining({source: expect.objectContaining({kind: 'order', appointmentId: appointment.id}),
                    date: '2090-05-12', time: '15:05', calendarStatus: 'synced'}),
            ]));
        });
        const saved = (await driveAppointmentRepo.list()).find(item => item.id === appointment.id);
        expect((await driveReminderRepo.list()).map(item => 'attachmentId' in item.source && item.source.attachmentId).sort())
            .toEqual(saved?.attachments?.map(item => item.id).sort());
    } finally {
        online.mockRestore();
        if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
        else Reflect.deleteProperty(navigator, 'locks');
    }
});

function clickByText(selector: string, label: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>(`${selector} button`)]
        .find(item => item.textContent?.trim() === label);
    if (!button) throw new Error(`No se encontró el botón «${label}».`);
    button.click();
}
