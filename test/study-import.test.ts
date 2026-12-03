import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, expect, it, vi} from 'vitest';
import {driveAuth, driveStudyRepo} from '@data';
import * as analysis from '@data/pdf-analysis';
import {readImportBatch, replaceImportBatch, type ImportRow} from '@data/import-batch-repository';
import type {Study} from '@domain/models';
import {StudyImportDialog} from '@presentation/components/StudyImportDialog';

const root = document.createElement('div');
afterEach(() => {
    render(null, root);
    root.remove();
    vi.restoreAllMocks();
});

it('rejects a stale tab without overwriting or discarding a newer local batch', async () => {
    const file = new File(['%PDF-test'], 'prueba.pdf', {type: 'application/pdf'});
    const row: ImportRow = {
        key: 'local-study', file, status: 'ready', message: '', selected: true, duplicateConfirmed: '',
        draft: {
            title: 'Primera versión',
            date: '2020-01-01',
            types: ['Otro'],
            doctor: '',
            portal: '',
            viewer: '',
            reportName: file.name,
            file
        },
    };
    const account = 'batch-race-account';
    const first = await replaceImportBatch(account, null, [row]);
    const next = {...row, draft: {...row.draft, title: 'Versión actual'}};
    await replaceImportBatch(account, first.revision, [next]);
    await expect(replaceImportBatch(account, first.revision, [])).rejects.toThrow('otra pestaña');
    expect((await readImportBatch(account)).rows[0]?.draft.title).toBe('Versión actual');
});

it('restores an opted-in batch and retries an uncertain upload with the retained ID', async () => {
    document.body.append(root);
    let account = 'batch-retention-account';
    vi.spyOn(driveAuth, 'cachedAccountId').mockImplementation(() => account);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('verified-token');
    vi.spyOn(analysis, 'validateDocument').mockResolvedValue('application/pdf');
    vi.spyOn(analysis, 'analyzePdf').mockResolvedValue({date: '2020-01-01', types: ['Laboratorio']});
    const reserve = vi.spyOn(driveStudyRepo, 'reserveId').mockResolvedValue('retained-id');
    const save = vi.spyOn(driveStudyRepo, 'save').mockRejectedValueOnce(new Error('lost response'))
        .mockImplementation(async draft => ({
            ...draft,
            id: draft.id!,
            driveFileId: draft.id!,
            driveModifiedTime: '',
            revision: '1',
            hasPdf: true
        }));
    const original = new File(['%PDF-synthetic'], 'histórico.pdf', {type: 'application/pdf'});
    const onSaved = vi.fn();
    let studies: Study[] = [];
    const mount = () => act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies, onSaved}), root));
    const unmount = () => act(() => render(null, root));
    const button = (name: string) => Array.from(root.querySelectorAll('button')).find(element => element.textContent?.trim() === name);
    await mount();
    const input = root.querySelector('input[type=file]')!;
    Object.defineProperty(input, 'files', {value: [original]});
    await act(() => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('1 estudio listo'));
    expect(button('Conservar borrador')).toBeDefined();
    await act(() => button('Conservar borrador')?.click());
    await vi.waitFor(() => expect(root.textContent).toContain('Borrador conservado en este dispositivo.'));
    await act(() => button('Guardar selección')?.click());
    await vi.waitFor(() => expect(root.textContent).toContain('No se pudo confirmar el guardado.'));
    await unmount();
    account = 'different-account';
    await mount();
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('input[type=file]')?.disabled).toBe(false));
    expect(root.textContent).not.toContain('histórico.pdf');
    await unmount();
    account = 'batch-retention-account';
    await mount();
    await vi.waitFor(() => expect(root.textContent).toContain('histórico.pdf'));
    expect(root.textContent).toContain('Guardado sin confirmar');
    await act(() => button('Reintentar guardado')?.click());
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[1]?.[0].id).toBe('retained-id');
    expect(await save.mock.calls[1]?.[0].file?.text()).toBe('%PDF-synthetic');
    studies = [onSaved.mock.calls[0]![0]];
    await vi.waitFor(() => expect(root.textContent).toContain('Borrar huellas de importación'));
    await unmount();
    await mount();
    const renamed = root.querySelector('input[type=file]')!;
    Object.defineProperty(renamed, 'files', {value: [new File(['%PDF-synthetic'], 'otro-nombre.pdf', {type: 'application/pdf'})]});
    await act(() => {
        renamed.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('El archivo coincide con un informe importado: histórico.'));
    expect((button('Guardar selección') as HTMLButtonElement).disabled).toBe(true);
    await act(() => button('Borrar huellas de importación')?.click());
    await vi.waitFor(() => expect(root.textContent).toContain('1 estudio listo'));
});

