import {act} from 'preact/test-utils';
import {expect, it, vi} from 'vitest';
import {driveAuth} from '@data';
import {appointments, directoriesReady, healthProfile, isLocalDemo, studies} from '@presentation/state/store';
import {$, mountPage} from './page';

it('shows linked sample records in local mode and resets them when starting a fresh session', async () => {
    await mountPage({signIn: false});
    await act(() => $('#enter-demo').click());
    await vi.waitFor(() => expect($('#library').hidden).toBe(false));

    const sampleViews = [
        ['turnos', 'Dra. Emilia Torres'],
        ['portales', 'Laboratorio Central'],
        ['operaciones', 'Cirugía de rodilla'],
        ['episodios', 'Molestia de rodilla'],
        ['laboratorio', 'Glucemia'],
        ['historia', 'Cirugía de rodilla'],
    ] as const;
    for (const [view, sample] of sampleViews) {
        await act(() => $(`#nav-${view}`).click());
        await vi.waitFor(() => expect($('#library').textContent).toContain(sample));
    }
    await act(() => $('#nav-perfil').click());
    expect($<HTMLInputElement>('input[name=fullName]').value).toBe('Lucía Martínez (demo)');
    expect(appointments.value.some(item => item.status === 'scheduled' && item.date > new Date().toISOString().slice(0, 10))).toBe(true);

    await act(() => {
        appointments.value = [];
        $('#signout').click();
    });
    expect(healthProfile.value).toBeNull();
    await act(() => $('#enter-demo').click());
    expect(appointments.value.length).toBeGreaterThan(1);

    await act(async () => { await driveAuth.signIn(); });
    await vi.waitFor(() => expect(directoriesReady.value).toBe(true));
    expect(isLocalDemo.value).toBe(false);
    expect(appointments.value).toEqual([]);
    expect(studies.value.some(item => item.id.startsWith('demo-'))).toBe(false);
    await act(async () => { await driveAuth.signOut(); });
});
