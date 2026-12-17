import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {storage} from '@core/storage';
import {driveAuth, driveProfileRepo, DriveConflictError} from '@data';
import {Outbox} from '@data/outbox';
import {ageFromBirthDate, currentMedications, parseLineList} from '@domain/health-profile';
import {todayLocal} from '@domain/utils';
import {HealthProfileView} from '@presentation/components/HealthProfileView';
import {
    episodes,
    healthProfile,
    isLocalDemo,
    pendingChanges,
    studies,
    visibleHealthProfile,
} from '@presentation/state/store';
import {fakeDriveFile, resetFakeDrive, touchRemote} from './fake-drive';

const baseDraft = {
    fullName: 'Ana Prueba',
    birthDate: '1990-05-20',
    bloodType: '0+',
    allergies: ['Penicilina'],
    chronicConditions: ['Asma'],
    regularMedications: [{name: 'Salbutamol', frequency: 'a demanda'}],
};

describe('health profile domain helpers', () => {
    it('computes the age around the birthday', () => {
        expect(ageFromBirthDate('1990-05-20', new Date(2026, 4, 19))).toBe(35);
        expect(ageFromBirthDate('1990-05-20', new Date(2026, 4, 20))).toBe(36);
        expect(ageFromBirthDate(undefined)).toBeNull();
        expect(ageFromBirthDate('2999-01-01')).toBeNull();
    });

    it('parses one item per line without duplicates', () => {
        expect(parseLineList(' Penicilina \n\npenicilina\nLátex ')).toEqual(['Penicilina', 'Látex']);
    });

    it('combines permanent and active episode medication once', () => {
        const meds = currentMedications({regularMedications: [{name: 'Enalapril'}, {name: 'Paracetamol'}]}, [
            {id: '1', illness: 'Gripe', revision: '1', observations: [], medications: [{name: 'paracetamol'}, {name: 'Ibuprofeno'}]},
            {id: '2', illness: 'Otitis', revision: '1', closed: true, observations: [], medications: [{name: 'Amoxicilina'}]},
        ]);
        expect(meds.map(item => [item.name, item.source])).toEqual([
            ['Enalapril', 'permanent'], ['Paracetamol', 'permanent'], ['Ibuprofeno', 'episode'],
        ]);
    });
});

describe('health profile repository', () => {
    beforeEach(async () => {
        resetFakeDrive();
        await storage.clearStudyCache();
        await driveAuth.signOut();
        await driveAuth.signIn();
    });

    it('creates, reads and updates the single profile with revision checks', async () => {
        expect(await driveProfileRepo.getProfile()).toBeNull();
        const created = await driveProfileRepo.save(baseDraft);
        expect(await driveProfileRepo.getProfile()).toMatchObject({id: created.id, fullName: 'Ana Prueba', bloodType: '0+'});
        const updated = await driveProfileRepo.save({...created, allergies: ['Penicilina', 'Látex']});
        expect(updated.allergies).toEqual(['Penicilina', 'Látex']);
        touchRemote(updated.id);
        await expect(driveProfileRepo.save({...updated, notes: 'Cambio viejo'})).rejects.toBeInstanceOf(DriveConflictError);
    });

    it('recovers an explicitly trashed profile and rejects a stale revision', async () => {
        const profile = await driveProfileRepo.save(baseDraft);
        const remote = fakeDriveFile(profile.id)!;
        remote.trashed = true;
        remote.explicitlyTrashed = true;
        touchRemote(profile.id);
        const [deleted] = await driveProfileRepo.listDeleted();
        expect(deleted).toMatchObject({id: profile.id, recoverable: true});
        await expect(driveProfileRepo.restore(profile.id, profile.revision)).rejects.toBeInstanceOf(DriveConflictError);
        const restored = await driveProfileRepo.restore(profile.id, deleted!.revision);
        expect(restored).toMatchObject({id: profile.id, fullName: profile.fullName});
        expect(await driveProfileRepo.restore(profile.id, deleted!.revision)).toEqual(restored);
        expect(await driveProfileRepo.listDeleted()).toEqual([]);
    });

    it('allows a reserved creation to be retried and preserves an active profile', async () => {
        const draft = {...baseDraft, createId: 'profile-reserved'};
        const profile = await driveProfileRepo.save(draft);
        expect(await driveProfileRepo.save(draft)).toEqual(profile);
        await expect(driveProfileRepo.save({...baseDraft, fullName: 'Otro nombre'})).rejects.toBeInstanceOf(DriveConflictError);
    });

    it('rejects an invalid birth date', async () => {
        await expect(driveProfileRepo.save({...baseDraft, birthDate: '2026-13-45'})).rejects.toThrow('fecha de nacimiento');
    });

    it('preserves preventiveChecks when an update omits them', async () => {
        const created = await driveProfileRepo.save({
            ...baseDraft,
            preventiveChecks: [{id: 'chk-1', name: 'Control anual', type: 'Análisis', intervalMonths: 12}],
        });
        const updated = await driveProfileRepo.save({
            id: created.id,
            revision: created.revision,
            fullName: 'Ana Actualizada',
            allergies: created.allergies,
            chronicConditions: created.chronicConditions,
            regularMedications: created.regularMedications,
        });
        expect(updated.fullName).toBe('Ana Actualizada');
        expect(updated.preventiveChecks).toEqual([{id: 'chk-1', name: 'Control anual', type: 'Análisis', intervalMonths: 12}]);
    });

    it('queues a profile save offline and shows it as pending', async () => {
        const outbox = new Outbox();
        const owner = await driveAuth.getAccountId();
        await outbox.enqueueProfileSave(owner, baseDraft);
        await expect(outbox.enqueueProfileSave(owner, baseDraft)).rejects.toThrow('ya tiene un cambio pendiente');
        pendingChanges.value = await outbox.list(owner);
        try {
            expect(visibleHealthProfile.value).toMatchObject({fullName: 'Ana Prueba', syncStatus: 'pending'});
        } finally {
            pendingChanges.value = [];
        }
    });
});

