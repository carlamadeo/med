import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {ShareDialog} from '@presentation/components/ShareDialog';
import {
    isSourceUnavailable,
    setSharingStudyId,
    setSharingStudyIds,
    setStudies,
    unavailableSources
} from '@presentation/state/store';
import {DriveError, driveAuth, driveStudyRepo} from '@data';
import {mockAttachmentMetadata} from './mock-attachment-metadata';

const root = document.createElement('div');
beforeEach(() => {
    mockAttachmentMetadata();
});
afterEach(() => {
    render(null, root);
    root.remove();
    setSharingStudyId(null);
    setStudies([]);
    unavailableSources.value = new Set();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('opens printing from single-study sharing only when the study has an attachment', async () => {
    const base = {
        date: '2024-01-01', types: ['Otro'], doctor: '', portal: '', reportName: '',
        driveModifiedTime: '', revision: '1', viewer: 'https://example.org'
    };
    const attached = {...base, id: 'pdf', driveFileId: 'pdf', title: 'Informe', hasPdf: true};
    setStudies([attached, {...base, id: 'link', driveFileId: 'link', title: 'Visor', hasPdf: false}]);
    const onPrint = vi.fn(() => expect(root.querySelector('dialog[open]')).toBeNull());
    const print = () => [...root.querySelectorAll('button')].find(button => button.textContent === 'Imprimir archivo');
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, onPrint, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('link');
    });
    expect(print()).toBeUndefined();
    expect(root.querySelector('#share-confirm')).not.toBeNull();
    await act(() => setSharingStudyIds(['pdf', 'link']));
    expect(print()).toBeUndefined();
    await act(() => setSharingStudyId('pdf'));
    await act(() => print()!.click());
    expect(onPrint).toHaveBeenCalledWith(attached);
});

it('keeps the report printable after a temporary download failure and marks missing files unavailable', async () => {
    const base = {
        date: '2024-01-01', types: ['Otro'], doctor: '', portal: '', reportName: 'informe.pdf',
        driveModifiedTime: '', revision: '1', viewer: '', hasPdf: true
    };
    setStudies([
        {...base, id: 'report', driveFileId: 'report', title: 'Informe'},
    ]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    const download = vi.spyOn(driveStudyRepo, 'getDocumentFile')
        .mockRejectedValueOnce(new DriveError(503))
        .mockRejectedValueOnce(new DriveError(404));
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, onPrint: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('report');
    });
    const submit = () => act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await submit();
    await vi.waitFor(() => expect(root.querySelector('#share-error')?.textContent).toContain('No se pudo descargar'));
    expect(isSourceUnavailable('report')).toBe(false);
    expect(root.textContent).toContain('Imprimir archivo');

    await submit();
    await vi.waitFor(() => expect(isSourceUnavailable('report')).toBe(true));
    expect(download).toHaveBeenCalledTimes(2);
});

it('shares the viewer link directly when the study has no attachment', async () => {
    const base = {
        date: '2024-01-01',
        types: ['Otro'],
        doctor: '',
        portal: '',
        reportName: '',
        driveModifiedTime: '',
        revision: '1'
    };
    setStudies([
        {
            ...base,
            id: 'one',
            driveFileId: 'one',
            title: 'Estudio',
            hasPdf: false,
            viewer: 'https://example.org',
        },
    ]);
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {configurable: true, value: share});
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('one');
    });
    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    expect(share).toHaveBeenCalledExactlyOnceWith({url: 'https://example.org'});
});

