import JSZip from 'jszip';
import {h, render} from 'preact';
import {act} from 'preact/test-utils';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {buildBackupRestorePlan, parseBackupZip} from '@domain/backup-restore';
import {BackupRestoreDialog} from '@presentation/components/BackupRestoreDialog';
import {
    appointments,
    episodes,
    healthProfile,
    isLocalDemo,
    medicalEvents,
    operations,
    portals,
    doctors,
    setBackupRestoreOpen,
    setStudies,
    studies,
} from '@presentation/state/store';

async function buildSyntheticZip(): Promise<File> {
    const zip = new JSZip();
    const manifestStudies = [
        {
            id: 'st-old', driveFileId: 'st-old', title: 'Resonancia rodilla', date: '2026-04-15',
            types: ['Resonancia'], doctor: 'Dr. Sosa', specialty: 'Traumatología', portal: 'Portal Central',
            viewer: '', reportName: 'informe.pdf', driveModifiedTime: '', revision: '1', hasPdf: true,
            operationId: 'op-old', sourceAppointmentId: 'ap-old',
            biomarkers: [{indicator: 'Glucemia', value: 92, unit: 'mg/dL'}],
        },
        {
            id: 'st-dup', driveFileId: 'st-dup', title: 'Estudio ya existente', date: '2026-01-05',
            types: ['Análisis'], doctor: 'Dra. Ruiz', portal: '', viewer: '', reportName: '',
            hasPdf: false, driveModifiedTime: '', revision: '1',
        },
    ];
    zip.file('manifest.json', JSON.stringify({
        version: 1,
        exportedAt: '2026-05-01T12:00:00Z',
        studies: manifestStudies,
    }));
    zip.file('operations.json', JSON.stringify([
        {id: 'op-old', name: 'Cirugía rodilla', date: '2025-02-10', studyIds: ['st-old']},
    ]));
    zip.file('portals.json', JSON.stringify([
        {id: 'po-old', name: 'Portal Central', url: 'https://portal.example.org'},
    ]));
    zip.file('doctors.json', JSON.stringify([
        {id: 'do-old', name: 'Dr. Sosa', specialty: 'Traumatología', addresses: []},
    ]));
    zip.file('appointments.json', JSON.stringify([{
        id: 'ap-old', date: '2026-04-10', time: '09:00', timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dr. Sosa', notes: '', status: 'completed', cost: null, coverage: null,
    }]));
    zip.file('medical-events.json', JSON.stringify([{
        id: 'ev-old', date: '2026-04-16', type: 'consultation', summary: 'Control post estudio',
        studyIds: ['st-old'], documentIds: [],
    }]));
    zip.file('episodes.json', JSON.stringify([{
        id: 'ep-old', illness: 'Dolor de rodilla', observations: [], medications: [],
        studyIds: ['st-old'], appointmentIds: ['ap-old'], eventIds: ['ev-old'],
    }]));
    zip.file('health-profile.json', JSON.stringify({
        id: 'prof-old', revision: '1', fullName: 'Ana Prueba',
        allergies: ['Penicilina'], chronicConditions: [], regularMedications: [],
    }));
    zip.file('pdfs/st-old.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]));
    const blob = await zip.generateAsync({type: 'blob'});
    return new File([blob], 'respaldo-test.zip', {type: 'application/zip'});
}

describe('backup-restore domain and dialog', () => {
    const root = document.createElement('div');

    beforeEach(() => {
        isLocalDemo.value = true;
        setStudies([{
            id: 'existing-1', driveFileId: 'existing-1', title: 'Estudio ya existente', date: '2026-01-05',
            types: ['Análisis'], doctor: 'Dra. Ruiz', portal: '', viewer: '', reportName: '',
            hasPdf: false, driveModifiedTime: '', revision: '1',
        }]);
        operations.value = [];
        portals.value = [];
        doctors.value = [];
        appointments.value = [];
        medicalEvents.value = [];
        episodes.value = [];
        healthProfile.value = null;
        HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
            this.setAttribute('open', '');
        };
        HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
            this.removeAttribute('open');
        };
        document.body.append(root);
    });

    afterEach(async () => {
        await act(() => render(null, root));
        root.remove();
        setBackupRestoreOpen(false);
        isLocalDemo.value = false;
        setStudies([]);
        operations.value = [];
        portals.value = [];
        doctors.value = [];
        appointments.value = [];
        medicalEvents.value = [];
        episodes.value = [];
        healthProfile.value = null;
    });

    it('parses a backup ZIP, deduplicates existing studies, and builds remap plan', async () => {
        const file = await buildSyntheticZip();
        const archive = await parseBackupZip(file);
        const plan = buildBackupRestorePlan(archive, {
            studies: studies.value,
            operations: [],
            portals: [],
            doctors: [],
            medicalEvents: [],
            episodes: [],
            appointments: [],
            healthProfile: null,
        });
        expect(plan.studies.items).toHaveLength(1);
        expect(plan.studies.skipped).toBe(1);
        expect(plan.idMap.studies.get('st-dup')).toBe('existing-1');
        expect(archive.attachments.get('st-old')?.mimeType).toBe('application/pdf');
    });

    it('restores a ZIP into local demo state without duplicating existing studies', async () => {
        const file = await buildSyntheticZip();
        const onRestored = vi.fn();
        await act(async () => {
            render(h(BackupRestoreDialog, {onRestored}), root);
            setBackupRestoreOpen(true);
        });
        const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
        Object.defineProperty(input, 'files', {value: [file], configurable: true});
        await act(async () => {
            input.dispatchEvent(new Event('change', {bubbles: true}));
        });
        await vi.waitFor(() => {
            expect(root.textContent).toContain('Estudios: 1 nuevos (1 ya existentes)');
        });

        const restoreBtn = [...root.querySelectorAll('button')].find(btn => btn.textContent?.startsWith('Restaurar ('))!;
        await act(async () => {
            restoreBtn.click();
        });

        await vi.waitFor(() => {
            expect(root.textContent).toContain('Se restauraron 8 registros sin duplicados.');
        });
        expect(studies.value).toHaveLength(2);
        const importedStudy = studies.value.find(item => item.title === 'Resonancia rodilla')!;
        expect(importedStudy.operationId).toBe(operations.value[0]?.id);
        expect(episodes.value[0]?.studyIds).toContain(importedStudy.id);
        expect(healthProfile.value?.fullName).toBe('Ana Prueba');
    });
});
