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
const confirm = () => root.querySelector<HTMLButtonElement>('#share-confirm')!;
async function shareSelected() {
    await vi.waitFor(() => expect(confirm().disabled).toBe(false));
    await act(async () => confirm().click());
}
function mockNativeSharing() {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', Object.create(navigator, {
        share: {value: share},
        canShare: {value: () => true},
        userAgent: {value: navigator.userAgent},
        maxTouchPoints: {value: 0},
    }));
    return share;
}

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
    mockNativeSharing();
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, onPrint: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('report');
    });

    await vi.waitFor(() => expect(root.querySelector('#share-error')?.textContent).toContain('No se pudo descargar'));
    expect(isSourceUnavailable('report')).toBe(false);
    expect(root.textContent).toContain('Imprimir archivo');

    await shareSelected();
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
    {viewer: '', device: 'desktop', supportsMixed: true, clipboard: 'available'},
    {viewer: 'https://visor.test/1', device: 'desktop', supportsMixed: true, clipboard: 'available'},
    {viewer: 'https://visor.test/1', device: 'desktop', supportsMixed: false, clipboard: 'available'},
    {viewer: 'https://visor.test/1', device: 'desktop', supportsMixed: false, clipboard: 'denied'},
    {viewer: 'https://visor.test/1', device: 'desktop', supportsMixed: false, clipboard: 'activation-expired'},
    {viewer: 'https://visor.test/1', device: 'android', supportsMixed: true, clipboard: 'denied'},
    {viewer: 'https://visor.test/1', device: 'iphone', supportsMixed: true, clipboard: 'denied'},
    {viewer: 'https://visor.test/1', device: 'ipad', supportsMixed: true, clipboard: 'denied'},
    {viewer: 'https://visor.test/1', device: 'android', supportsMixed: false, clipboard: 'available'},
])('prepares the PDF and optional viewer link ($viewer) on $device (mixed: $supportsMixed, clipboard: $clipboard)', async ({viewer, device, supportsMixed, clipboard}) => {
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
    const userAgent = device === 'android' ? 'Mozilla/5.0 (Linux; Android 15)'
        : device === 'iphone' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
        : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
    vi.stubGlobal('navigator', Object.create(navigator, {
        share: {value: share},
        canShare: {value: (data: ShareData) => supportsMixed || !data.files?.length || !(data.text || data.url)},
        clipboard: {value: {writeText: copy}},
        userActivation: {value: {isActive: clipboard !== 'activation-expired'}},
        userAgent: {value: userAgent},
        maxTouchPoints: {value: device === 'desktop' ? 0 : 5},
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
    await vi.waitFor(() => expect(confirm().disabled).toBe(false));
    expect(confirm().textContent?.trim()).toBe('Compartir');
    expect(share).not.toHaveBeenCalled();
    expect([...root.querySelectorAll('button')].map(button => button.textContent?.trim())).not.toContain('Preparar archivo');
    expect(root.querySelector('[aria-label="Descargas individuales"]')).toBeNull();
    const shareTogether = Boolean(viewer && device !== 'desktop' && supportsMixed);
    if (shareTogether) expect(root.textContent).not.toContain('se copia automáticamente');
    await shareSelected();
    if (viewer && !shareTogether) {
        expect(copy).toHaveBeenCalledExactlyOnceWith(viewer);
        if (clipboard !== 'available') {
            expect(share).not.toHaveBeenCalled();
            if (clipboard === 'denied') {
                await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(viewer));
            } else {
                await vi.waitFor(() => expect(root.querySelector('#share-error')?.textContent).toContain('Volvé a tocar'));
            }
            await shareSelected();
        }
    } else {
        expect(copy).not.toHaveBeenCalled();
    }
    const expectedData = shareTogether ? {files: [expect.any(File)], url: viewer} : {files: [expect.any(File)]};
    await vi.waitFor(() => expect(share).toHaveBeenCalledExactlyOnceWith(expectedData));
    if (viewer && !shareTogether) {
        expect(copy.mock.invocationCallOrder[0]).toBeLessThan(share.mock.invocationCallOrder[0]!);
    }
    const file = share.mock.calls[0]![0].files[0] as File;
    expect(file.name).toBe('2024-01-01 Estudio.pdf');
    expect(await file.text()).toBe('%PDF-prueba');
    await vi.waitFor(() => expect(root.querySelector('dialog[open]')).toBeNull());
});

it('requires reviewing the selected version if the study refreshes while the dialog is open', async () => {
    const original = {
        id: 'one', driveFileId: 'one', title: 'Estudio', date: '2024-01-01',
        types: ['Otro'], doctor: '', portal: '', viewer: '', reportName: 'informe.pdf',
        hasPdf: true, driveModifiedTime: '', revision: '1',
    };
    setStudies([original]);
    vi.spyOn(driveAuth, 'getAccessToken').mockResolvedValue('token');
    const share = mockNativeSharing();
    vi.spyOn(driveStudyRepo, 'getDocumentFile').mockResolvedValue(new File(['%PDF-prueba'], 'source.pdf', {type: 'application/pdf'}));
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('one');
    });
    await vi.waitFor(() => expect(confirm().disabled).toBe(false));
    await act(() => setStudies([{...original, revision: '2', reportName: 'otro.pdf'}]));
    await act(() => {
        root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    });
    await vi.waitFor(() => expect(root.querySelector('#share-error')?.textContent).toContain('cambió en Drive'));
    expect(share).not.toHaveBeenCalled();
    expect(confirm().disabled).toBe(true);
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
    const share = mockNativeSharing();
    document.body.append(root);
    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false
        }), root);
        setSharingStudyId('one');
    });
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain('Cargando'));
    expect(confirm().disabled).toBe(true);
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!.click());
    await act(() => setSharingStudyId('two'));
    await vi.waitFor(() => expect(confirm().disabled).toBe(false));
    await act(() => delayed.resolve(pdf));
    await shareSelected();
    expect(share.mock.calls[0]![0].files[0].name).toBe('2024-01-01 Estudio dos.pdf');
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

    await shareSelected();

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
    const copy = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', Object.create(navigator, {
        share: {value: share}, canShare: {value: () => true}, clipboard: {value: {writeText: copy}},
        userAgent: {value: navigator.userAgent},
        maxTouchPoints: {value: 0},
    }));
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

    await shareSelected();
    expect(copy).toHaveBeenCalledExactlyOnceWith('https://visor.test/1');

    expect(share).toHaveBeenCalledOnce();
    const payload = share.mock.calls[0]![0];
    expect(payload.text).toBeUndefined();
    expect(payload.url).toBeUndefined();
    expect(payload.files.map((file: File) => file.name)).toEqual([
        '2024-03-10 Análisis.pdf',
        '2024-03-10 Análisis-2.pdf',
    ]);
});