it.each([
    {viewer: '', supportsMixed: true, clipboard: 'available'},
    {viewer: 'https://visor.test/1', supportsMixed: true, clipboard: 'available'},
    {viewer: 'https://visor.test/1', supportsMixed: false, clipboard: 'available'},
    {viewer: 'https://visor.test/1', supportsMixed: false, clipboard: 'denied'},
    {viewer: 'https://visor.test/1', supportsMixed: false, clipboard: 'activation-expired'},
])('prepares the PDF and optional viewer link ($viewer) before sharing (mixed: $supportsMixed, clipboard: $clipboard)', async ({viewer, supportsMixed, clipboard}) => {
    setStudies([{
        id: 'one',
        driveFileId: 'one',
        title: 'Estudio',
        date: '2024-01-01',
        types: ['Otro'],
        doctor: '',
        portal: '',
        viewer,
        reportName: 'informe.pdf',
        hasPdf: true,
        driveModifiedTime: '',
        revision: '1'
    }]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockResolvedValue(new File(['%PDF-prueba'], 'source.pdf', {type: 'application/pdf'}));
    const share = vi.fn().mockResolvedValue(undefined);
    const copy = vi.fn().mockResolvedValue(undefined);
    if (clipboard === 'denied') copy.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    vi.stubGlobal('navigator', Object.create(navigator, {
        share: {value: share},
        canShare: {value: (data: ShareData) => supportsMixed || !data.files?.length || !data.text},
        clipboard: {value: {writeText: copy}},
        userActivation: {value: {isActive: clipboard !== 'activation-expired'}},
    }));
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('one');
    });
    const filenameInput = root.querySelector<HTMLInputElement>('.share-filename-field input')!;
    expect(filenameInput.value).toBe('2024-01-01 Estudio.pdf');
    if (viewer) {
        await act(() => root.querySelectorAll<HTMLInputElement>('.share-options input')[1]!.click());
    }
    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Listo para compartir'));
    expect(share).not.toHaveBeenCalled();
    const shareOnly = root.querySelector<HTMLButtonElement>('#share-files-only');
    if (viewer) {
        expect(shareOnly?.textContent?.trim()).toBe('Compartir informe');
        await act(async () => shareOnly!.click());
        expect(copy).toHaveBeenCalledExactlyOnceWith(viewer);
        if (clipboard !== 'available') {
            expect(share).not.toHaveBeenCalled();
            if (clipboard === 'denied') {
                await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(viewer));
            } else {
                await vi.waitFor(() => expect(root.querySelector('#share-error')?.textContent).toContain('Volvé a tocar'));
            }
            await act(async () => shareOnly!.click());
        }
        await vi.waitFor(() => expect(share).toHaveBeenCalledExactlyOnceWith({files: [expect.any(File)]}));
        expect(copy.mock.invocationCallOrder[0]).toBeLessThan(share.mock.invocationCallOrder[0]!);
        expect(await (share.mock.calls[0]![0].files[0] as File).text()).toBe('%PDF-prueba');
        expect(root.querySelector('dialog[open]')).not.toBeNull();
        if (clipboard === 'available') {
            share.mockClear();
            copy.mockClear();
            await act(async () => shareOnly!.click());
            expect(copy).toHaveBeenCalledExactlyOnceWith(viewer);
            await vi.waitFor(() => expect(share).toHaveBeenCalledExactlyOnceWith({files: [expect.any(File)]}));
        }
        share.mockClear();
    } else {
        expect(shareOnly).toBeNull();
    }
    if (!supportsMixed) {
        expect(root.querySelector('#share-send')).toBeNull();
        return;
    }
    await act(async () => {
        root.querySelector<HTMLButtonElement>('#share-send')!.click();
    });
    expect(share).toHaveBeenCalledOnce();
    const payload = share.mock.calls[0]![0];
    expect(payload.files[0].name).toBe('2024-01-01 Estudio.pdf');
    expect(payload.text).toBe(viewer || undefined);
    expect(payload.url).toBeUndefined();
});

it('requires reviewing the selected version if the study refreshes while the dialog is open', async () => {
    const original = {
        id: 'one', driveFileId: 'one', title: 'Estudio', date: '2024-01-01',
        types: ['Otro'], doctor: '', portal: '', viewer: '', reportName: 'informe.pdf',
        hasPdf: true, driveModifiedTime: '', revision: '1',
    };
    setStudies([original]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    const loadAttachment = vi.spyOn(driveStudyRepo, 'getDocumentFile');
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('one');
    });
    await act(() => setStudies([{...original, revision: '2', reportName: 'otro.pdf'}]));
    await act(() => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect(root.querySelector('#share-error')?.textContent).toContain('cambió en Drive'));
    expect(loadAttachment).not.toHaveBeenCalled();
    expect(root.querySelector('#share-send')).toBeNull();
});

