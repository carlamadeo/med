import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {expect, it} from 'vitest';
import {DriveConflictError, driveAuth, driveMedicalEventRepo, driveStudyRepo} from '@data';
import {MedicalEvents} from '@presentation/components/MedicalEvents';
import {medicalEvents} from '@presentation/state/store';
import {touchRemote} from './fake-drive';

it('creates and updates a consultation while rejecting stale revisions', async () => {
    await driveAuth.signIn();
    const event = await driveMedicalEventRepo.save({
        kind: 'consultation',
        date: '2024-01-01',
        doctor: 'Dra. Prueba',
        specialty: '  Cardiología  ',
        notes: 'Nota',
        studyIds: ['study-1'],
        documentIds: []
    });
    expect((await driveMedicalEventRepo.list()).find((item) => item.id === event.id)).toMatchObject({
        kind: 'consultation',
        specialty: 'Cardiología',
        studyIds: ['study-1']
    });
    const updated = await driveMedicalEventRepo.save({...event, specialty: 'Clínica médica', notes: 'Actualizada'});
    expect(updated.revision).not.toBe(event.revision);
    expect((await driveMedicalEventRepo.get(event.id)).specialty).toBe('Clínica médica');
    const cleared = await driveMedicalEventRepo.save({...updated, specialty: ''});
    expect((await driveMedicalEventRepo.get(event.id)).specialty).toBeUndefined();
    touchRemote(event.id);
    await expect(driveMedicalEventRepo.save({...cleared, notes: 'Antigua'})).rejects.toBeInstanceOf(DriveConflictError);
});

it('does not remove a study or its PDF while an event references them', async () => {
    await driveAuth.signIn();
    const study = await driveStudyRepo.get('study-1');
    await driveMedicalEventRepo.save({
        kind: 'consultation',
        date: '2024-01-01',
        doctor: '',
        notes: '',
        studyIds: ['study-1'],
        documentIds: ['study-1']
    });
    await expect(driveStudyRepo.delete(study.id, study.revision)).rejects.toThrow('evento');
});

it('renders pluralized non-zero attachment counts and icon action buttons', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    medicalEvents.value = [
        {
            id: 'ev-one',
            kind: 'consultation',
            date: '2024-02-01',
            doctor: 'Dra. Uno',
            notes: '',
            studyIds: ['s1'],
            documentIds: ['d1'],
            revision: '1',
        },
        {
            id: 'ev-empty',
            kind: 'prescription',
            date: '2024-02-02',
            doctor: 'Dr. Dos',
            notes: '',
            studyIds: [],
            documentIds: [],
            revision: '1',
        },
    ];
    try {
        await act(() => render(h(MedicalEvents, {query: '', onRetryDirectories: async () => {}}), root));
        const cards = [...root.querySelectorAll('.event-card')];
        expect(cards).toHaveLength(2);
        // Sorted date-desc: ev-empty (2024-02-02) first, ev-one (2024-02-01) second
        expect(cards[0]!.querySelector('.event-foot .count-badge')).toBeNull();
        expect(cards[1]!.querySelector('.event-foot .count-badge')?.textContent).toBe('1 estudio · 1 documento');
        expect(cards[1]!.querySelector('button[aria-label="Editar"]')).not.toBeNull();
        expect(cards[1]!.querySelector('button[aria-label="Eliminar"]')).not.toBeNull();
    } finally {
        render(null, root);
        root.remove();
        medicalEvents.value = [];
    }
});
