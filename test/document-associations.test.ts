import {expect, it, vi} from 'vitest';
import {driveAuth, driveStudyRepo} from '@data';
import {storage} from '@core/storage';
import {studies, studiesReady} from '@presentation/state/store';
import {addRemoteRaw, fakeDriveFile, SEED_JSON_ID, SEED_PDF_ID} from './fake-drive';
import {mountPage} from './page';

it('ignores legacy study documentIds, allows removing or deleting the target PDF, and unlinks Drive records on demand', async () => {
    addRemoteRaw('legacy-pdf', {
        title: 'Estudio PDF con vínculo',
        types: ['Otro'],
        documentIds: [SEED_PDF_ID],
    }, 'application/pdf');
    addRemoteRaw('legacy-json', {
        title: 'Estudio ficha con vínculo',
        types: ['Otro'],
        documentIds: [SEED_PDF_ID],
    }, 'application/json');
    addRemoteRaw('legacy-empty', {
        title: 'Estudio con array vacío',
        types: ['Otro'],
        documentIds: [],
    }, 'application/json');

    await driveAuth.signIn();
    const list = await driveStudyRepo.list({force: true});
    expect('documentIds' in (list.find(item => item.id === 'legacy-pdf') ?? {})).toBe(false);
    expect('documentIds' in (list.find(item => item.id === 'legacy-json') ?? {})).toBe(false);
    expect(driveStudyRepo.hasPendingLegacyDocumentLinks()).toBe(true);

    const source = await driveStudyRepo.get(SEED_PDF_ID);
    const updatedSource = await driveStudyRepo.save({
        ...source,
        driveFileId: source.id,
        removeReport: true,
    });
    expect(updatedSource.hasPdf).toBe(false);

    const updated = await driveStudyRepo.unlinkLegacyDocuments();
    expect(updated.map(item => item.id).sort()).toEqual(['legacy-json', 'legacy-pdf']);
    expect(driveStudyRepo.hasPendingLegacyDocumentLinks()).toBe(false);

    const cleanedPdfFile = fakeDriveFile('legacy-pdf')!;
    expect(JSON.parse(cleanedPdfFile.description)).not.toHaveProperty('documentIds');
    expect(cleanedPdfFile.content).toBe('PDF content');
    expect(cleanedPdfFile.version).toBe(2);

    const cleanedJsonFile = fakeDriveFile('legacy-json')!;
    expect(JSON.parse(cleanedJsonFile.description)).not.toHaveProperty('documentIds');
    expect(JSON.parse(cleanedJsonFile.content)).not.toHaveProperty('documentIds');
    expect(cleanedJsonFile.version).toBe(2);

    expect(fakeDriveFile('legacy-empty')?.version).toBe(1);
    expect(fakeDriveFile(SEED_JSON_ID)?.version).toBe(1);

    const cached = await storage.getStudy('legacy-json');
    expect(cached?.revision).toBe('2');
});

it('skips studies with pending outbox changes and unlinks them once unskipped', async () => {
    addRemoteRaw('legacy-linked', {
        title: 'Estudio pendiente',
        types: ['Otro'],
        documentIds: [SEED_PDF_ID],
    }, 'application/json');

    await driveAuth.signIn();
    await driveStudyRepo.list({force: true});

    expect(await driveStudyRepo.unlinkLegacyDocuments({skipStudyIds: new Set(['legacy-linked'])})).toEqual([]);
    expect(driveStudyRepo.hasPendingLegacyDocumentLinks()).toBe(true);
    expect(fakeDriveFile('legacy-linked')?.version).toBe(1);

    const cleaned = await driveStudyRepo.unlinkLegacyDocuments();
    expect(cleaned.map(item => item.id)).toEqual(['legacy-linked']);
    expect(driveStudyRepo.hasPendingLegacyDocumentLinks()).toBe(false);
    expect(JSON.parse(fakeDriveFile('legacy-linked')!.description)).not.toHaveProperty('documentIds');
});

it('automatically rewrites legacy linked studies in Drive when the app mounts', async () => {
    addRemoteRaw('legacy-auto', {
        title: 'Estudio heredado',
        types: ['Otro'],
        documentIds: [SEED_PDF_ID],
    }, 'application/json');

    await mountPage();
    await vi.waitFor(() => expect(studiesReady.value).toBe(true));
    await vi.waitFor(() => {
        expect(fakeDriveFile('legacy-auto')?.version).toBe(2);
        expect(studies.value.find(item => item.id === 'legacy-auto')?.revision).toBe('2');
    });

    expect(JSON.parse(fakeDriveFile('legacy-auto')!.description)).not.toHaveProperty('documentIds');
    expect(JSON.parse(fakeDriveFile('legacy-auto')!.content)).not.toHaveProperty('documentIds');
});
