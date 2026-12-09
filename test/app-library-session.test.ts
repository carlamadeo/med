import {act} from 'preact/test-utils';
import {expect, it, vi} from 'vitest';
import {driveAuth} from '@data';
import {studiesReady} from '@presentation/state/store';
import {gis} from './fake-google';
import {$, mountPage, typeInto} from './page';

it('clears library search and filters when another account signs in', async () => {
    await mountPage();
    await vi.waitFor(() => expect(studiesReady.value).toBe(true));
    const search = 'input[aria-label="Buscar estudios"]';
    const year = $<HTMLSelectElement>('select[aria-label="Filtrar por año"]');
    const doctor = $<HTMLSelectElement>('select[aria-label="Filtrar por profesional"]');
    const portal = $<HTMLSelectElement>('select[aria-label="Filtrar por institución"]');
    await act(() => {
        typeInto(search, 'Informe privado');
        $('#categories [role="combobox"]')?.click();
        year.value = '2024';
        year.dispatchEvent(new Event('change', {bubbles: true}));
        doctor.value = 'Dra. Ana Pérez';
        doctor.dispatchEvent(new Event('change', {bubbles: true}));
        portal.value = 'Hospital Central';
        portal.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await act(() => {
        $('#categories [role="option"]:not(.combobox-search-wrapper)')?.click();
    });

    await act(async () => {
        await driveAuth.signOut();
    });
    await vi.waitFor(() => expect($('#library').hidden).toBe(true));
    gis.tokenResponse.access_token = 'other-account-token';
    await act(async () => {
        await driveAuth.signIn();
    });
    await vi.waitFor(() => expect($('#library').hidden).toBe(false));
    await vi.waitFor(() => expect(studiesReady.value).toBe(true));

    expect($<HTMLInputElement>(search).value).toBe('');
    expect($<HTMLSelectElement>('select[aria-label="Filtrar por año"]').value).toBe('');
    expect($<HTMLSelectElement>('select[aria-label="Filtrar por profesional"]').value).toBe('');
    expect($<HTMLSelectElement>('select[aria-label="Filtrar por institución"]').value).toBe('');
    expect(document.querySelector('#categories .combobox-tag')).toBeNull();
});