it('can prepare another study after closing while retrieval is in progress', async () => {
    const base = {
        title: 'Estudio', date: '2024-01-01', types: ['Otro'], doctor: '', portal: '',
        viewer: '', hasPdf: true, driveModifiedTime: '', revision: '1',
    };
    setStudies([
        {...base, id: 'one', driveFileId: 'one', title: 'Estudio uno', reportName: 'uno.pdf'},
        {...base, id: 'two', driveFileId: 'two', title: 'Estudio dos', reportName: 'dos.pdf'},
    ]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    const pdf = new File(['%PDF-prueba'], 'archivo.pdf', {type: 'application/pdf'});
    const delayed = Promise.withResolvers<File>();
    const retrieve = async (id: string) => id === 'one' ? delayed.promise : pdf;
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockImplementation(retrieve);
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('one');
    });
    const submit = () => act(() => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await submit();
    await vi.waitFor(() => expect(root.querySelector('#share-confirm')?.textContent).toContain('Preparando'));
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!.click());
    await act(() => setSharingStudyId('two'));
    const confirm = root.querySelector<HTMLButtonElement>('#share-confirm')!;
    expect(confirm.disabled).toBe(false);
    await submit();
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Listo para compartir'));
    expect(root.textContent).toContain('Descargar 2024-01-01 Estudio dos.pdf');
    await act(() => delayed.resolve(pdf));
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Listo para compartir');
    expect(root.textContent).toContain('Descargar 2024-01-01 Estudio dos.pdf');
    expect(root.textContent).not.toContain('Estudio uno');
});

it('shares a photo under its original image format', async () => {
    setStudies([{
        id: 'foto', driveFileId: 'foto', title: 'Informe fotografiado', date: '2024-03-18',
        types: ['Ecografía'], doctor: '', portal: '', viewer: '', reportName: 'informe.png',
        hasPdf: false, attachmentMime: 'image/png', driveModifiedTime: '', revision: '1',
    }]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    const image = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'archivo.png', {type: 'image/png'});
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockResolvedValue(image);
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {configurable: true, value: share});
    Object.defineProperty(navigator, 'canShare', {configurable: true, value: () => true});
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false,
        }), root);
        setSharingStudyId('foto');
    });

    expect(root.querySelector<HTMLButtonElement>('#share-confirm')?.disabled).toBe(false);
    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect(root.textContent).toContain('Listo para compartir'));
    await act(async () => root.querySelector<HTMLButtonElement>('#share-send')!.click());

    const shared = share.mock.calls[0]![0].files[0] as File;
    expect(shared.name).toBe('2024-03-18 Informe fotografiado.png');
    expect(shared.type).toBe('image/png');
    expect(await shared.arrayBuffer()).toEqual(await image.arrayBuffer());
});

it('shares multiple selected studies, lets user toggle each source and deduplicates filenames', async () => {
    const base = {
        date: '2024-03-10',
        types: ['Otro'],
        doctor: '',
        portal: '',
        driveModifiedTime: '',
        revision: '1',
    };
    setStudies([
        {
            ...base,
            id: 'one',
            driveFileId: 'one',
            title: 'Análisis',
            reportName: 'informe.pdf',
            hasPdf: true,
            viewer: 'https://visor.test/1',
        },
        {
            ...base,
            id: 'two',
            driveFileId: 'two',
            title: 'Análisis',
            reportName: 'informe.pdf',
            hasPdf: true,
            viewer: '',
        },
    ]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockImplementation(async (id) =>
        new File([`%PDF-${id}`], `${id}.pdf`, {type: 'application/pdf'}),
    );
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {configurable: true, value: share});
    Object.defineProperty(navigator, 'canShare', {configurable: true, value: () => true});
    document.body.append(root);

    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false,
        }), root);
        setSharingStudyIds(['one', 'two']);
    });

    expect(root.querySelector('#share-title')?.textContent).toBe('Compartir estudios');
    expect(root.querySelector('#share-copy')?.textContent).toBe('2 estudios seleccionados');

    const viewerOne = root.querySelector<HTMLInputElement>('input[data-share-study="one"][data-share-kind="viewer"]')!;
    expect(viewerOne.checked).toBe(false);

    await act(() => {
        viewerOne.click();
    });

    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Listo para compartir'));
    expect(root.querySelector('[role="status"]')?.textContent).not.toContain('https://visor.test/1');
    const downloadLabels = [...root.querySelectorAll('.dialog-scroll-body [aria-label="Descargas individuales"] button')]
        .map((button) => button.textContent);
    expect(downloadLabels).toEqual([
        'Descargar 2024-03-10 Análisis.pdf',
        'Descargar 2024-03-10 Análisis-2.pdf',
    ]);
    expect(root.querySelector('#share-download-zip')).toBeNull();

    await act(async () => root.querySelector<HTMLButtonElement>('#share-send')!.click());

    expect(share).toHaveBeenCalledOnce();
    const payload = share.mock.calls[0]![0];
    expect(payload.text).toBe('https://visor.test/1');
    expect(payload.url).toBeUndefined();
    expect(payload.files.map((file: File) => file.name)).toEqual([
        '2024-03-10 Análisis.pdf',
        '2024-03-10 Análisis-2.pdf',
    ]);
});

