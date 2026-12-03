import {cleanBiomarkers, cleanPreventiveChecks, cleanReimbursementStatus} from './health-tracking';
import {cleanSpecialty, normalizeDoctorName} from './library';
import type {
    Appointment,
    AppointmentDraft,
    Doctor,
    DoctorDraft,
    Episode,
    EpisodeDraft,
    HealthProfile,
    HealthProfileDraft,
    MedicalEvent,
    MedicalEventDraft,
    Operation,
    OperationDraft,
    Portal,
    PortalDraft,
    Study,
    StudyDraft,
} from './models';
import {isValidDate, normalize} from './utils';

export interface ParsedBackupArchive {
    studies: Array<Partial<Study> & { title: string; date: string }>;
    operations: Operation[];
    portals: Portal[];
    doctors: Doctor[];
    medicalEvents: MedicalEvent[];
    episodes: Episode[];
    appointments: Appointment[];
    healthProfile: HealthProfile | null;
    attachments: Map<string, { fileName: string; mimeType: 'application/pdf' | 'image/jpeg' | 'image/png'; bytes: Uint8Array }>;
}

export interface BackupExistingArchive {
    studies: readonly Study[];
    operations: readonly Operation[];
    portals: readonly Portal[];
    doctors: readonly Doctor[];
    medicalEvents: readonly MedicalEvent[];
    episodes: readonly Episode[];
    appointments: readonly Appointment[];
    healthProfile: HealthProfile | null;
}

export interface BackupRestorePlan {
    operations: { items: Array<{ oldId: string; draft: OperationDraft }>; skipped: number };
    portals: { items: Array<{ draft: PortalDraft }>; skipped: number };
    doctors: { items: Array<{ draft: DoctorDraft }>; skipped: number };
    appointments: { items: Array<{ oldId: string; draft: AppointmentDraft }>; skipped: number };
    studies: { items: Array<{ oldId: string; draft: StudyDraft; attachmentKey?: string }>; skipped: number };
    medicalEvents: { items: Array<{ oldId: string; draft: MedicalEventDraft }>; skipped: number };
    episodes: { items: Array<{ draft: EpisodeDraft }>; skipped: number };
    healthProfile: { draft: HealthProfileDraft | null; skipped: number };
    idMap: {
        operations: Map<string, string>;
        appointments: Map<string, string>;
        studies: Map<string, string>;
        medicalEvents: Map<string, string>;
    };
}

function asArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? value as T[] : [];
}

function studyDedupeKey(title: string, date: string): string {
    return `${date}|${normalize(title)}`;
}

function appointmentDedupeKey(ap: Pick<Appointment, 'date' | 'time' | 'professional'>): string {
    return `${ap.date}|${ap.time}|${normalize(ap.professional ?? '')}`;
}

function eventDedupeKey(ev: Pick<MedicalEvent, 'kind' | 'date' | 'doctor' | 'notes'>): string {
    return `${ev.kind}|${ev.date}|${normalize(ev.doctor)}|${normalize(ev.notes)}`;
}

function episodeDedupeKey(ep: Pick<Episode, 'illness' | 'observations' | 'endDate'>): string {
    const firstDate = ep.observations.map(item => item.date).filter(Boolean).sort()[0] ?? '';
    return `${normalize(ep.illness)}|${firstDate}|${ep.endDate ?? ''}`;
}