describe('HealthProfileView', () => {
    const root = document.createElement('div');

    beforeEach(() => {
        isLocalDemo.value = true;
        healthProfile.value = null;
        studies.value = [];
        episodes.value = [{
            id: 'ep', illness: 'Gripe', revision: '1', observations: [], medications: [{name: 'Paracetamol'}],
        }];
        document.body.append(root);
    });

    afterEach(() => {
        render(null, root);
        root.remove();
        isLocalDemo.value = false;
        healthProfile.value = null;
        episodes.value = [];
    });

    it('saves the profile in the local demo and prints a one-page summary', async () => {
        await act(() => render(h(HealthProfileView, {}), root));
        expect(root.querySelector('.health-profile-form')).toBeNull();
        await act(() => [...root.querySelectorAll('button')].find(button => button.textContent?.includes('Editar ficha médica'))!.click());
        const form = root.querySelector<HTMLFormElement>('.health-profile-form')!;
        (form.elements.namedItem('fullName') as HTMLInputElement).value = 'Ana Prueba';
        (form.elements.namedItem('bloodType') as HTMLSelectElement).value = 'A+';
        (form.elements.namedItem('allergies') as HTMLTextAreaElement).value = 'Penicilina\nLátex';
        await act(async () => {
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });
        await vi.waitFor(() => expect(healthProfile.value).toMatchObject({
            fullName: 'Ana Prueba', bloodType: 'A+', allergies: ['Penicilina', 'Látex'],
        }));
        expect(root.textContent).toContain('Ficha guardada');
        expect(root.querySelector('.health-profile-form')).toBeNull();
        expect(root.querySelector('.profile-read')?.textContent).toContain('Penicilina, Látex');

        HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
            this.setAttribute('open', '');
        };
        const print = [...root.querySelectorAll('button')].find(button => button.textContent?.includes('Imprimir resumen'))!;
        await act(() => print.click());
        const dialog = root.querySelector('.clinical-summary-dialog')!;
        expect(dialog.textContent).toContain('Ana Prueba');
        expect(dialog.textContent).toContain('Penicilina, Látex');
        expect(dialog.textContent).toContain('Paracetamol');
        expect(document.querySelector('body > .clinical-summary-print-output')?.textContent).toContain('Ana Prueba');
    });

    it('discards edits on cancel and keeps the saved profile visible', async () => {
        healthProfile.value = {...baseDraft, id: 'profile', revision: '1'};
        await act(() => render(h(HealthProfileView, {}), root));
        const button = (text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.includes(text))!;
        await act(() => button('Editar ficha médica').click());
        const name = root.querySelector<HTMLInputElement>('input[name="fullName"]')!;
        name.value = 'Nombre sin guardar';
        await act(() => button('Cancelar').click());
        expect(root.querySelector('.health-profile-form')).toBeNull();
        expect(root.querySelector('.profile-read')?.textContent).toContain('Ana Prueba');
        expect(healthProfile.value?.fullName).toBe('Ana Prueba');
    });

    it('adds and persists preventive checks in the local demo', async () => {
        studies.value = [{
            id: 'st-lab',
            driveFileId: 'st-lab',
            title: 'Hemograma completo',
            date: todayLocal(),
            types: ['Análisis'],
            doctor: 'Dra. Gómez',
            specialty: 'Clínica Médica',
            portal: '',
            viewer: '',
            reportName: '',
            hasPdf: false,
            driveModifiedTime: '',
            revision: '1',
        }];
        await act(() => render(h(HealthProfileView, {}), root));
        expect(root.querySelector('.health-profile-form')).toBeNull();
        await act(() => [...root.querySelectorAll('button')].find(button => button.textContent?.includes('Editar ficha médica'))!.click());
        const addBtn = [...root.querySelectorAll('button')].find(b => b.textContent?.includes('+ Control preventivo'))!;
        await act(() => addBtn.click());
        const nameInput = root.querySelector<HTMLInputElement>('input[aria-label="Nombre del control preventivo"]')!;
        const typeInput = root.querySelector<HTMLInputElement>('input[aria-label="Tipo de estudio del control"]')!;
        const monthsInput = root.querySelector<HTMLInputElement>('input[aria-label="Frecuencia en meses"]')!;
        await act(() => {
            nameInput.value = 'Laboratorio anual';
            nameInput.dispatchEvent(new Event('input', {bubbles: true}));
            typeInput.value = 'Análisis';
            typeInput.dispatchEvent(new Event('input', {bubbles: true}));
            monthsInput.value = '12';
            monthsInput.dispatchEvent(new Event('input', {bubbles: true}));
        });
        expect(root.textContent).toContain('Al día');
        const form = root.querySelector<HTMLFormElement>('.health-profile-form')!;
        await act(async () => {
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });
        await vi.waitFor(() => expect(healthProfile.value?.preventiveChecks).toMatchObject([
            {name: 'Laboratorio anual', type: 'Análisis', intervalMonths: 12},
        ]));
    });
});