it('downloads each prepared file separately when multiple files are selected', async () => {
    const base = {
        date: '2024-03-10',
        types: ['Otro'],
        doctor: '',
        portal: '',
        driveModifiedTime: '',
        revision: '1',
    };
    setStudies([
        {
            ...base,
            id: 'one',
            driveFileId: 'one',
            title: 'Laboratorio',
            reportName: 'uno.pdf',
            hasPdf: true,
            viewer: 'https://visor.test/1',
        },
        {
            ...base,
            id: 'two',
            driveFileId: 'two',
            title: 'Radiografía',
            reportName: 'foto.png',
            hasPdf: false,
            attachmentMime: 'image/png',
            viewer: '',
        },
    ]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    const pdfBytes = '%PDF-uno';
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockImplementation(async (id) =>
        id === 'one'
            ? new File([pdfBytes], 'uno.pdf', {type: 'application/pdf'})
            : new File([pngBytes], 'foto.png', {type: 'image/png'}),
    );
    const createUrl = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:download-test');
    Object.defineProperty(URL, 'createObjectURL', {configurable: true, value: createUrl});
    Object.defineProperty(URL, 'revokeObjectURL', {configurable: true, value: vi.fn()});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    });
    document.body.append(root);

    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false,
        }), root);
        setSharingStudyIds(['one', 'two']);
    });

    await act(() => {
        root.querySelector<HTMLInputElement>('input[data-share-study="one"][data-share-kind="viewer"]')!.click();
    });

    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    await vi.waitFor(() => expect(root.querySelectorAll('[aria-label="Descargas individuales"] button')).toHaveLength(2));
    const downloadButtons = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Descargas individuales"] button')];
    await act(() => downloadButtons.forEach(button => button.click()));
    expect(root.querySelector('#share-download-zip')).toBeNull();
    expect(createUrl).toHaveBeenCalledTimes(2);
    const downloadedFiles = createUrl.mock.calls.map(([file]) => file as File);
    expect(downloadedFiles.map(file => file.name)).toEqual([
        '2024-03-10 Laboratorio.pdf',
        '2024-03-10 Radiografía.png',
    ]);
    expect(await downloadedFiles[0]!.text()).toBe(pdfBytes);
    expect(new Uint8Array(await downloadedFiles[1]!.arrayBuffer())).toEqual(pngBytes);
});

it('combines multiple selected viewer links in ShareData.text and WhatsApp/email links', async () => {
    const base = {
        date: '2024-03-10',
        types: ['Otro'],
        doctor: '',
        portal: '',
        reportName: '',
        hasPdf: false,
        driveModifiedTime: '',
        revision: '1',
    };
    setStudies([
        {...base, id: 'one', driveFileId: 'one', title: 'Estudio A', viewer: 'https://visor.test/1'},
        {...base, id: 'two', driveFileId: 'two', title: 'Estudio B', viewer: 'https://visor.test/2'},
    ]);
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {configurable: true, value: share});
    document.body.append(root);

    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false,
        }), root);
        setSharingStudyIds(['one', 'two']);
    });

    const expectedText = 'Estudio A: https://visor.test/1\nEstudio B: https://visor.test/2';
    const links = [...root.querySelectorAll<HTMLAnchorElement>('.share-links a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
        `https://wa.me/?text=${encodeURIComponent(expectedText)}`,
        `mailto:?body=${encodeURIComponent(expectedText)}`,
    ]);

    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });

    expect(share).toHaveBeenCalledExactlyOnceWith({text: expectedText});
});

