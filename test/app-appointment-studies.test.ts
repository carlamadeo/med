import { selectAppointmentTab } from './appointment-view-helpers';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { driveAppointmentRepo, driveAuth, driveStudyRepo } from '@data';
import type { AppointmentDraft } from '@domain/models';
import {
  appointments,
  directoriesReady,
  markSourceUnavailable,
  studiesReady,
} from '@presentation/state/store';
import { $, mountPage } from './page';
import { SEED_JSON_ID, SEED_PDF_ID, addRemoteRaw, fakeDriveFile } from './fake-drive';

afterEach(() => {
  vi.unstubAllGlobals();
  window.dispatchEvent(new Event('online'));
});

async function openConsultation(
  studyIds: string[],
  newAttachments?: AppointmentDraft['newAttachments']
) {
  await mountPage();
  await vi.waitFor(() => expect(directoriesReady.value && studiesReady.value).toBe(true));
  const appointment = await driveAppointmentRepo.save({
    date: '2099-11-20',
    time: '10:30',
    timeZone: 'UTC',
    professional: 'Profesional externo',
    status: 'scheduled',
    reminderMinutes: null,
    cost: null,
    coverage: null,
    notes: 'Nota privada',
    studyIds,
    newAttachments,
  });
  await act(() => {
    appointments.value = [appointment];
    $('#nav-turnos').click();
  });
  const card = $('.appointment-card');
  const prepare = () =>
    [...card.querySelectorAll('button')].find(button => button.textContent === 'Documentos');
  await vi.waitFor(() => expect(prepare()).toBeDefined());
  await act(() => prepare()!.click());
  return $<HTMLDialogElement>('dialog[open][aria-label="Documentos"]');
}

function captureDownload() {
  const download = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:consulta');
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL: download, revokeObjectURL: vi.fn() })
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return download;
}

function consultationButton(dialog: HTMLDialogElement, label: string) {
  const button = [...dialog.querySelectorAll('button')].find(
    item =>
      item.textContent?.trim() === label || item.querySelector('strong')?.textContent === label
  );
  expect(button).toBeDefined();
  return button!;
}

function mockNativeShare(supported: boolean) {
  const share = vi.fn<(data: ShareData) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal(
    'navigator',
    new Proxy(navigator, {
      get(target, property) {
        if (property === 'share') return share;
        if (property === 'canShare') return () => supported;
        return Reflect.get(target, property, target);
      },
    })
  );
  return share;
}

it('selects only the chosen document category and preselects every file', async () => {
  const order = new File(['%PDF-1.7\norden'], 'orden.pdf', { type: 'application/pdf' });
  const prescription = new File(['%PDF-1.7\nreceta'], 'receta.pdf', { type: 'application/pdf' });
  const dialog = await openConsultation(
    [SEED_PDF_ID],
    [
      { id: 'order-1', category: 'order', file: order },
      { id: 'prescription-1', category: 'prescription', file: prescription },
    ]
  );
  await act(() => consultationButton(dialog, 'Recetas').click());
  const checked = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')];
  expect(checked).toHaveLength(1);
  expect(checked[0]!.closest('label')?.textContent).toContain('receta.pdf');
  expect(dialog.textContent).not.toContain('orden.pdf');
  expect(dialog.textContent).not.toContain('Ecografía abdominal');
});

it('shares the selected reports as separate attachments and only sends explicitly selected viewer links', async () => {
  fakeDriveFile(SEED_PDF_ID)!.content = '%PDF-ecografia';
  addRemoteRaw(
    'study-report',
    {
      title: 'Segundo informe',
      types: ['Otro'],
      viewer: 'https://portal.example/segundo',
    },
    'image/png'
  );
  const png = '\x89PNG\r\n\x1a\n';
  fakeDriveFile('study-report')!.content = png;
  const share = mockNativeShare(true);
  const dialog = await openConsultation([SEED_PDF_ID, 'study-report']);
  await act(() => consultationButton(dialog, 'Estudios previos').click());
  await act(() => dialog.querySelectorAll<HTMLInputElement>('[data-source="viewer"]')[0]!.click());
  await act(() => consultationButton(dialog, 'Preparar para compartir').click());
  await vi.waitFor(() =>
    expect(consultationButton(dialog, 'Compartir archivos').disabled).toBe(false)
  );
  expect(share).not.toHaveBeenCalled();
  await act(() => consultationButton(dialog, 'Compartir archivos').click());

  await vi.waitFor(() => expect(share).toHaveBeenCalledOnce());
  const payload = share.mock.calls[0]![0];
  expect(payload.text).toBe('https://portal.example/segundo');
  expect(payload.files?.map(file => [file.name, file.type])).toEqual([
    ['2024-01-15 - Ecografía abdominal.pdf', 'application/pdf'],
    ['2024-03-18 - Segundo informe.png', 'image/png'],
  ]);
  expect(await payload.files![0]!.text()).toBe('%PDF-ecografia');
  expect(Buffer.from(await payload.files![1]!.arrayBuffer()).toString('latin1')).toBe(png);
});