it('shares only the selected report after changing the attachment selection', async () => {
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
    const share = mockNativeSharing();
    document.body.append(root);

    await act(() => {
        render(h(ShareDialog, {
            onReconnect: () => {
            }, error: null, busy: false, sessionLost: false,
        }), root);
        setSharingStudyIds(['one', 'two']);
    });

    await act(() => {
        root.querySelector<HTMLInputElement>('input[data-share-study="one"][data-share-kind="attachment"]')!.click();
    });
    await shareSelected();
    const files = share.mock.calls[0]![0].files as File[];
    expect(files.map(file => file.name)).toEqual(['2024-03-10 Radiografía.png']);
    expect(new Uint8Array(await files[0]!.arrayBuffer())).toEqual(pngBytes);
});

it('combines multiple selected viewer links in ShareData.text', async () => {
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
    expect(root.querySelector('.share-links a')).toBeNull();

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

    await vi.waitFor(() => expect(confirm().disabled).toBe(false));
    await act(() => {
        input.value = 'mi-estudio-personalizado';
        input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await shareSelected();

    expect(share).toHaveBeenCalledOnce();
    expect(share.mock.calls[0]![0].files[0].name).toBe('mi-estudio-personalizado.pdf');
});

it.each([false, true])('keeps direct sharing unavailable when file sharing is unsupported (text sharing: %s)', async (supportsTextSharing) => {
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
      userAgent: { value: navigator.userAgent },
      maxTouchPoints: { value: 0 },
    })
  );
  document.body.append(root);
  await act(() => {
    render(
      h(ShareDialog, { onReconnect: () => {}, error: null, busy: false, sessionLost: false }),
      root
    );
    setSharingStudyId('one');
  });
  await act(() => root.querySelectorAll<HTMLInputElement>('.share-options input')[1]!.click());
  await vi.waitFor(() => expect(root.textContent).toContain('Este navegador no permite compartir los informes'));
  expect(confirm().disabled).toBe(true);
  expect(share).not.toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();
  expect(root.querySelector('[aria-label="Descargas individuales"]')).toBeNull();
  expect([...root.querySelectorAll('button')].map(button => button.textContent?.trim())).not.toContain('Copiar enlace al visor');
});
