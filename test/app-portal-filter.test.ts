import {act} from 'preact/test-utils';
import {expect, it, vi} from 'vitest';
import {categoryTypes, portals, setStudies, studiesReady, view} from '@presentation/state/store';
import {$, mountPage} from './page';

it('opens the selected portal studies and allows clearing the filter', async () => {
    await mountPage();
    await vi.waitFor(() => expect(studiesReady.value).toBe(true));
    const base = {
        doctor: '',
        viewer: '',
        reportName: '',
        hasPdf: false,
        driveModifiedTime: '',
        revision: '1',
        types: ['Otro']
    };
    await act(() => {
        setStudies([
            {
                ...base,
                id: 'one',
                driveFileId: 'one',
                title: 'Estudio del portal',
                date: '2020-01-01',
                portal: 'CLÍNICA NORTE'
            },
            {
                ...base,
                id: 'two',
                driveFileId: 'two',
                title: 'Estudio de otro portal',
                date: '2020-01-02',
                portal: 'Otra clínica'
            },
        ]);
        portals.value = [{
            id: 'portal',
            name: 'Clinica Norte',
            displayName: 'Portal Norte',
            url: '',
            notes: '',
            revision: '1'
        }];
        categoryTypes.value = ['Mamografía'];
        view.value = 'portales';
    });
    const portalCard = $('.portal-card');
    expect(portalCard.textContent).not.toContain('Sin notas');
    await act(() => portalCard.querySelector<HTMLButtonElement>('.directory-actions-trigger')!.click());
    expect([...portalCard.querySelectorAll('.directory-actions-panel button')].map(b => b.getAttribute('aria-label'))).toEqual([
        'Editar Portal Norte',
        'Eliminar Portal Norte',
    ]);
    await act(() => {
        portalCard.querySelector<HTMLButtonElement>('button[aria-label="Editar Portal Norte"]')!.click();
    });
    expect($<HTMLDialogElement>('#portal-dialog').open).toBe(true);
    const renameBtn = $<HTMLButtonElement>('#portal-dialog button[aria-label="Renombrar / Unificar Portal Norte"]');
    await act(() => renameBtn.click());
    expect($<HTMLDialogElement>('#portal-dialog').open).toBe(false);
    const renameDialog = document.querySelector<HTMLDialogElement>('.catalog-rename-dialog')!;
    expect(renameDialog.open).toBe(true);
    await act(() => renameDialog.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!.click());

    await act(() => {
        portalCard.querySelector<HTMLButtonElement>('button[aria-label="Ver estudios de Portal Norte"]')!.click();
    });
    await vi.waitFor(() => expect($('#library-title').textContent).toContain('Estudios guardados'));
    expect(document.body.textContent).toContain('Estudio del portal');
    expect(document.body.textContent).not.toContain('Estudio de otro portal');
    expect(document.body.textContent).toContain('Clinica Norte');
    await act(() => {
        [...document.querySelectorAll('button')].find(button => button.textContent?.includes('Quitar filtro'))!.click();
    });
    expect(document.body.textContent).toContain('Estudio de otro portal');
});