it('saves a ready study and leaves a study without a date pending', async () => {
    document.body.append(root);
    vi.spyOn(driveAuth, 'cachedAccountId').mockReturnValue('account');
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    vi.spyOn(analysis, 'validateDocument').mockResolvedValue('application/pdf');
    vi.spyOn(analysis, 'analyzePdf').mockImplementation(async file => ({types: ['Laboratorio'], ...(file.name === 'uno.pdf' ? {date: '2020-01-01'} : {})}));
    vi.spyOn(driveStudyRepo, 'reserveId').mockResolvedValue('reserved');
    const save = vi.spyOn(driveStudyRepo, 'save').mockImplementation(async draft => ({
        ...draft,
        id: draft.id!,
        driveFileId: draft.id!,
        driveModifiedTime: '',
        revision: '1',
        hasPdf: true
    }));
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_algorithm, data) => data as ArrayBuffer);
    const first = new File(['a'], 'uno.pdf', {type: 'application/pdf'});
    const second = new File(['b'], 'dos.pdf', {type: 'application/pdf'});
    Object.defineProperty(first, 'arrayBuffer', {value: async () => new Uint8Array([1]).buffer});
    Object.defineProperty(second, 'arrayBuffer', {value: async () => new Uint8Array([2]).buffer});
    const onSaved = vi.fn();
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [], onSaved}), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {configurable: true, value: [first, second]});
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Ingresá una fecha válida'));
    expect(root.querySelectorAll('input[type=date]')).toHaveLength(0);
    const pending = root.querySelector('section[aria-label="dos.pdf"]')!;
    const review = pending.querySelector<HTMLButtonElement>('button[aria-expanded=false]')!;
    await act(() => {
        review.click();
    });
    expect(pending.querySelector('input[type=date]')).not.toBeNull();
    await vi.waitFor(() => expect(root.textContent).toContain('1 estudio listo para guardar'));
    const button = [...root.querySelectorAll('button')].find(element => element.textContent === 'Guardar selección')!;
    await act(async () => {
        button.click();
    });
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({title: 'uno', date: '2020-01-01'}), 'token');
    expect(root.textContent).toContain('1 estudio guardado. 1 estudio pendiente.');
    expect(root.textContent).toContain('dos.pdf');
    const saved = save.mock.results[0]!.value;
    const savedStudy = await saved;
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [savedStudy], onSaved}), root));
    expect(root.textContent).not.toContain('Posible duplicado de uno');
});

it('retries an uncertain save using the same ID and unchanged draft', async () => {
    document.body.append(root);
    vi.spyOn(driveAuth, 'cachedAccountId').mockReturnValue('account');
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    vi.spyOn(analysis, 'validateDocument').mockResolvedValue('application/pdf');
    vi.spyOn(analysis, 'analyzePdf').mockResolvedValue({date: '2020-01-01', types: ['Laboratorio']});
    const reserve = vi.spyOn(driveStudyRepo, 'reserveId').mockResolvedValue('reserved');
    const save = vi.spyOn(driveStudyRepo, 'save').mockRejectedValueOnce(new Error('response lost')).mockImplementation(async draft => ({
        ...draft,
        id: draft.id!,
        driveFileId: draft.id!,
        driveModifiedTime: '',
        revision: '1',
        hasPdf: true
    }));
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_algorithm, data) => data as ArrayBuffer);
    const file = new File(['a'], 'uno.pdf', {type: 'application/pdf'});
    Object.defineProperty(file, 'arrayBuffer', {value: async () => new Uint8Array([1]).buffer});
    const onSaved = vi.fn();
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [], onSaved}), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {configurable: true, value: [file]});
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('1 estudio listo'));
    const button = [...root.querySelectorAll('button')].find(element => element.textContent === 'Guardar selección')!;
    await act(async () => {
        button.click();
    });
    await vi.waitFor(() => expect(root.textContent).toContain('No se pudo confirmar el guardado'));
    await act(async () => {
        button.click();
    });
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(root.textContent).toContain('Se guardó el estudio correctamente.');
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]?.[0]).toEqual(save.mock.calls[1]?.[0]);
});

