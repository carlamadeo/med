import { beforeEach, expect, it } from 'vitest';
import { driveAuth, driveAppointmentRepo, DriveConflictError } from '@data';
import { touchRemote } from './fake-drive';

const draft = {
  date: '2026-11-20',
  time: '10:30',
  timeZone: 'America/Argentina/Buenos_Aires',
  professional: '',
  notes: '',
  status: 'scheduled' as const,
  cost: null,
  coverage: null,
};
beforeEach(async () => {
  await driveAuth.signOut();
  await driveAuth.signIn();
});

it('stores, lists and updates appointments with revision checks', async () => {
  const appointment = await driveAppointmentRepo.save(draft);
  expect((await driveAppointmentRepo.list())[0]).toMatchObject(draft);
  const completed = await driveAppointmentRepo.save({
    ...appointment,
    status: 'completed',
    cost: 0,
  });
  expect(completed).toMatchObject({ status: 'completed', cost: 0 });
  touchRemote(completed.id);
  await expect(driveAppointmentRepo.save({ ...completed, notes: 'Cambio' })).rejects.toBeInstanceOf(
    DriveConflictError
  );
});

it('persists and removes a reminder while preserving the appointment', async () => {
  const created = await driveAppointmentRepo.save({ ...draft, reminderMinutes: 60 });
  expect((await driveAppointmentRepo.list())[0]?.reminderMinutes).toBe(60);
  const updated = await driveAppointmentRepo.save({ ...created, reminderMinutes: null });
  expect(updated.reminderMinutes).toBeUndefined();
});

it('round-trips the chosen studies in Drive and removes them when cleared', async () => {
  const created = await driveAppointmentRepo.save({
    ...draft,
    studyIds: ['study-1', 'study-2'],
    consultationStudyIds: ['study-3'],
  });
  const [loaded] = await driveAppointmentRepo.list();
  expect(loaded?.studyIds).toEqual(['study-1', 'study-2']);
  expect(loaded?.consultationStudyIds).toEqual(['study-3']);

  await driveAppointmentRepo.save({ ...created, studyIds: [], consultationStudyIds: [] });
  const cleared = await driveAppointmentRepo.get(created.id);
  expect(cleared.studyIds ?? []).toEqual([]);
  expect(cleared.consultationStudyIds ?? []).toEqual([]);
});

it('stores and downloads a prescription on the same turn while preserving later edits', async () => {
  const scheduled = await driveAppointmentRepo.save({
    ...draft,
    specialty: 'Otorrinolaringología',
  });
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const completed = await driveAppointmentRepo.save({
    ...scheduled,
    status: 'completed',
    prescriptionFile: new File([png], 'receta.png', { type: 'image/png' }),
  });
  expect((await driveAppointmentRepo.list())[0]).toMatchObject({
    id: scheduled.id,
    specialty: 'Otorrinolaringología',
    status: 'completed',
    prescription: { name: 'receta.png', mimeType: 'image/png' },
  });
  const edited = await driveAppointmentRepo.save({ ...completed, notes: 'Control' });
  const downloaded = await driveAppointmentRepo.getPrescription(edited);
  expect(downloaded.name).toBe('receta.png');
  expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(png);
  await expect(driveAppointmentRepo.getPrescription(completed)).rejects.toBeInstanceOf(
    DriveConflictError
  );
  await driveAppointmentRepo.save({ ...edited, removePrescription: true });
  expect((await driveAppointmentRepo.get(edited.id)).prescription).toBeUndefined();
});