it('lets the user download a standalone attachment when the browser rejects native sharing', async () => {
  fakeDriveFile(SEED_PDF_ID)!.content = '%PDF-ecografia';
  const share = mockNativeShare(false);
  const dialog = await openConsultation([SEED_PDF_ID]);
  await act(() => consultationButton(dialog, 'Estudios previos').click());
  const download = captureDownload();
  await act(() => consultationButton(dialog, 'Preparar para compartir').click());
  await vi.waitFor(() =>
    expect(
      consultationButton(dialog, 'Descargar 2024-01-15 - Ecografía abdominal.pdf').disabled
    ).toBe(false)
  );
  await act(() =>
    consultationButton(dialog, 'Descargar 2024-01-15 - Ecografía abdominal.pdf').click()
  );

  expect(share).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  const file = download.mock.calls[0]![0];
  expect(file.type).toBe('application/pdf');
  expect(await file.text()).toBe('%PDF-ecografia');
});

it('downloads one copy of each selected report and only explicitly selected viewer links', async () => {
  const bytes = '%PDF-consulta';
  fakeDriveFile(SEED_PDF_ID)!.content = bytes;
  addRemoteRaw('study-association', {
    title: 'Control sin adjunto propio',
    types: ['Otro'],
    viewer: 'https://portal.example/consulta',
  });
  const dialog = await openConsultation([SEED_PDF_ID, 'study-association']);
  await act(() => consultationButton(dialog, 'Estudios previos').click());
  expect(document.querySelectorAll('.appointment-card > .appointment-card-body a')).toHaveLength(0);
  expect(dialog.querySelectorAll(`a[href*="/${SEED_PDF_ID}/"]`)).toHaveLength(1);
  expect(dialog.querySelectorAll('input[type="checkbox"][data-source="attachment"]')).toHaveLength(
    1
  );
  const viewers = [
    ...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-source="viewer"]'),
  ];
  expect(viewers).toHaveLength(2);
  expect(viewers.every(viewer => viewer.checked)).toBe(true);
  expect(dialog.textContent).not.toContain('Análisis de sangre');
  await act(() => viewers[0]!.click());
  const download = captureDownload();
  await act(() => {
    dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  const zip = await JSZip.loadAsync(await download.mock.calls[0]![0].arrayBuffer());
  expect(Object.keys(zip.files).sort()).toEqual([
    '2024-01-15 - Ecografía abdominal.pdf',
    'enlaces.txt',
  ]);
  expect(await zip.file('2024-01-15 - Ecografía abdominal.pdf')?.async('string')).toBe(bytes);
  expect(await zip.file('enlaces.txt')?.async('string')).toBe('https://portal.example/consulta\n');
});

it('lets the user include an order and leave out a prescription attached to the appointment', async () => {
  const order = new File(['%PDF-1.7\norden'], 'orden.pdf', { type: 'application/pdf' });
  const prescription = new File(['%PDF-1.7\nreceta'], 'receta.pdf', { type: 'application/pdf' });
  const dialog = await openConsultation(
    [],
    [
      { id: 'order-1', category: 'order', file: order },
      { id: 'prescription-1', category: 'prescription', file: prescription },
    ]
  );
  await act(() => consultationButton(dialog, 'Órdenes').click());
  const sources = [
    ...dialog.querySelectorAll<HTMLInputElement>('input[data-source="appointment-attachment"]'),
  ];
  expect(sources).toHaveLength(1);
  expect(sources[0]!.checked).toBe(true);

  const download = captureDownload();
  await act(() => {
    dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  const archive = await JSZip.loadAsync(await download.mock.calls[0]![0].arrayBuffer());
  expect(Object.keys(archive.files)).toEqual(['2099-11-20 - orden.pdf']);
  expect(await archive.file('2099-11-20 - orden.pdf')?.async('string')).toBe(await order.text());
});

it('discards a package still being prepared when the account signs out', async () => {
  const dialog = await openConsultation([SEED_PDF_ID]);
  await act(() => consultationButton(dialog, 'Estudios previos').click());
  const download = captureDownload();
  const attachment = Promise.withResolvers<File>();
  const read = vi.spyOn(driveStudyRepo, 'getDocumentFile').mockReturnValue(attachment.promise);
  await act(() => {
    dialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  await act(async () => {
    await driveAuth.signOut();
  });
  await act(() =>
    attachment.resolve(new File(['%PDF-consulta'], 'consulta.pdf', { type: 'application/pdf' }))
  );
  expect(dialog.open).toBe(false);
  expect(download).not.toHaveBeenCalled();
});

it('does not offer another study attachment when the selected study has no direct attachment', async () => {
  addRemoteRaw('study-without-attachment', {
    title: 'Control sin adjunto propio',
    types: ['Otro'],
  });
  await mountPage();
  await vi.waitFor(() => expect(directoriesReady.value && studiesReady.value).toBe(true));
  await act(() => $('#nav-turnos').click());
  await act(() => $('.appointments-head button').click());
  const form = $<HTMLFormElement>('#appointment-form');
  $<HTMLInputElement>('[name="date"]', form).value = '2099-11-20';
  $<HTMLInputElement>('[name="time"]', form).value = '10:30';
  await act(() => $<HTMLInputElement>('[value="study-without-attachment"]', form).click());
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(() => expect(document.querySelector('.appointment-card')).not.toBeNull());
  const prepare = [...$('.appointment-card').querySelectorAll('button')].find(
    button => button.textContent === 'Documentos'
  );
  expect(prepare).toBeUndefined();
  expect((await driveAppointmentRepo.list())[0]?.studyIds).toEqual(['study-without-attachment']);
});

it('offers consultation preparation from both Resumen and Turnos with available files and viewers', async () => {
  addRemoteRaw(
    'study-photo',
    {
      title: 'Receta fotografiada',
      reportName: 'receta.png',
      types: ['Otro'],
    },
    'image/png'
  );
  addRemoteRaw('study-viewer', {
    title: 'Resonancia externa',
    types: ['Otro'],
    viewer: 'https://portal.example/viewer/456',
  });
  await mountPage();
  await vi.waitFor(() => expect(directoriesReady.value && studiesReady.value).toBe(true));
  await act(() => $('#nav-turnos').click());
  await act(() => $('.appointments-head button').click());
  const form = $<HTMLFormElement>('#appointment-form');
  $<HTMLInputElement>('[name="date"]', form).value = '2099-11-20';
  $<HTMLInputElement>('[name="time"]', form).value = '10:30';
  expect(form.querySelectorAll('input[name="studyId"]')).toHaveLength(4);
  expect(form.querySelectorAll('input[name="studyId"]:checked')).toHaveLength(0);
  await act(() => {
    $<HTMLInputElement>(`[value="${SEED_PDF_ID}"]`, form).click();
    $<HTMLInputElement>(`[value="${SEED_JSON_ID}"]`, form).click();
    $<HTMLInputElement>('[value="study-photo"]', form).click();
    $<HTMLInputElement>('[value="study-viewer"]', form).click();
  });
  await act(() => {
    const search = $<HTMLInputElement>('.appointment-study-picker input[type="search"]', form);
    search.value = 'fotografiada';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(form.querySelectorAll('input[name="studyId"][type="checkbox"]')).toHaveLength(1);
  expect(new FormData(form).getAll('studyId')).toEqual(
    expect.arrayContaining([SEED_PDF_ID, SEED_JSON_ID, 'study-photo', 'study-viewer'])
  );
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

  await vi.waitFor(() => expect(document.querySelector('.appointment-prepare')).not.toBeNull());
  await act(() => $('#nav-resumen').click());
  const nextAppointment = $('[aria-labelledby="next-appointment-title"]');
  expect(nextAppointment.textContent).toContain('10:30');
  const summaryPrepare = nextAppointment.querySelector<HTMLButtonElement>('.appointment-prepare');
  expect(summaryPrepare).not.toBeNull();
  await act(() => summaryPrepare!.click());
  const summaryDialog = $<HTMLDialogElement>('dialog[open][aria-label="Documentos"]');
  await act(() => consultationButton(summaryDialog, 'Estudios previos').click());
  expect(summaryDialog.textContent).toContain('Ecografía abdominal');
  await act(() => consultationButton(summaryDialog, 'Cerrar').click());

  await act(() => $('#nav-turnos').click());
  const card = $('.appointment-card');
  expect(card.textContent).not.toContain('Estudios para llevar');
  expect(card.textContent).not.toContain('Estudios vinculados');
  expect(card.textContent).not.toContain('Análisis de sangre');
  expect(card.querySelector('a')).toBeNull();
  await act(() => $('.appointment-prepare', card).click());
  const dialog = $<HTMLDialogElement>('dialog[open][aria-label="Documentos"]');
  await act(() => consultationButton(dialog, 'Estudios previos').click());
  const studyTitles = [...dialog.querySelectorAll('.consultation-study-title')].map(el =>
    el.textContent?.trim()
  );
  expect(studyTitles).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Ecografía abdominal'),
      expect.stringContaining('Receta fotografiada'),
      expect.stringContaining('Resonancia externa'),
    ])
  );
  expect(studyTitles[0]).toMatch(/^\d{1,2} .+ · Ecografía abdominal$/);
  const ecografiaItem = [...dialog.querySelectorAll('.consultation-study-item')].find(item =>
    item.textContent?.includes('Ecografía abdominal')
  )!;
  expect(
    [...ecografiaItem.querySelectorAll('.consultation-source-option label')].map(l =>
      l.textContent?.trim()
    )
  ).toEqual(['PDF', 'Enlace al visor']);
  expect($('a[aria-label="Abrir PDF de Ecografía abdominal"]', dialog).getAttribute('href')).toBe(
    `https://drive.google.com/file/d/${SEED_PDF_ID}/view`
  );
  expect(
    $('a[aria-label="Abrir imagen de Receta fotografiada"]', dialog).getAttribute('href')
  ).toBe('https://drive.google.com/file/d/study-photo/view');
  expect($('a[aria-label="Abrir visor de Ecografía abdominal"]', dialog).getAttribute('href')).toBe(
    'https://portal.hospital.com/viewer/123'
  );
  const viewer = 'a[aria-label="Abrir visor de Resonancia externa"]';
  expect($(viewer, dialog).getAttribute('href')).toBe('https://portal.example/viewer/456');
  expect(dialog.querySelector(`a[href*="/${SEED_JSON_ID}/"]`)).toBeNull();
  expect((await driveAppointmentRepo.list())[0]?.studyIds).toEqual(
    expect.arrayContaining([SEED_PDF_ID, SEED_JSON_ID, 'study-photo', 'study-viewer'])
  );

  await act(() => markSourceUnavailable('https://portal.example/viewer/456'));
  expect(dialog.querySelector(viewer)).toBeNull();
  await act(() => consultationButton(dialog as HTMLDialogElement, 'Cerrar').click());

  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(() => {
    window.dispatchEvent(new Event('offline'));
  });
  expect(card.querySelector('.appointment-prepare')).toBeNull();

  await act(() => $('.appointment-card-detail', card).click());
  const details = $<HTMLDialogElement>('dialog[open][aria-labelledby="appointment-detail-title"]');
  await act(() => consultationButton(details, 'Editar datos del turno').click());
  expect($('#appointment-form').querySelectorAll('input[name="studyId"]:checked')).toHaveLength(4);
  await act(async () => {
    await driveAuth.signOut();
  });
  expect($<HTMLDialogElement>('#appointment-dialog').open).toBe(false);
  expect(document.querySelector('#appointment-form')).toBeNull();
});

it('shows Documentos de la consulta for completed consultations, separates orders/prescriptions from studies, and prepends dates to linked studies', async () => {
  const order = new File(['%PDF-1.7\norden'], 'orden.pdf', { type: 'application/pdf' });
  await mountPage();
  await vi.waitFor(() => expect(directoriesReady.value && studiesReady.value).toBe(true));
  const appointment = await driveAppointmentRepo.save({
    date: '2025-05-10',
    time: '09:00',
    timeZone: 'UTC',
    professional: 'Dra. Pereiras',
    status: 'completed',
    reminderMinutes: null,
    cost: null,
    coverage: null,
    notes: 'Control',
    studyIds: [SEED_PDF_ID],
    newAttachments: [{ id: 'order-1', category: 'order', file: order }],
  });
  await act(() => {
    appointments.value = [appointment];
    $('#nav-turnos').click();
  });

  await act(() => selectAppointmentTab('Consultas anteriores'));
  const card = $('.appointment-card');
  const docsBtn = () =>
    [...card.querySelectorAll('button')].find(button => button.textContent === 'Documentos');
  await vi.waitFor(() => expect(docsBtn()).toBeDefined());

  await act(() => $('.appointment-card-detail', card).click());
  const detailDialog = $<HTMLDialogElement>(
    'dialog[open][aria-labelledby="appointment-detail-title"]'
  );
  const linkedStudyText = detailDialog
    .querySelector('[aria-labelledby="appointment-detail-studies"] li')
    ?.textContent?.trim();
  expect(linkedStudyText).toMatch(/^\d{1,2} .+ · Ecografía abdominal$/);
  await act(() =>
    detailDialog.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!.click()
  );

  await act(() => docsBtn()!.click());
  const dialog = $<HTMLDialogElement>('dialog[open][aria-label="Documentos"]');
  await act(() => consultationButton(dialog, 'Órdenes').click());
  expect(
    dialog.querySelector<HTMLInputElement>('input[data-source="appointment-attachment"]')!.checked
  ).toBe(true);
  expect(dialog.querySelector('input[data-source="attachment"]')).toBeNull();
  await act(() => consultationButton(dialog, '‹ Volver').click());
  await act(() => consultationButton(dialog, 'Estudios previos').click());
  expect(dialog.querySelector<HTMLInputElement>('input[data-source="attachment"]')!.checked).toBe(
    true
  );
  expect(dialog.querySelector('input[data-source="appointment-attachment"]')).toBeNull();
});

it('separates Estudios previos from Estudios de la consulta in Documentos, detail, and Editar consulta', async () => {
  fakeDriveFile(SEED_PDF_ID)!.content = '%PDF-previo';
  addRemoteRaw('study-order-result', {
    title: 'Resultado desde orden',
    date: '2025-05-12',
    types: ['Laboratorio'],
    viewer: 'https://portal.example/orden-resultado',
    sourceAppointmentId: 'turno-consulta',
    sourceOrderId: 'order-1',
  });
  addRemoteRaw('study-manual-consultation', {
    title: 'Control solicitado en consulta',
    date: '2025-05-15',
    types: ['Otro'],
    viewer: 'https://portal.example/manual-consulta',
  });
  const order = new File(['%PDF-1.7\norden'], 'orden.pdf', { type: 'application/pdf' });
  await mountPage();
  await vi.waitFor(() => expect(directoriesReady.value && studiesReady.value).toBe(true));

  const appointment = await driveAppointmentRepo.save({
    createId: 'turno-consulta',
    date: '2025-05-10',
    time: '09:00',
    timeZone: 'UTC',
    professional: 'Dra. Pereiras',
    status: 'completed',
    reminderMinutes: null,
    cost: null,
    coverage: null,
    notes: 'Control',
    studyIds: [SEED_PDF_ID],
    newAttachments: [{ id: 'order-1', category: 'order', file: order }],
  });
  const allStudies = await driveStudyRepo.list();
  const orderStudy = allStudies.find(item => item.id === 'study-order-result')!;
  const manualStudy = allStudies.find(item => item.id === 'study-manual-consultation')!;
  expect(orderStudy.sourceAppointmentId).toBe(appointment.id);

  await act(() => {
    appointments.value = [appointment];
    $('#nav-turnos').click();
  });
  await act(() => selectAppointmentTab('Consultas anteriores'));

  const card = $('.appointment-card');
  expect(card.textContent).not.toContain('Estudios vinculados');

  const editBtn = [...card.querySelectorAll('button')].find(
    button => button.textContent?.trim() === 'Editar consulta'
  )!;
  await act(() => editBtn.click());
  const editForm = $<HTMLFormElement>('#appointment-form');
  const orderCheckbox = [...editForm.querySelectorAll('label')]
    .find(label => label.textContent?.includes('Resultado desde orden'))
    ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  expect(orderCheckbox?.checked).toBe(true);
  expect(orderCheckbox?.disabled).toBe(true);

  const manualCheckbox = editForm.querySelector<HTMLInputElement>(
    `input[name="consultationStudyId"][value="${manualStudy.id}"]`
  )!;
  await act(() => manualCheckbox.click());
  await act(async () => {
    editForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(() => expect(document.querySelector('#appointment-form')).toBeNull());
  expect((await driveAppointmentRepo.get(appointment.id)).consultationStudyIds).toEqual([
    manualStudy.id,
  ]);

  await act(() => $('.appointment-card-detail', card).click());
  const detailDialog = $<HTMLDialogElement>(
    'dialog[open][aria-labelledby="appointment-detail-title"]'
  );
  expect(detailDialog.querySelector('#appointment-detail-studies')?.textContent).toBe(
    'Estudios previos'
  );
  expect(detailDialog.querySelector('#appointment-detail-consultation-studies')?.textContent).toBe(
    'Estudios de la consulta'
  );
  expect(
    detailDialog.querySelector('[aria-labelledby="appointment-detail-consultation-studies"]')
      ?.textContent
  ).toContain('Resultado desde orden');
  expect(
    detailDialog.querySelector('[aria-labelledby="appointment-detail-consultation-studies"]')
      ?.textContent
  ).toContain('Control solicitado en consulta');
  await act(() =>
    detailDialog.querySelector<HTMLButtonElement>('button[aria-label="Cerrar"]')!.click()
  );

  const docsBtn = [...card.querySelectorAll('button')].find(
    button => button.textContent === 'Documentos'
  )!;
  await act(() => docsBtn.click());
  const docsDialog = $<HTMLDialogElement>('dialog[open][aria-label="Documentos"]');

  await act(() => consultationButton(docsDialog, 'Estudios previos').click());
  expect(docsDialog.querySelector('h2')?.textContent).toBe('Compartir estudios previos');
  expect(docsDialog.textContent).toContain('Ecografía abdominal');
  expect(docsDialog.textContent).not.toContain('Resultado desde orden');
  expect(docsDialog.textContent).not.toContain('Control solicitado en consulta');

  await act(() => consultationButton(docsDialog, '‹ Volver').click());
  await act(() => consultationButton(docsDialog, 'Estudios de la consulta').click());
  expect(docsDialog.querySelector('h2')?.textContent).toBe('Compartir estudios de la consulta');
  expect(docsDialog.textContent).toContain('Resultado desde orden');
  expect(docsDialog.textContent).toContain('Control solicitado en consulta');
  expect(docsDialog.textContent).not.toContain('Ecografía abdominal');

  const download = captureDownload();
  await act(() => {
    docsDialog.querySelector<HTMLFormElement>('form')!.dispatchEvent(
      new Event('submit', {
        bubbles: true,
        cancelable: true,
      })
    );
  });
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
  const zip = await JSZip.loadAsync(await download.mock.calls[0]![0].arrayBuffer());
  expect(await zip.file('enlaces.txt')?.async('string')).toBe(
    'https://portal.example/orden-resultado\nhttps://portal.example/manual-consulta\n'
  );

  const openInLibrary = [
    ...docsDialog.querySelectorAll<HTMLButtonElement>('.consultation-study-open'),
  ].find(button =>
    button
      .closest('.consultation-study-item')
      ?.textContent?.includes('Control solicitado en consulta')
  )!;
  await act(() => openInLibrary.click());
  await vi.waitFor(() => expect(location.hash).toBe('#/cronologia'));
  expect(document.querySelector('dialog[open][aria-label="Documentos"]')).toBeNull();
  expect(document.querySelector('.active-filter-pill')?.textContent).toContain(
    'Resultado: Control solicitado en consulta'
  );
});