it('does not expose a late save to a different account', async () => {
    document.body.append(root);
    let account = 'account';
    vi.spyOn(driveAuth, 'cachedAccountId').mockImplementation(() => account);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    vi.spyOn(analysis, 'validateDocument').mockResolvedValue('application/pdf');
    vi.spyOn(analysis, 'analyzePdf').mockResolvedValue({date: '2020-01-01', types: ['Laboratorio']});
    vi.spyOn(driveStudyRepo, 'reserveId').mockResolvedValue('reserved');
    let complete!: (value: Awaited<ReturnType<typeof driveStudyRepo.save>>) => void;
    vi.spyOn(driveStudyRepo, 'save').mockImplementation(draft => new Promise(resolve => {
        complete = () => resolve({
            ...draft,
            id: draft.id!,
            driveFileId: draft.id!,
            driveModifiedTime: '',
            revision: '1',
            hasPdf: true
        });
    }));
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_algorithm, data) => data as ArrayBuffer);
    const file = new File(['a'], 'uno.pdf', {type: 'application/pdf'});
    Object.defineProperty(file, 'arrayBuffer', {value: async () => new Uint8Array([1]).buffer});
    const onSaved = vi.fn();
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [], onSaved}), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {configurable: true, value: [file]});
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('1 estudio listo'));
    const button = [...root.querySelectorAll('button')].find(element => element.textContent === 'Guardar selección')!;
    await act(async () => {
        button.click();
    });
    await vi.waitFor(() => expect(complete).toBeDefined());
    account = 'another-account';
    await act(async () => {
        complete({} as Awaited<ReturnType<typeof driveStudyRepo.save>>);
    });
    expect(onSaved).not.toHaveBeenCalled();
});

it('selects only ready rows and requires confirmation for normalized library matches', async () => {
    document.body.append(root);
    vi.spyOn(driveAuth, 'cachedAccountId').mockReturnValue('account');
    vi.spyOn(analysis, 'validateDocument').mockResolvedValue('application/pdf');
    vi.spyOn(analysis, 'analyzePdf').mockImplementation(async file => ({types: ['Laboratorio'], ...(file.name !== 'incompleto.pdf' ? {date: '2020-01-01'} : {})}));
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_algorithm, data) => data as ArrayBuffer);
    const files = ['eco.pdf', 'igual.pdf', 'incompleto.pdf'].map((name, index) => {
        const file = new File(['data'], name, {type: 'application/pdf'});
        Object.defineProperty(file, 'arrayBuffer', {value: async () => new Uint8Array([index === 1 ? 1 : index + 1]).buffer});
        return file;
    });
    const existing = {
        id: 'existing',
        driveFileId: 'existing',
        title: ' ÉCO ',
        date: '2020-01-01',
        types: ['Laboratorio'],
        doctor: '',
        portal: '',
        viewer: '',
        reportName: 'otro.pdf',
        hasPdf: true,
        driveModifiedTime: '',
        revision: '1'
    };
    await act(() => render(h(StudyImportDialog, {
        open: true,
        onClose: vi.fn(),
        studies: [existing],
        onSaved: vi.fn()
    }), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {configurable: true, value: files});
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Archivo idéntico'));
    expect(root.textContent).toContain('Posible duplicado de');
    const review = root.querySelector<HTMLButtonElement>('button[aria-label="Revisar eco.pdf"]')!;
    await act(() => {
        review.click();
    });
    const confirmation = [...root.querySelectorAll('label')].find(label => label.textContent?.includes('Es otro estudio'))!.querySelector('input')!;
    await act(() => {
        confirmation.click();
    });
    const select = [...root.querySelectorAll('button')].find(button => button.textContent === 'Seleccionar estudios listos')!;
    await act(() => {
        select.click();
    });
    const selections = [...root.querySelectorAll<HTMLInputElement>('input[aria-label^="Seleccionar "]')];
    expect(selections.filter(input => input.checked).map(input => input.getAttribute('aria-label'))).toEqual(['Seleccionar eco.pdf']);
});

