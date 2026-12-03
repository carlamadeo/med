import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {driveAuth, driveDoctorRepo, drivePortalRepo, driveStudyRepo} from '@data';
import {Outbox} from '@data/outbox';
import {doctors, pendingChanges, portals, setStudies, studies} from '@presentation/state/store';
import {editStudyBatch, renameDoctorAndStudies, renamePortalAndStudies} from '@presentation/utils/studyBatch';
import {fakeDriveFile, SEED_JSON_ID, SEED_PDF_ID, touchRemote} from './fake-drive';

beforeEach(async () => {
    await driveAuth.signOut();
    await driveAuth.signIn();
    setStudies(await driveStudyRepo.list({force: true}));
});

afterEach(async () => {
    const owner = driveAuth.cachedAccountId();
    const outbox = new Outbox();
    if (owner) for (const entry of await outbox.list(owner)) await outbox.discard(owner, entry.id!);
    setStudies([]);
    doctors.value = [];
    portals.value = [];
    pendingChanges.value = [];
    await driveAuth.signOut();
    vi.unstubAllGlobals();
});

it('edits metadata, keeps the attachment and reports a stale revision independently', async () => {
    const current = [...studies.value];
    touchRemote(SEED_JSON_ID);
    const result = await editStudyBatch(current, {portal: 'Hospital Nuevo'});
    expect(result.changed).toBe(1);
    expect(result.failures.map(failure => failure.study.id)).toEqual([SEED_JSON_ID]);
    expect(await driveStudyRepo.get(SEED_PDF_ID)).toMatchObject({
        portal: 'Hospital Nuevo', hasPdf: true, reportName: 'Informe.pdf',
        viewer: 'https://portal.hospital.com/viewer/123', types: ['Ecografía'],
    });
    expect(fakeDriveFile(SEED_PDF_ID)?.content).toBe('PDF content');
});

it('queues metadata edits offline for the verified account', async () => {
    await driveAuth.getAccountId();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('navigator', new Proxy(navigator, {
        get(target, prop) {
            return prop === 'locks'
                ? {request: (_name: string, callback: () => Promise<unknown>) => callback()}
                : Reflect.get(target, prop, target);
        },
    }));
    const result = await editStudyBatch([...studies.value], {specialty: 'Clínica médica'});
    expect(result).toMatchObject({changed: 2, queued: true, failures: []});
    expect(pendingChanges.value.map(entry => entry.draft?.specialty)).toEqual(['Clínica médica', 'Clínica médica']);
});

it('unifies doctors and combines their addresses after moving linked studies', async () => {
    const from = await driveDoctorRepo.save({name: 'Dra. Ana Pérez', addresses: ['Calle A']});
    const to = await driveDoctorRepo.save({name: 'Dra. Pérez', addresses: ['Calle B'], defaultAddress: 'Calle B'});
    doctors.value = [from, to];
    await renameDoctorAndStudies(from, to.name, to);
    expect(await driveStudyRepo.get(SEED_PDF_ID)).toMatchObject({doctor: to.name});
    expect(await driveDoctorRepo.list()).toMatchObject([{
        id: to.id, addresses: ['Calle B', 'Calle A'], defaultAddress: 'Calle B',
    }]);
});

it('retains the portal record if a linked study cannot be moved', async () => {
    const portal = await drivePortalRepo.save({name: 'Hospital Central', displayName: 'Hospital Central', url: ''});
    portals.value = [portal];
    touchRemote(SEED_PDF_ID);
    await expect(renamePortalAndStudies(portal, 'Hospital Nuevo')).rejects.toThrow('No se cambió el directorio');
    expect(await drivePortalRepo.list()).toMatchObject([{id: portal.id, name: portal.name}]);
});