export function buildBackupRestorePlan(
    archive: ParsedBackupArchive,
    existing: BackupExistingArchive,
): BackupRestorePlan {
    const operationIdMap = new Map<string, string>();
    const appointmentIdMap = new Map<string, string>();
    const studyIdMap = new Map<string, string>();
    const eventIdMap = new Map<string, string>();

    const operationsToCreate: Array<{ oldId: string; draft: OperationDraft }> = [];
    let skippedOperations = 0;
    for (const op of archive.operations) {
        if (!op.name?.trim()) continue;
        const match = existing.operations.find(item =>
            (op.id && item.id === op.id) ||
            (normalize(item.name) === normalize(op.name) && (item.date ?? '') === (op.date ?? '')),
        );
        if (match) {
            if (op.id) operationIdMap.set(op.id, match.id);
            skippedOperations++;
            continue;
        }
        operationsToCreate.push({
            oldId: op.id,
            draft: {
                name: op.name.trim(),
                color: op.color,
                date: isValidDate(op.date) ? op.date : undefined,
                surgeon: op.surgeon,
                institution: op.institution,
                type: op.type,
                notes: op.notes,
            },
        });
    }

    const portalsToCreate: Array<{ draft: PortalDraft }> = [];
    let skippedPortals = 0;
    for (const portal of archive.portals) {
        if (!portal.name?.trim()) continue;
        const match = existing.portals.find(item =>
            (portal.id && item.id === portal.id) || normalize(item.name) === normalize(portal.name),
        );
        if (match) {
            skippedPortals++;
            continue;
        }
        portalsToCreate.push({
            draft: {
                name: portal.name.trim(),
                displayName: portal.displayName?.trim() || portal.name.trim(),
                url: portal.url ?? '',
                notes: portal.notes,
            },
        });
    }

    const doctorsToCreate: Array<{ draft: DoctorDraft }> = [];
    let skippedDoctors = 0;
    for (const doctor of archive.doctors) {
        if (!doctor.name?.trim()) continue;
        const match = existing.doctors.find(item =>
            (doctor.id && item.id === doctor.id) || normalizeDoctorName(item.name) === normalizeDoctorName(doctor.name),
        );
        if (match) {
            skippedDoctors++;
            continue;
        }
        doctorsToCreate.push({
            draft: {
                name: doctor.name.trim(),
                specialty: cleanSpecialty(doctor.specialty),
                addresses: Array.isArray(doctor.addresses) ? doctor.addresses : [],
                defaultAddress: doctor.defaultAddress,
            },
        });
    }

    const appointmentsToCreate: Array<{ oldId: string; draft: AppointmentDraft }> = [];
    let skippedAppointments = 0;
    for (const ap of archive.appointments) {
        if (!isValidDate(ap.date)) continue;
        const match = existing.appointments.find(item =>
            (ap.id && item.id === ap.id) || appointmentDedupeKey(item) === appointmentDedupeKey(ap),
        );
        if (match) {
            if (ap.id) appointmentIdMap.set(ap.id, match.id);
            skippedAppointments++;
            continue;
        }
        appointmentsToCreate.push({
            oldId: ap.id,
            draft: {
                date: ap.date,
                time: ap.time || '09:00',
                timeZone: ap.timeZone || 'America/Argentina/Buenos_Aires',
                professional: ap.professional ?? '',
                specialty: cleanSpecialty(ap.specialty),
                location: ap.location,
                reason: ap.reason,
                notes: ap.notes ?? '',
                status: ap.status ?? 'scheduled',
                cost: typeof ap.cost === 'number' && Number.isFinite(ap.cost) ? ap.cost : null,
                reimbursementStatus: cleanReimbursementStatus(ap.reimbursementStatus),
                reimbursedAmount: typeof ap.reimbursedAmount === 'number' && Number.isFinite(ap.reimbursedAmount)
                    ? ap.reimbursedAmount
                    : undefined,
                coverage: ap.coverage ?? null,
                reminderMinutes: ap.reminderMinutes,
                calendarReminders: ap.calendarReminders,
                studyIds: ap.studyIds,
            },
        });
    }

    const studiesToCreate: Array<{ oldId: string; draft: StudyDraft; attachmentKey?: string }> = [];
    let skippedStudies = 0;
    for (const study of archive.studies) {
        if (!study.title?.trim() || !isValidDate(study.date)) continue;
        const match = existing.studies.find(item =>
            (study.id && item.id === study.id) ||
            studyDedupeKey(item.title, item.date) === studyDedupeKey(study.title, study.date),
        );
        if (match) {
            if (study.id) studyIdMap.set(study.id, match.id);
            skippedStudies++;
            continue;
        }
        const attachmentKey = study.id && archive.attachments.has(study.id) ? study.id : undefined;
        studiesToCreate.push({
            oldId: study.id ?? '',
            attachmentKey,
            draft: {
                title: study.title.trim(),
                date: study.date,
                types: asArray<string>(study.types).length ? asArray<string>(study.types) : ['Otro'],
                doctor: study.doctor ?? '',
                specialty: cleanSpecialty(study.specialty),
                portal: study.portal ?? '',
                viewer: study.viewer ?? '',
                reportName: study.reportName ?? '',
                printed: study.printed,
                operationId: study.operationId,
                documentIds: study.documentIds,
                sourceAppointmentId: study.sourceAppointmentId,
                sourceOrderId: study.sourceOrderId,
                biomarkers: study.biomarkers ? cleanBiomarkers(study.biomarkers) : undefined,
            },
        });
    }

    const eventsToCreate: Array<{ oldId: string; draft: MedicalEventDraft }> = [];
    let skippedEvents = 0;
    for (const ev of archive.medicalEvents) {
        if (!isValidDate(ev.date)) continue;
        const match = existing.medicalEvents.find(item =>
            (ev.id && item.id === ev.id) || eventDedupeKey(item) === eventDedupeKey(ev),
        );
        if (match) {
            if (ev.id) eventIdMap.set(ev.id, match.id);
            skippedEvents++;
            continue;
        }
        eventsToCreate.push({
            oldId: ev.id,
            draft: {
                kind: ev.kind === 'prescription' ? 'prescription' : 'consultation',
                date: ev.date,
                doctor: ev.doctor ?? '',
                specialty: cleanSpecialty(ev.specialty),
                notes: ev.notes ?? '',
                studyIds: asArray<string>(ev.studyIds),
                documentIds: asArray<string>(ev.documentIds),
            },
        });
    }

    const episodesToCreate: Array<{ draft: EpisodeDraft }> = [];
    let skippedEpisodes = 0;
    for (const ep of archive.episodes) {
        const match = existing.episodes.find(item =>
            (ep.id && item.id === ep.id) || episodeDedupeKey(item) === episodeDedupeKey(ep),
        );
        if (match) {
            skippedEpisodes++;
            continue;
        }
        episodesToCreate.push({
            draft: {
                illness: ep.illness ?? '',
                observations: asArray(ep.observations),
                medications: asArray(ep.medications),
                studyIds: ep.studyIds,
                appointmentIds: ep.appointmentIds,
                eventIds: ep.eventIds,
                closed: ep.closed,
                endDate: isValidDate(ep.endDate) ? ep.endDate : undefined,
            },
        });
    }

    let profileDraft: HealthProfileDraft | null = null;
    let skippedProfile = 0;
    if (archive.healthProfile) {
        if (existing.healthProfile) {
            skippedProfile = 1;
        } else {
            const p = archive.healthProfile;
            profileDraft = {
                fullName: p.fullName,
                birthDate: isValidDate(p.birthDate) ? p.birthDate : undefined,
                bloodType: p.bloodType,
                allergies: asArray<string>(p.allergies),
                chronicConditions: asArray<string>(p.chronicConditions),
                regularMedications: asArray(p.regularMedications),
                preventiveChecks: p.preventiveChecks ? cleanPreventiveChecks(p.preventiveChecks) : undefined,
                insuranceProvider: p.insuranceProvider,
                insurancePlan: p.insurancePlan,
                insuranceMemberId: p.insuranceMemberId,
                emergencyContactName: p.emergencyContactName,
                emergencyContactPhone: p.emergencyContactPhone,
                notes: p.notes,
            };
        }
    }

    return {
        operations: {items: operationsToCreate, skipped: skippedOperations},
        portals: {items: portalsToCreate, skipped: skippedPortals},
        doctors: {items: doctorsToCreate, skipped: skippedDoctors},
        appointments: {items: appointmentsToCreate, skipped: skippedAppointments},
        studies: {items: studiesToCreate, skipped: skippedStudies},
        medicalEvents: {items: eventsToCreate, skipped: skippedEvents},
        episodes: {items: episodesToCreate, skipped: skippedEpisodes},
        healthProfile: {draft: profileDraft, skipped: skippedProfile},
        idMap: {
            operations: operationIdMap,
            appointments: appointmentIdMap,
            studies: studyIdMap,
            medicalEvents: eventIdMap,
        },
    };
}

