import {driveAuth} from '@data';
import {PreferencesDialog, DriveSessionNotice} from '@presentation/components/PreferencesDialog';
import {ThemeToggle} from '@presentation/components/ThemeToggle';
import {defaultPreferences, preferences, setPreferences} from '@presentation/state/preferencesStore';
import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';

const root = document.createElement('div');

afterEach(async () => {
    await act(() => render(null, root));
    root.remove();
    preferences.value = defaultPreferences;
    localStorage.clear();
});

it('saves the initial view, page size, time zone, automatic theme and consultation mode', async () => {
    const close = vi.fn();
    const scheme = new EventTarget();
    Object.assign(scheme, {matches: true});
    vi.mocked(window.matchMedia).mockReturnValue(scheme as MediaQueryList);
    document.body.append(root);
    await act(() => render(h('div', {}, h(ThemeToggle, {}), h(PreferencesDialog, {open: true, onClose: close})), root));
    const form = root.querySelector('form')!;
    (form.elements.namedItem('theme') as HTMLSelectElement).value = 'system';
    (form.elements.namedItem('initialView') as HTMLSelectElement).value = 'turnos';
    (form.elements.namedItem('pageSize') as HTMLSelectElement).value = '100';
    (form.elements.namedItem('timeZone') as HTMLInputElement).value = 'America/Santiago';
    (form.elements.namedItem('consultationMode') as HTMLInputElement).checked = true;
    (form.elements.namedItem('geminiApiKey') as HTMLInputElement).value = '  AIzaTestKey  ';
    await act(() => form.requestSubmit());
    expect(close).toHaveBeenCalledOnce();
    expect(preferences.value).toEqual({
        theme: 'system', initialView: 'turnos', pageSize: 100, timeZone: 'America/Santiago', consultationMode: true,
        geminiApiKey: 'AIzaTestKey',
    });
    expect(JSON.parse(localStorage.getItem('mis-estudios-preferences')!)).toEqual(preferences.value);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.consultationMode).toBe('true');

    const event = new Event('change');
    Object.assign(event, {matches: false});
    await act(() => { scheme.dispatchEvent(event); });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(preferences.value.theme).toBe('system');
    await act(() => setPreferences({theme: 'dark'}));
    expect(document.documentElement.dataset.theme).toBe('dark');
});

it('identifies the verified account and reports that its Drive session will expire', async () => {
    vi.spyOn(driveAuth, 'cachedAccountId').mockReturnValue('account-one');
    vi.spyOn(driveAuth, 'sessionExpiresAt').mockReturnValue(Date.now() + 3 * 60_000);
    document.body.append(root);
    await act(() => render(h('div', {}, h(PreferencesDialog, {open: true, onClose: vi.fn()}), h(DriveSessionNotice, {signedIn: true, onReconnect: vi.fn()})), root));
    expect(root.querySelector('dialog')?.textContent).toContain('account-one');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('vence');
});
