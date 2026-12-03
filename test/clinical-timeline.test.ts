import {describe, expect, it} from 'vitest';
import {buildClinicalTimeline, filterClinicalTimeline} from '@domain/clinical-timeline';
import type {Appointment, Episode, MedicalEvent, Operation, Study} from '@domain/models';

const now = new Date(2026, 10, 30, 12);

const studies: Study[] = [{
    id: 's1', title: 'Ecografía abdominal', date: '2025-03-10', types: ['Ecografía'], doctor: 'Dra. Lopez',
    specialty: 'Gastroenterología', portal: 'Hospital', viewer: '', reportName: '', hasPdf: false, driveFileId: 's1',
    driveModifiedTime: '', revision: '1',
}, {
    id: 's0', title: 'Sin fecha', date: '', types: [], doctor: '', portal: '', viewer: '', reportName: '',
    hasPdf: false, driveFileId: 's0', driveModifiedTime: '', revision: '1',
}];
const appointments: Appointment[] = [{
    id: 'a1', revision: '1', date: '2026-02-01', time: '09:00', timeZone: 'America/Argentina/Buenos_Aires',
    professional: 'Dr. Gomez', specialty: 'Cardiología', notes: '', status: 'completed', cost: null, coverage: null,
}];
const medicalEvents: MedicalEvent[] = [{
    id: 'e1', kind: 'prescription', date: '2026-02-03', doctor: 'Dr. Gomez', specialty: 'Cardiología', notes: 'Enalapril',
    studyIds: [], documentIds: [], revision: '1',
}];
const episodes: Episode[] = [{
    id: 'ep1', illness: 'Gripe', revision: '1', medications: [{name: 'Paracetamol'}],
    observations: [{date: '2026-06-01', text: '', symptoms: [{name: 'fiebre', intensity: 3}], temperature: 38.5}],
}];
const operations: Operation[] = [{
    id: 'o1', name: 'Apendicectomía', studyIds: [], color: '#000', date: '2024-08-15', surgeon: 'Dr. Ruiz',
}];

const timeline = () => buildClinicalTimeline({studies, appointments, medicalEvents, episodes, operations, now});

describe('clinical timeline', () => {
    it('merges every clinical record newest first and skips undated ones', () => {
        expect(timeline().map(item => `${item.kind}:${item.id}`)).toEqual([
            'episode:ep1', 'event:e1', 'appointment:a1', 'study:s1', 'operation:o1',
        ]);
    });

    it('includes prescriptions attached to an appointment alongside standalone prescriptions', () => {
        const appointment: Appointment = {...appointments[0]!, attachments: [
            {id: 'rx-1', name: 'receta.pdf', category: 'prescription', mimeType: 'application/pdf'},
            {id: 'order-1', name: 'orden.pdf', category: 'order', mimeType: 'application/pdf'},
        ]};
        const items = buildClinicalTimeline({studies, appointments: [appointment], medicalEvents, episodes, operations, now});
        expect(filterClinicalTimeline(items, {kind: 'prescription'}).map(item => item.key)).toEqual([
            'event:e1', 'prescription:a1:rx-1',
        ]);
    });

    it('filters by kind, year, specialty and free text', () => {
        const items = timeline();
        expect(filterClinicalTimeline(items, {kind: 'appointment'}).map(item => item.id)).toEqual(['a1']);
        expect(filterClinicalTimeline(items, {kind: 'prescription'}).map(item => item.id)).toEqual(['e1']);
        expect(filterClinicalTimeline(items, {year: '2024'}).map(item => item.id)).toEqual(['o1']);
        expect(filterClinicalTimeline(items, {specialty: 'cardiologia'}).map(item => item.id)).toEqual(['e1', 'a1']);
        expect(filterClinicalTimeline(items, {query: 'ecografia'}).map(item => item.id)).toEqual(['s1']);
        expect(filterClinicalTimeline(items, {query: 'paracetamol'}).map(item => item.id)).toEqual(['ep1']);
    });
});
