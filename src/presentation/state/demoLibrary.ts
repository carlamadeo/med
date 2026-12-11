import {batch} from '@preact/signals';
import {DEFAULT_APPOINTMENT_TIME_ZONE} from '@domain/appointments';
import type {Appointment, Doctor, Episode, HealthProfile, MedicalEvent, Operation, Portal, Study} from '@domain/models';
import type {Reminder} from '@domain/reminders';
import {todayLocal} from '@domain/utils';
import {
    appointments, closeAppointmentEditor, directoriesReady, doctors, healthProfile, medicalEvents,
    newEpisodeRequested, operations, portals, reminderEditor, reminders, resetLibraryFilters,
    setIsLocalDemo, setIsSignedIn, setStudies, studiesReady, episodes,
} from './store';

function dateRelativeTo(today: string, days: number): string {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function makeDemoLibrary(today: string) {
    const date = (days: number) => dateRelativeTo(today, days);
    const studyDefaults = {
        driveFileId: '', driveModifiedTime: '', viewer: '', reportName: '', hasPdf: false, revision: '1',
    };
    const lab = {
        ...studyDefaults, doctor: 'Dr. Santiago Méndez', specialty: 'Clínica médica',
        portal: 'Laboratorio Central', types: ['Laboratorio'],
    };
    const studySamples: Study[] = [
        {
            ...studyDefaults, id: 'demo-1', title: 'Ecografía abdominal completa', date: '2024-03-15',
            doctor: 'Dra. Mariana López', portal: 'Centro Médico Belgrano', types: ['Ecografía'],
        },
        {
            ...lab, id: 'demo-2', title: 'Hemograma y perfil lipídico', date: date(-96),
            biomarkers: [
                {indicator: 'Glucosa', value: 95, unit: 'mg/dL', reference: '70-99'},
                {indicator: 'Colesterol total', value: 191, unit: 'mg/dL', reference: '<200'},
            ],
        },
        {
            ...lab, id: 'demo-laboratorio-control', title: 'Laboratorio de control', date: date(-18),
            biomarkers: [
                {indicator: 'Glucosa', value: 103, unit: 'mg/dL', reference: '70-99'},
                {indicator: 'Colesterol total', value: 178, unit: 'mg/dL', reference: '<200'},
            ],
        },
        {
            ...studyDefaults, id: 'demo-estudio-rodilla', title: 'Radiografía de rodilla', date: date(-48),
            doctor: 'Dra. Emilia Torres', specialty: 'Traumatología', portal: 'Centro Médico Belgrano',
            types: ['Radiografía'], operationId: 'demo-cirugia-rodilla',
        },
    ];
    const appointmentDefaults = {timeZone: DEFAULT_APPOINTMENT_TIME_ZONE, notes: '', cost: null, coverage: null, revision: '1'};
    const appointmentSamples: Appointment[] = [
        {
            ...appointmentDefaults, id: 'demo-turno-proximo', date: date(14), time: '11:30',
            professional: 'Dra. Emilia Torres', specialty: 'Traumatología', location: 'Centro Médico Belgrano',
            status: 'scheduled', calendarReminders: 'standard', reason: 'Control de rodilla',
            studyIds: ['demo-estudio-rodilla'],
        },
        {
            ...appointmentDefaults, id: 'demo-turno-por-cerrar', date: date(-4), time: '15:00',
            professional: 'Dra. Mariana López', specialty: 'Diagnóstico por imágenes',
            location: 'Centro Médico Belgrano', status: 'scheduled', reason: 'Revisión de estudios',
        },
        {
            ...appointmentDefaults, id: 'demo-turno-realizado', date: date(-20), time: '10:00',
            professional: 'Dr. Santiago Méndez', specialty: 'Clínica médica', location: 'Centro Médico Belgrano',
            status: 'completed', cost: 18000, coverage: 'partial', reimbursementStatus: 'pending',
            notes: 'Consulta de ejemplo. Se registró un laboratorio de control.',
            studyIds: ['demo-laboratorio-control'],
        },
    ];
    const portalSamples: Portal[] = [
        {
            id: 'demo-portal-belgrano', name: 'Centro Médico Belgrano', displayName: 'Centro Médico Belgrano',
            url: 'https://example.com/?portal=belgrano', notes: 'Portal de imágenes de prueba.', revision: '1',
        },
        {
            id: 'demo-portal-laboratorio', name: 'Laboratorio Central', displayName: 'Laboratorio Central',
            url: 'https://example.com/?portal=laboratorio', notes: 'Portal de resultados de prueba.', revision: '1',
        },
    ];
    const operationSamples: Operation[] = [{
        id: 'demo-cirugia-rodilla', name: 'Cirugía de rodilla', date: date(-42), type: 'Artroscopia',
        surgeon: 'Dra. Emilia Torres', institution: 'Centro Médico Belgrano',
        studyIds: ['demo-estudio-rodilla'], notes: 'Ejemplo de operación con una radiografía preoperatoria vinculada.',
        color: '', revision: '1',
    }];
    const eventSamples: MedicalEvent[] = [{
        id: 'demo-consulta-rodilla', kind: 'consultation', date: date(-11), doctor: 'Dra. Emilia Torres',
        specialty: 'Traumatología', notes: 'Consulta de seguimiento de ejemplo.',
        studyIds: ['demo-estudio-rodilla'], documentIds: [], revision: '1',
    }];
    const episodeSamples: Episode[] = [
        {
            id: 'demo-episodio-rodilla', illness: 'Molestia de rodilla',
            observations: [
                {date: date(-12), text: 'Molestia al caminar.', symptoms: [{name: 'Dolor de rodilla', intensity: 3}]},
                {date: date(-7), text: 'Menos molestia al subir escaleras.', symptoms: [{name: 'Dolor de rodilla', intensity: 1}]},
            ],
            medications: [], studyIds: ['demo-estudio-rodilla'], appointmentIds: ['demo-turno-proximo'],
            eventIds: ['demo-consulta-rodilla'], revision: '1',
        },
        {
            id: 'demo-episodio-resfrio', illness: 'Resfrío',
            observations: [
                {date: date(-37), text: 'Inicio de síntomas.', temperature: 37.6, symptoms: [{name: 'Congestión', intensity: 3}]},
                {date: date(-34), text: 'Síntomas resueltos.', symptoms: []},
            ],
            medications: [], closed: true, endDate: date(-34), revision: '1',
        },
    ];
    const doctorSamples: Doctor[] = [
        {id: 'demo-medica-torres', name: 'Dra. Emilia Torres', specialty: 'Traumatología', addresses: ['Centro Médico Belgrano'], revision: '1'},
        {id: 'demo-medico-mendez', name: 'Dr. Santiago Méndez', specialty: 'Clínica médica', addresses: ['Centro Médico Belgrano'], revision: '1'},
    ];
    const profile: HealthProfile = {
        id: 'demo-profile', fullName: 'Lucía Martínez (demo)', birthDate: '1988-07-14', bloodType: 'A+',
        allergies: ['Polen'], chronicConditions: [], regularMedications: [],
        preventiveChecks: [{id: 'demo-control-lab', name: 'Laboratorio anual', type: 'Laboratorio', intervalMonths: 12}],
        insuranceProvider: 'Cobertura de ejemplo', insurancePlan: 'Plan Demo', insuranceMemberId: 'DEMO-001',
        notes: 'Ficha ficticia para probar el resumen clínico.', revision: '1',
    };
    const reminderSamples: Reminder[] = [{
        id: 'demo-pedir-turno', revision: '1', source: {kind: 'booking'}, title: 'Pedir turno',
        professional: 'Dr. Santiago Méndez', specialty: 'Clínica médica', date: date(6), time: '09:30',
        timeZone: DEFAULT_APPOINTMENT_TIME_ZONE, completed: false, calendarStatus: 'synced',
    }];
    return {studySamples, appointmentSamples, portalSamples, operationSamples, eventSamples,
        episodeSamples, doctorSamples, profile, reminderSamples};
}

export function startDemoLibrary() {
    const sample = makeDemoLibrary(todayLocal());
    batch(() => {
        setStudies(sample.studySamples);
        appointments.value = sample.appointmentSamples;
        portals.value = sample.portalSamples;
        operations.value = sample.operationSamples;
        medicalEvents.value = sample.eventSamples;
        episodes.value = sample.episodeSamples;
        doctors.value = sample.doctorSamples;
        healthProfile.value = sample.profile;
        reminders.value = sample.reminderSamples;
        studiesReady.value = true;
        directoriesReady.value = true;
        setIsLocalDemo(true);
        setIsSignedIn(true);
    });
}

export function clearDemoLibrary() {
    batch(() => {
        setStudies([]);
        appointments.value = [];
        portals.value = [];
        operations.value = [];
        medicalEvents.value = [];
        episodes.value = [];
        doctors.value = [];
        healthProfile.value = null;
        reminders.value = [];
        reminderEditor.value = null;
        newEpisodeRequested.value = false;
        closeAppointmentEditor();
        resetLibraryFilters();
        studiesReady.value = false;
        directoriesReady.value = false;
        setIsLocalDemo(false);
        setIsSignedIn(false);
    });
}