it('recovers a retried turn creation with the original prescription bytes', async () => {
  const createId = 'reserved-turn';
  const prescriptionFile = new File(['%PDF-1.7\nA'], 'receta.pdf', { type: 'application/pdf' });
  const created = await driveAppointmentRepo.save({ ...draft, createId, prescriptionFile });
  await expect(
    driveAppointmentRepo.save({
      ...draft,
      createId,
      prescriptionFile,
    })
  ).resolves.toMatchObject({ id: created.id });
  const otherFile = new File(['%PDF-1.7\nB'], 'receta.pdf', { type: 'application/pdf' });
  await expect(
    driveAppointmentRepo.save({
      ...draft,
      createId,
      prescriptionFile: otherFile,
    })
  ).rejects.toBeInstanceOf(DriveConflictError);
  expect(await driveAppointmentRepo.list()).toHaveLength(1);
});

it('keeps legacy prescriptions when adding orders and removes files individually', async () => {
  const file = (contents: string) =>
    new File([`%PDF-1.7\n${contents}`], 'indicaciones.pdf', { type: 'application/pdf' });
  const legacy = await driveAppointmentRepo.save({ ...draft, prescriptionFile: file('receta') });
  const updated = await driveAppointmentRepo.save({
    ...legacy,
    newAttachments: [
      { id: 'order-1', category: 'order', file: file('orden 1') },
      { id: 'order-2', category: 'order', file: file('orden 2') },
    ],
  });
  const [prescription, firstOrder, secondOrder] = updated.attachments!;
  expect(updated.attachments?.map(item => item.category)).toEqual([
    'prescription',
    'order',
    'order',
  ]);
  expect(new Set(updated.attachments?.map(item => item.id)).size).toBe(3);
  const refreshed = await driveAppointmentRepo.get(updated.id);
  const download = async (id: string) =>
    (await driveAppointmentRepo.getAttachment(refreshed, id)).text();
  await expect(download(prescription!.id)).resolves.toContain('receta');
  await expect(download(firstOrder!.id)).resolves.toContain('orden 1');
  await expect(download(secondOrder!.id)).resolves.toContain('orden 2');
  const edited = await driveAppointmentRepo.save({
    ...refreshed,
    removeAttachmentIds: [firstOrder!.id],
  });
  expect(edited.attachments).toEqual([prescription, secondOrder]);
  await expect(
    driveAppointmentRepo.getAttachment(refreshed, firstOrder!.id)
  ).rejects.toBeInstanceOf(DriveConflictError);
  expect(
    await (await driveAppointmentRepo.getAttachment(edited, secondOrder!.id)).text()
  ).toContain('orden 2');
  const cleared = await driveAppointmentRepo.save({
    ...edited,
    removeAttachmentIds: [prescription!.id, secondOrder!.id],
  });
  expect(cleared.attachments).toBeUndefined();
  expect(cleared.prescription).toBeUndefined();
});

it('verifies saved archive bytes when retrying a new turn with multiple files', async () => {
  const prescription = new File(['%PDF-1.7\nreceta'], 'receta.pdf', { type: 'application/pdf' });
  const order = (text: string) =>
    new File([`%PDF-1.7\n${text}`], 'orden.pdf', { type: 'application/pdf' });
  const newAttachments = (text: string) => [
    { id: 'prescription-1', category: 'prescription' as const, file: prescription },
    { id: 'order-1', category: 'order' as const, file: order(text) },
  ];
  const createId = 'reserved-attachment-turn';
  const created = await driveAppointmentRepo.save({
    ...draft,
    createId,
    newAttachments: newAttachments('original'),
  });
  const updated = await driveAppointmentRepo.save({
    ...draft,
    createId,
    newAttachments: newAttachments('original'),
  });
  expect(updated).toEqual(created);
  await expect(
    driveAppointmentRepo.save({ ...draft, createId, newAttachments: newAttachments('distinta') })
  ).rejects.toBeInstanceOf(DriveConflictError);
  const retriedEdit = await driveAppointmentRepo.save({
    ...updated,
    newAttachments: newAttachments('original'),
  });
  expect(retriedEdit.attachments).toEqual(created.attachments);
});