it('hides a batch on disconnect and restores it only for the same account', async () => {
    document.body.append(root);
    let notify!: (signedIn: boolean) => void;
    let account = 'account';
    vi.spyOn(driveAuth, 'onAuthChange').mockImplementation(callback => {
        notify = callback;
        return () => {
        };
    });
    vi.spyOn(driveAuth, 'cachedAccountId').mockImplementation(() => account);
    vi.spyOn(driveAuth, 'getAccountId').mockImplementation(async () => account);
    vi.spyOn(analysis, 'validateDocument').mockResolvedValue('application/pdf');
    vi.spyOn(analysis, 'analyzePdf').mockResolvedValue({date: '2020-01-01', types: ['Laboratorio']});
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_algorithm, data) => data as ArrayBuffer);
    const file = new File(['a'], 'privado.pdf', {type: 'application/pdf'});
    Object.defineProperty(file, 'arrayBuffer', {value: async () => new Uint8Array([1]).buffer});
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [], onSaved: vi.fn()}), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {configurable: true, value: [file]});
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('1 estudio listo'));
    await act(() => notify(false));
    expect(root.textContent).not.toContain('privado.pdf');
    await act(async () => {
        notify(true);
    });
    await vi.waitFor(() => expect(root.textContent).toContain('privado.pdf'));
    await act(() => notify(false));
    account = 'other';
    await act(async () => {
        notify(true);
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Arrastrá tus PDF o imágenes acá'));
    expect(root.textContent).not.toContain('privado.pdf');
});

it('allows removing an invalid PDF without removing the other rows', async () => {
    document.body.append(root);
    vi.spyOn(driveAuth, 'cachedAccountId').mockReturnValue('account');
    vi.spyOn(analysis, 'validateDocument').mockImplementation(async file => {
        if (file instanceof File && file.name === 'invalido.pdf') throw new Error('Elegí un archivo PDF, JPEG o PNG válido.');
        return 'application/pdf';
    });
    vi.spyOn(analysis, 'analyzePdf').mockResolvedValue({date: '2020-01-01', types: ['Laboratorio']});
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_algorithm, data) => data as ArrayBuffer);
    const good = new File(['a'], 'valido.pdf', {type: 'application/pdf'});
    Object.defineProperty(good, 'arrayBuffer', {value: async () => new Uint8Array([1]).buffer});
    const invalid = new File(['x'], 'invalido.pdf', {type: 'application/pdf'});
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [], onSaved: vi.fn()}), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {configurable: true, value: [good, invalid]});
    await act(async () => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Elegí un archivo PDF, JPEG o PNG válido.'));
    const remove = root.querySelector<HTMLButtonElement>('button[aria-label="Quitar invalido.pdf"]')!;
    await act(() => {
        remove.click();
    });
    expect(root.textContent).not.toContain('invalido.pdf');
    expect(root.textContent).toContain('valido.pdf');
    expect(root.textContent).toContain('1 estudio listo para guardar');
});

it('takes JPEG and PNG through the same analysis and review flow', async () => {
    document.body.append(root);
    vi.spyOn(driveAuth, 'cachedAccountId').mockReturnValue('account');
    const analyze = vi.spyOn(analysis, 'analyzePdf').mockResolvedValue({
        date: '2020-01-01', types: ['Laboratorio'], portal: 'Institución de prueba',
    });
    const jpeg = new File([new Uint8Array([255, 216, 255, 224])], 'informe.jpg');
    const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'informe.png');
    await act(() => render(h(StudyImportDialog, {open: true, onClose: vi.fn(), studies: [], onSaved: vi.fn()}), root));
    const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', {value: [jpeg, png]});
    await act(() => {
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('2 estudios listos para guardar'));
    expect(analyze.mock.calls.map(([file]) => [file.name, file.type])).toEqual([
        ['informe.jpg', 'image/jpeg'], ['informe.png', 'image/png'],
    ]);
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Revisar informe.png"]')!.click());
    expect(root.querySelector<HTMLInputElement>('input[name=portal]')?.value).toBe('Institución de prueba');
});
