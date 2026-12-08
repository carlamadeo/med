import {act} from 'preact/test-utils';
import {expect, it, vi} from 'vitest';
import {driveAuth} from '@data';
import {gis} from './fake-google';
import {mountPage} from './page';

it('permite volver a conectar desde el aviso de sesión vencida', async () => {
    const originalNow = Date.now();
    const expiry = vi.spyOn(driveAuth, 'sessionExpiresAt').mockReturnValue(originalNow - 1);
    await mountPage();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(originalNow + 4_000_000);
    const button = document.querySelector<HTMLButtonElement>('.drive-session-notice button');
    expect(button?.textContent).toContain('Volvé a conectar');
    await act(async () => button?.click());
    await vi.waitFor(() => expect(gis.authorizations).toBe(2));
    clock.mockRestore();
    expiry.mockRestore();
});