it('persists and clears appointment location in Drive', async () => {
  const created = await driveAppointmentRepo.save({
    ...draft,
    location: '  Hospital Italiano · Sede Almagro  ',
  });
  expect(created.location).toBe('Hospital Italiano · Sede Almagro');
  expect((await driveAppointmentRepo.list()).find(item => item.id === created.id)?.location).toBe(
    'Hospital Italiano · Sede Almagro'
  );
  const cleared = await driveAppointmentRepo.save({ ...created, location: '   ' });
  expect(cleared.location).toBeUndefined();
  expect((await driveAppointmentRepo.get(created.id)).location).toBeUndefined();
});

it('persists attachment purchased state and AI summaries via metadata-only updates on ZIP and legacy appointments', async () => {
  const rx = new File(['%PDF-1.7\nreceta'], 'receta.pdf', { type: 'application/pdf' });
  const order = new File(['%PDF-1.7\norden'], 'orden.pdf', { type: 'application/pdf' });
  const created = await driveAppointmentRepo.save({
    ...draft,
    newAttachments: [
      { id: 'rx-1', category: 'prescription', file: rx },
      { id: 'ord-1', category: 'order', file: order },
    ],
  });

  const marked = await driveAppointmentRepo.save({
    ...created,
    attachmentUpdates: [
      { id: 'rx-1', purchased: true, summary: 'Amoxicilina 500 mg' },
      { id: 'ord-1', summary: 'Hemograma completo' },
    ],
  });
  expect(marked.attachments).toEqual([
    {
      id: 'rx-1',
      category: 'prescription',
      name: 'receta.pdf',
      mimeType: 'application/pdf',
      purchased: true,
      summary: 'Amoxicilina 500 mg',
    },
    {
      id: 'ord-1',
      category: 'order',
      name: 'orden.pdf',
      mimeType: 'application/pdf',
      summary: 'Hemograma completo',
    },
  ]);

  const reloaded = await driveAppointmentRepo.get(marked.id);
  expect(reloaded.attachments).toEqual(marked.attachments);
  await expect(
    (await driveAppointmentRepo.getAttachment(reloaded, 'rx-1')).text()
  ).resolves.toContain('receta');

  await expect(
    driveAppointmentRepo.save({
      ...created,
      attachmentUpdates: [{ id: 'rx-1', purchased: false }],
    })
  ).rejects.toBeInstanceOf(DriveConflictError);

  const unmarked = await driveAppointmentRepo.save({
    ...reloaded,
    attachmentUpdates: [{ id: 'rx-1', purchased: false, summary: '' }],
  });
  expect(unmarked.attachments?.[0]).toEqual({
    id: 'rx-1',
    category: 'prescription',
    name: 'receta.pdf',
    mimeType: 'application/pdf',
  });

  const legacy = await driveAppointmentRepo.save({
    ...draft,
    prescriptionFile: new File(['%PDF-1.7\nlegacy'], 'receta-legacy.pdf', {
      type: 'application/pdf',
    }),
  });
  const legacyUpdated = await driveAppointmentRepo.save({
    ...legacy,
    attachmentUpdates: [{ id: '0', purchased: true, summary: 'Omeprazol 20 mg' }],
  });
  expect(legacyUpdated.prescription).toEqual({
    name: 'receta-legacy.pdf',
    mimeType: 'application/pdf',
    purchased: true,
    summary: 'Omeprazol 20 mg',
  });
  expect((await driveAppointmentRepo.get(legacyUpdated.id)).prescription).toEqual(
    legacyUpdated.prescription
  );
  await expect(
    (await driveAppointmentRepo.getPrescription(legacyUpdated)).text()
  ).resolves.toContain('legacy');

  const migrated = await driveAppointmentRepo.save({
    ...legacyUpdated,
    newAttachments: [{ id: 'ord-2', category: 'order', file: order }],
  });
  expect(migrated.attachments?.[0]).toMatchObject({
    id: '0',
    category: 'prescription',
    purchased: true,
    summary: 'Omeprazol 20 mg',
  });
});
