import {act} from 'preact/test-utils';
import {expect, it, vi} from 'vitest';
import {driveAuth, DriveSessionError, driveStudyRepo} from '@data';
import type * as PdfAnalysis from '@data/pdf-analysis';
import {gis} from './fake-google';
import {$, choose, mountPage, typeInto} from './page';

vi.mock('@data/pdf-analysis', async (importOriginal) => ({
    ...await importOriginal<typeof PdfAnalysis>(),
    analyzePdf: async () => ({date: '2024-03-18', types: ['Ecografía'], doctor: 'Dra. Pérez'}),
}));

it('reviews camera suggestions and saves the original image as a study', async () => {
    await mountPage();
    const photoBytes = new Uint8Array([255, 216, 255, 224]);
    const photo = new File([photoBytes], 'informe.jpg', {type: 'image/jpeg'});

    act(() => $('button[data-add]').click());
    const camera = $<HTMLInputElement>('#editor input[name="camera-report"]');
    expect(camera?.getAttribute('capture')).toBe('environment');
    act(() => choose(camera.name, photo));

    await vi.waitFor(() => expect($('[data-accept-suggestion="date"]')).not.toBeNull());
    expect($<HTMLInputElement>('#editor-date-field').value).toBe('');
    act(() => {
        typeInto('#editor-title-field', 'Informe fotografiado');
        $('[data-accept-suggestion="date"]').click();
        $('[data-accept-suggestion="types"]').click();
    });
    await act(async () => {
        $('#editor-form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    await vi.waitFor(() => expect($<HTMLDialogElement>('#editor').open).toBe(false));
    const stored = (await driveStudyRepo.list({force: true})).find((item) => item.title === 'Informe fotografiado');
    expect(stored).toMatchObject({
        date: '2024-03-18', types: ['Ecografía'], doctor: '', hasPdf: false,
        attachmentMime: 'image/jpeg', reportName: 'informe.jpg',
    });
    const storedPhoto = await driveStudyRepo.getDocumentFile(stored!.driveFileId);
    expect(storedPhoto.type).toBe('image/jpeg');
    expect(new Uint8Array(await storedPhoto.arrayBuffer())).toEqual(photoBytes);

    act(() => $('button[data-add]').click());
    expect($('[aria-label="Sugerencias de lectura"]')).toBeNull();
});

it('waits until save to request Drive reconnection and keeps the study draft', async () => {
    await mountPage();
    const title = $<HTMLInputElement>('#editor-title-field');
    const reconnect = $<HTMLButtonElement>('#editor .reconnect');
    const photo = new File([new Uint8Array([255, 216, 255, 224])], 'borrador.jpg', {type: 'image/jpeg'});
    act(() => {
        $('button[data-add]').click();
        choose('camera-report', photo);
    });
    await vi.waitFor(() => expect($('[data-accept-suggestion="date"]')).not.toBeNull());
    act(() => {
        $('[data-accept-suggestion="date"]').click();
        $('[data-accept-suggestion="types"]').click();
    });

    await act(async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValueOnce(driveAuth.sessionExpiresAt()!);
        try {
            await expect(driveAuth.getAccessToken()).rejects.toBeInstanceOf(DriveSessionError);
        } finally {
            now.mockRestore();
        }
    });
    expect($<HTMLDialogElement>('#editor').open).toBe(true);
    expect(reconnect.hidden).toBe(true);
    expect(title.matches(':disabled')).toBe(false);
    act(() => typeInto('#editor-title-field', 'Borrador con foto'));

    const submit = () => $<HTMLButtonElement>('#save').click();
    await act(submit);
    await vi.waitFor(() => expect(reconnect.hidden).toBe(false));
    expect($('#selected-report').textContent).toContain('borrador.jpg');
    expect(gis.authorizations).toBe(1);

    await act(async () => reconnect.click());
    await vi.waitFor(() => expect(reconnect.hidden).toBe(true));
    expect(title.value).toBe('Borrador con foto');
    expect(gis.authorizations).toBe(2);

    await act(submit);
    await vi.waitFor(() => expect($<HTMLDialogElement>('#editor').open).toBe(false));
    const stored = (await driveStudyRepo.list({force: true})).find(item => item.title === 'Borrador con foto');
    expect(stored?.reportName).toBe('borrador.jpg');
});
