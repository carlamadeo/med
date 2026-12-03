import type {Appointment, Doctor, Episode, MedicalEvent, Medication, Operation, Portal, Study, ViewMode} from './models';
import {formatStudyDate} from './library';
import {APPOINTMENT_ATTACHMENT_CATEGORIES, appointmentAttachments, appointmentStatus} from './appointments';

export type ArchiveSearchKind = 'study' | 'portal' | 'appointment' | 'doctor' | 'episode' | 'medication' | 'operation' | 'event';

export interface ArchiveSearchResult {
    key: string;
    kind: ArchiveSearchKind;
    title: string;
    subtitle: string;
    meta: string;
    view: ViewMode;
    study?: Study;
    portal?: Portal;
    appointment?: Appointment;
}

interface SearchArchiveInput {
    studies: readonly Study[];
    portals: readonly Portal[];
    appointments: readonly Appointment[];
    doctors?: readonly Doctor[];
    episodes?: readonly Episode[];
    medications?: readonly Medication[];
    operations?: readonly Operation[];
    medicalEvents?: readonly MedicalEvent[];
    consultationMode?: boolean;
    query: string;
    now?: Date;
}

const statusLabels: Record<ReturnType<typeof appointmentStatus>, string> = {
    upcoming: 'Próximo',
    overdue: 'Vencido',
    completed: 'Realizado',
    cancelled: 'Cancelado',
    absent: 'No asistí',
};