export function remapIds(ids: readonly string[] | undefined, map: ReadonlyMap<string, string>): string[] {
    if (!ids?.length) return [];
    const mapped: string[] = [];
    for (const id of ids) {
        const resolved = map.get(id) ?? id;
        if (resolved && !mapped.includes(resolved)) mapped.push(resolved);
    }
    return mapped;
}

export async function parseBackupZip(file: File): Promise<ParsedBackupArchive> {
    const {default: JSZip} = await import('jszip');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const readJson = async <T>(name: string): Promise<T | null> => {
        const entry = zip.file(name);
        if (!entry) return null;
        try {
            return JSON.parse(await entry.async('string')) as T;
        } catch {
            throw new Error(`El archivo ${name} dentro del backup está dañado.`);
        }
    };

    const manifest = await readJson<{ version?: number; studies?: unknown }>( 'manifest.json');
    if (!manifest || !Array.isArray(manifest.studies)) {
        throw new Error('Este archivo no es un backup válido de Mis estudios (falta manifest.json).');
    }

    const attachments = new Map<string, { fileName: string; mimeType: 'application/pdf' | 'image/jpeg' | 'image/png'; bytes: Uint8Array }>();
    for (const [path, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const pdfMatch = /^pdfs\/([^/]+)\.pdf$/i.exec(path);
        const imgMatch = /^images\/([^/]+)\.(jpg|jpeg|png)$/i.exec(path);
        if (pdfMatch?.[1]) {
            attachments.set(pdfMatch[1], {
                fileName: `${pdfMatch[1]}.pdf`,
                mimeType: 'application/pdf',
                bytes: await entry.async('uint8array'),
            });
        } else if (imgMatch?.[1] && imgMatch[2]) {
            const ext = imgMatch[2].toLowerCase();
            attachments.set(imgMatch[1], {
                fileName: `${imgMatch[1]}.${ext}`,
                mimeType: ext === 'png' ? 'image/png' : 'image/jpeg',
                bytes: await entry.async('uint8array'),
            });
        }
    }

    const studies = manifest.studies as ParsedBackupArchive['studies'];
    const operations = asArray<Operation>(await readJson('operations.json'));
    const portals = asArray<Portal>(await readJson('portals.json'));
    const doctors = asArray<Doctor>(await readJson('doctors.json'));
    const medicalEvents = asArray<MedicalEvent>(await readJson('medical-events.json'));
    const episodes = asArray<Episode>(await readJson('episodes.json'));
    const appointments = asArray<Appointment>(await readJson('appointments.json'));
    const healthProfile = await readJson<HealthProfile>('health-profile.json');

    return {studies, operations, portals, doctors, medicalEvents, episodes, appointments, healthProfile, attachments};
}
