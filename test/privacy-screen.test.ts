import {expect, it} from 'vitest';
import {act} from 'preact/test-utils';
import {setExporting, setEditorOpen} from '@presentation/state/store';
import {privacyScreen} from '@presentation/state/privacyScreen';
import {mountPage} from './page';

it('hides the archive and external dialogs while privacy is active', async () => {
    await mountPage();
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="Ocultar contenido privado"]')!.click());
    expect(privacyScreen.value).toBe(true);
    expect(document.querySelector('#main')).toBeNull();
    expect(document.querySelector('.sidebar-nav')).toBeNull();
    await act(() => {
        setExporting(true);
        setEditorOpen(true);
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'k', ctrlKey: true, bubbles: true}));
        document.dispatchEvent(new KeyboardEvent('keydown', {key: 'n', bubbles: true}));
    });
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(document.querySelector('#open-command-palette')).toBeNull();
    await act(() => {
        setExporting(false);
        setEditorOpen(false);
        [...document.querySelectorAll<HTMLButtonElement>('button')]
            .find(button => button.textContent?.trim() === 'Mostrar contenido')!.click();
    });
    expect(privacyScreen.value).toBe(false);
    expect(document.querySelector('#main')).toBeTruthy();
});