export function normalizeSearch(value: string): string {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

function score(value: string, query: string): number {
    const normalized = normalizeSearch(value);
    if (!normalized) return -1;
    if (normalized === query) return 0;
    if (normalized.startsWith(query)) return 1;
    if (normalized.includes(query)) return 2;
    return -1;
}

function bestScore(values: readonly string[], query: string): number {
    let best = -1;
    for (const value of values) {
        const current = score(value, query);
        if (current >= 0 && (best < 0 || current < best)) best = current;
    }
    return best;
}

function matchesAllTerms(values: readonly string[], terms: readonly string[]): boolean {
    const normalized = values.map(normalizeSearch);
    return terms.every((term) => normalized.some((value) => value.includes(term)));
}

export function searchArchive({
                                  studies,
                                  portals,
                                  appointments,
                                  doctors = [],
                                  episodes = [],
                                  medications = [],
                                  operations = [],
                                  medicalEvents = [],
                                  consultationMode = false,
                                  query,
                                  now = new Date()
                              }: SearchArchiveInput): ArchiveSearchResult[] {
    const normalized = normalizeSearch(query);
    if (!normalized) return [];
    const terms = normalized.split(/\s+/).filter(Boolean);

    const matches = (fields: readonly string[]) => bestScore(fields, normalized) >= 0 || matchesAllTerms(fields, terms);
    const privateField = (value?: string) => consultationMode ? '' : value ?? '';
    const studyResults: ArchiveSearchResult[] = [];
    for (const study of studies) {
        const fields = [study.title, study.doctor, study.specialty ?? '', study.portal, study.types.join(' '), study.reportName, study.date, formatStudyDate(study.date)];
        const titleScore = bestScore([study.title], normalized);
        const fieldScore = bestScore(fields, normalized);
        if (titleScore < 0 && fieldScore < 0 && !matchesAllTerms(fields, terms)) continue;
        studyResults.push({
            key: `study:${study.id}`,
            kind: 'study',
            title: study.title,
            subtitle: `${formatStudyDate(study.date)}${study.doctor ? ` · ${study.doctor}` : ''}`,
            meta: study.types.join(', ') || 'Sin tipo',
            view: 'cronologia',
            study,
        });
    }
    studyResults.sort((a, b) => (b.study?.date ?? '').localeCompare(a.study?.date ?? ''));

    const portalResults: ArchiveSearchResult[] = [];
    for (const portal of portals) {
        const fields = [portal.displayName, portal.name, portal.url, privateField(portal.notes)];
        if (bestScore(fields, normalized) < 0 && !matchesAllTerms(fields, terms)) continue;
        portalResults.push({
            key: `portal:${portal.id ?? portal.name}`,
            kind: 'portal',
            title: portal.displayName,
            subtitle: portal.url,
            meta: privateField(portal.notes) || 'Portal guardado',
            view: 'cronologia',
            portal,
        });
    }
    portalResults.sort((a, b) => a.title.localeCompare(b.title, 'es-AR'));

    const appointmentResults: ArchiveSearchResult[] = [];
    for (const appointment of appointments) {
        const status = appointmentStatus(appointment, now);
        const fields = [appointment.professional, appointment.specialty ?? '', appointment.location ?? '',
            privateField(appointment.reason), privateField(appointment.notes),
            ...appointmentAttachments(appointment).flatMap(item => [item.name, APPOINTMENT_ATTACHMENT_CATEGORIES[item.category]]),
            appointment.date, appointment.time, appointment.timeZone, statusLabels[status]];
        if (bestScore(fields, normalized) < 0 && !matchesAllTerms(fields, terms)) continue;
        appointmentResults.push({
            key: `appointment:${appointment.id}`,
            kind: 'appointment',
            title: appointment.professional || 'Turno médico',
            subtitle: `${appointment.date} · ${appointment.time}`,
            meta: [appointment.specialty, statusLabels[status]].filter(Boolean).join(' · '),
            view: 'turnos',
            appointment,
        });
    }
    appointmentResults.sort((a, b) => (b.appointment?.date ?? '').localeCompare(a.appointment?.date ?? ''));

    const additionalResults: ArchiveSearchResult[] = [];
    function add(record: ArchiveSearchResult, fields: string[]) {
        if (matches([record.title, record.subtitle, record.meta, ...fields])) additionalResults.push(record);
    }

    for (const doctor of doctors) {
        add({
            key: `doctor:${doctor.id}`, kind: 'doctor', title: doctor.name,
            subtitle: doctor.specialty ?? '', meta: 'Profesional', view: 'medicos',
        }, doctor.addresses);
    }
    for (const operation of operations) {
        add({
            key: `operation:${operation.id}`, kind: 'operation', title: operation.name,
            subtitle: [operation.surgeon, operation.institution].filter(Boolean).join(' · '),
            meta: operation.date ? formatStudyDate(operation.date) : 'Operación', view: 'operaciones',
        }, [operation.type ?? '', operation.date ?? '', privateField(operation.notes)]);
    }
    for (const event of medicalEvents) {
        const label = event.kind === 'prescription' ? 'Receta' : 'Consulta sin turno';
        add({
            key: `event:${event.id}`, kind: 'event', title: event.doctor || label,
            subtitle: formatStudyDate(event.date), meta: label, view: 'turnos',
        }, [event.date, event.specialty ?? '', privateField(event.notes)]);
    }

    function addMedication(item: Medication, id: string, view: 'perfil' | 'episodios', subtitle: string) {
        if (!item.name.trim() || !matches([item.name, item.frequency ?? '', privateField(item.instructions)])) return;
        additionalResults.push({
            key: `medication:${id}`, kind: 'medication', title: item.name,
            subtitle, meta: 'Medicación', view,
        });
    }
    for (const [index, item] of medications.entries()) {
        addMedication(item, `profile:${index}`, 'perfil', 'Medicación permanente');
    }
    for (const episode of episodes) {
        const symptoms = episode.observations.flatMap(observation => observation.symptoms.map(symptom => symptom.name));
        add({
            key: `episode:${episode.id}`, kind: 'episode', title: episode.illness,
            subtitle: episode.endDate ? formatStudyDate(episode.endDate) : '', meta: 'Episodio', view: 'episodios',
        }, [...symptoms, ...episode.observations.map(observation => privateField(observation.text))]);
        for (const [index, item] of episode.medications.entries()) {
            addMedication(item, `episode:${episode.id}:${index}`, 'episodios', episode.illness);
        }
    }
    return [...studyResults, ...portalResults, ...appointmentResults, ...additionalResults];
}