it('defaults the share filename to the study attachment name instead of reportName and allows manual override', async () => {
    setStudies([{
        id: 'densito',
        driveFileId: 'densito',
        title: 'Densitometría',
        date: '2026-06-12',
        types: ['Otro'],
        doctor: '',
        portal: '',
        viewer: '',
        reportName: '1_2_3_4_5_6_merged.pdf',
        driveFileName: '2026-06-12 Densitometría.pdf',
        hasPdf: true,
        driveModifiedTime: '',
        revision: '1',
    }]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockImplementation(async () =>
        new File(['%PDF-densito'], '2026-06-12 Densitometría.pdf', {type: 'application/pdf'}),
    );
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {configurable: true, value: share});
    Object.defineProperty(navigator, 'canShare', {configurable: true, value: () => true});
    document.body.append(root);

    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false,
        }), root);
        setSharingStudyId('densito');
    });

    expect(root.textContent).toContain('Informe PDF (2026-06-12 Densitometría.pdf)');
    const input = root.querySelector<HTMLInputElement>('.share-filename-field input')!;
    expect(input.value).toBe('2026-06-12 Densitometría.pdf');

    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Listo para compartir'));
    expect(root.textContent).toContain('Descargar 2026-06-12 Densitometría.pdf');

    await act(() => {
        const back = [...root.querySelectorAll('button')].find((button) => button.textContent === 'Volver')!;
        back.click();
    });
    await act(() => {
        input.value = 'mi-estudio-personalizado';
        input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await act(async () => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect(root.querySelector('#share-send')).not.toBeNull());
    await act(async () => {
        root.querySelector<HTMLButtonElement>('#share-send')!.click();
    });

    expect(share).toHaveBeenCalledOnce();
    expect(share.mock.calls[0]![0].files[0].name).toBe('mi-estudio-personalizado.pdf');
});

it.each([false, true])('offers a report download and link copying when file sharing is unavailable (text sharing: %s)', async (supportsTextSharing) => {
  const viewer = 'https://visor.test/1';
  setStudies([
    {
      id: 'one',
      driveFileId: 'one',
      title: 'Laboratorio',
      date: '2024-03-10',
      types: ['Otro'],
      doctor: '',
      portal: '',
      viewer,
      reportName: 'informe.pdf',
      hasPdf: true,
      driveModifiedTime: '',
      revision: '1',
    },
  ]);
  vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
  vi.spyOn(driveStudyRepo, 'getDocumentFile').mockResolvedValue(
    new File(['%PDF-uno'], 'informe.pdf', { type: 'application/pdf' })
  );
  const copy = vi.fn().mockResolvedValue(undefined);
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, {
      share: { value: supportsTextSharing ? share : undefined },
      // Older implementations may accept mixed content while ignoring the files member.
      canShare: { value: (data: ShareData) => supportsTextSharing && Boolean(data.text || data.url) },
      clipboard: { value: { writeText: copy } },
    })
  );
  const createUrl = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:download-test');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  document.body.append(root);
  await act(() => {
    render(
      h(ShareDialog, { onReconnect: () => {}, error: null, busy: false, sessionLost: false }),
      root
    );
    setSharingStudyId('one');
  });
  await act(() => root.querySelectorAll<HTMLInputElement>('.share-options input')[1]!.click());
  await act(async () => {
    root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(() =>
    expect(root.querySelector('[aria-label="Descargas individuales"] button')).not.toBeNull()
  );
  expect(root.querySelector('#share-download-zip')).toBeNull();
  expect(root.querySelector('#share-send')).toBeNull();
  expect(share).not.toHaveBeenCalled();
  expect(root.querySelector('.share-links a')).toBeNull();
  const copyButton = [...root.querySelectorAll('button')].find(
    button => button.textContent === 'Copiar enlace al visor'
  )!;
  await act(async () => copyButton.click());
  expect(copy).toHaveBeenCalledExactlyOnceWith(viewer);
  expect(copyButton.textContent).toBe('Enlace copiado');
  await act(() =>
    root.querySelector<HTMLButtonElement>('[aria-label="Descargas individuales"] button')!.click()
  );
  expect(createUrl).toHaveBeenCalledOnce();
  const file = createUrl.mock.calls[0]![0] as File;
  expect(file.name).toBe('2024-03-10 Laboratorio.pdf');
  expect(await file.text()).toBe('%PDF-uno');

  copy.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  await act(async () => copyButton.click());
  expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(viewer);
});
