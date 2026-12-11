import {openDB, type DBSchema} from 'idb';
import type {
    StudyDraft,
    OperationDraft,
    Portal,
    PortalDraft,
    DoctorDraft,
    MedicalEventDraft,
    EpisodeDraft,
    AppointmentDraft,
    HealthProfileDraft
} from '@domain/models';
import type {ReminderDraft} from '@domain/reminders';
import {DriveConflictError} from './drive-api';

export interface OutboxAdapter {
    accountId(): Promise<string>;

    reserveId(): Promise<string>;

    save(draft: StudyDraft): Promise<void>;

    delete(id: string, revision: string): Promise<void>;

    restore(id: string, revision: string): Promise<void>;

    saveOperation(draft: OperationDraft): Promise<void>;

    deleteOperation(id: string, revision: string): Promise<void>;

    restoreOperation(id: string, revision: string): Promise<void>;

    savePortal(draft: PortalDraft): Promise<void>;

    deletePortal(portal: Portal): Promise<void>;

    restorePortal(id: string, revision: string): Promise<void>;

    saveDoctor(draft: DoctorDraft): Promise<void>;

    deleteDoctor(id: string, revision: string): Promise<void>;

    restoreDoctor(id: string, revision: string): Promise<void>;

    saveEvent(draft: MedicalEventDraft): Promise<void>;

    deleteEvent(id: string, revision: string): Promise<void>;

    restoreEvent(id: string, revision: string): Promise<void>;

    saveEpisode(draft: EpisodeDraft): Promise<void>;

    deleteEpisode(id: string, revision: string): Promise<void>;

    restoreEpisode(id: string, revision: string): Promise<void>;

    saveAppointment(draft: AppointmentDraft): Promise<void>;

    deleteAppointment(id: string, revision: string): Promise<void>;

    restoreAppointment(id: string, revision: string): Promise<void>;

    saveReminder?(draft: ReminderDraft): Promise<void>;

    saveProfile?(draft: HealthProfileDraft): Promise<void>;

    lock(name: string, callback: () => Promise<void>): Promise<void>;
}

export interface OutboxEntry {
    id?: number;
    owner: string;
    kind: 'save' | 'delete' | 'restore' | 'operation-save' | 'operation-delete' | 'operation-restore' | 'portal-save' | 'portal-delete' | 'portal-restore' | 'doctor-save' | 'doctor-delete' | 'doctor-restore' | 'event-save' | 'event-delete' | 'event-restore' | 'episode-save' | 'episode-delete' | 'episode-restore' | 'appointment-save' | 'appointment-delete' | 'appointment-restore' | 'profile-save' | 'reminder-save';
    status: 'pending' | 'conflict' | 'failed';
    studyId?: string;
    revision?: string;
    draft?: Omit<StudyDraft, 'file'>;
    operationDraft?: OperationDraft;
    portalDraft?: PortalDraft;
    doctorDraft?: DoctorDraft;
    eventDraft?: MedicalEventDraft;
    episodeDraft?: EpisodeDraft;
    reminderDraft?: ReminderDraft;
    bookingReminder?: ReminderDraft;
    attachmentReminders?: ReminderDraft[];
    profileDraft?: HealthProfileDraft;
    appointmentDraft?: Omit<AppointmentDraft, 'prescriptionFile' | 'newAttachments'>;
    appointmentAttachments?: Array<{
        id: string;
        category: NonNullable<AppointmentDraft['newAttachments']>[number]['category'];
        blob: Blob;
        name: string;
    }>;
    appointmentId?: string;
    eventId?: string;
    operationId?: string;
    portalId?: string;
    portal?: Portal;
    doctorId?: string;
    episodeId?: string;
    profileId?: string;
    attachment?: Blob;
    attachmentName?: string;
    attachmentType?: string;
    lastError?: string;
}

interface OutboxDB extends DBSchema {
    entries: { key: number; value: OutboxEntry; indexes: { owner: string } };
}

const dbPromise = openDB<OutboxDB>('mis-estudios-outbox', 1, {
    upgrade(db) {
        const entries = db.createObjectStore('entries', {keyPath: 'id', autoIncrement: true});
        entries.createIndex('owner', 'owner');
    },
});

export class Outbox {
    private async enqueue(entry: OutboxEntry): Promise<void> {
        if (!entry.owner) throw new Error('No se pudo verificar la cuenta de Drive.');
        const db = await dbPromise;
        const tx = db.transaction('entries', 'readwrite');
        const existing = await tx.store.index('owner').getAll(entry.owner);
        const documentIds = entry.eventDraft?.documentIds ?? [];
        if (documentIds.some((id) => existing.some((item) => item.studyId === id && (item.kind === 'delete' || (item.kind === 'save' && (item.attachment || item.draft?.removeReport)))))) {
            await tx.done;
            throw new Error('Un documento vinculado tiene un cambio pendiente.');
        }
        if (entry.studyId && (entry.kind === 'delete' || (entry.kind === 'save' && (entry.attachment || entry.draft?.removeReport))) &&
            existing.some((item) => item.eventDraft?.documentIds.includes(entry.studyId!))) {
            await tx.done;
            throw new Error('Hay un vínculo pendiente con este documento.');
        }
        if (entry.draft?.operationId && existing.some((item) => item.kind === 'operation-delete' && item.operationId === entry.draft?.operationId)) {
            await tx.done;
            throw new Error('La operación tiene una eliminación pendiente.');
        }
        if (entry.kind === 'operation-delete' && existing.some((item) => item.draft?.operationId === entry.operationId)) {
            await tx.done;
            throw new Error('Hay un estudio pendiente vinculado a esta operación.');
        }
        if (entry.reminderDraft?.id && existing.some(item => item.reminderDraft?.id === entry.reminderDraft?.id)) {
            await tx.done;
            throw new Error('Este recordatorio ya tiene un cambio pendiente.');
        }
        if (entry.kind === 'profile-save' && existing.some((item) => item.kind === 'profile-save')) {
            await tx.done;
            throw new Error('Tu ficha médica ya tiene un cambio pendiente.');
        }
        if (entry.studyId || entry.operationId || entry.portalId || entry.doctorId || entry.eventId || entry.episodeId || entry.appointmentId || entry.profileId) {
            if (existing.some((item) => (entry.studyId && item.studyId === entry.studyId) || (entry.operationId && item.operationId === entry.operationId) || (entry.portalId && item.portalId === entry.portalId) || (entry.doctorId && item.doctorId === entry.doctorId) || (entry.eventId && item.eventId === entry.eventId) || (entry.episodeId && item.episodeId === entry.episodeId) || (entry.appointmentId && item.appointmentId === entry.appointmentId) || (entry.profileId && item.profileId === entry.profileId))) {
                await tx.done;
                throw new Error('Este registro ya tiene un cambio pendiente.');
            }
        }
        await tx.store.add(entry);
        await tx.done;
    }

    async enqueueSave(owner: string, draft: StudyDraft): Promise<void> {
        const {file, ...fields} = draft;
        await this.enqueue({
            owner,
            kind: 'save',
            status: 'pending',
            studyId: draft.driveFileId,
            draft: fields,
            attachment: file,
            attachmentName: file?.name,
            attachmentType: file?.type
        });
    }

    async enqueueDelete(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('La ficha no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'delete', status: 'pending', studyId: id, revision});
    }

    async enqueueRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('La ficha no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'restore', status: 'pending', studyId: id, revision});
    }

    async enqueueOperationSave(owner: string, draft: OperationDraft): Promise<void> {
        await this.enqueue({
            owner,
            kind: 'operation-save',
            status: 'pending',
            operationId: draft.id,
            operationDraft: draft
        });
    }

    async enqueueOperationDelete(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('La operación no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'operation-delete', status: 'pending', operationId: id, revision});
    }

    async enqueuePortalSave(owner: string, draft: PortalDraft): Promise<void> {
        await this.enqueue({owner, kind: 'portal-save', status: 'pending', portalId: draft.id, portalDraft: draft});
    }

    async enqueueDoctorSave(owner: string, draft: DoctorDraft): Promise<void> {
        await this.enqueue({owner, kind: 'doctor-save', status: 'pending', doctorId: draft.id, doctorDraft: draft});
    }

    async enqueueEventSave(owner: string, draft: MedicalEventDraft): Promise<void> {
        await this.enqueue({owner, kind: 'event-save', status: 'pending', eventId: draft.id, eventDraft: draft});
    }

    async enqueueEpisodeSave(owner: string, draft: EpisodeDraft): Promise<void> {
        await this.enqueue({owner, kind: 'episode-save', status: 'pending', episodeId: draft.id, episodeDraft: draft});
    }

    async enqueueProfileSave(owner: string, draft: HealthProfileDraft): Promise<void> {
        await this.enqueue({owner, kind: 'profile-save', status: 'pending', profileId: draft.id, profileDraft: draft});
    }

    async enqueueReminderSave(owner: string, draft: ReminderDraft): Promise<void> {
        await this.enqueue({owner, kind: 'reminder-save', status: 'pending', reminderDraft: draft});
    }

    async enqueueAppointmentSave(
        owner: string, draft: AppointmentDraft, bookingReminder?: ReminderDraft, attachmentReminders?: ReminderDraft[],
    ): Promise<void> {
        const {prescriptionFile, newAttachments, ...fields} = draft;
        await this.enqueue({
            owner,
            kind: 'appointment-save',
            status: 'pending',
            appointmentId: draft.id,
            appointmentDraft: fields,
            bookingReminder,
            attachmentReminders: attachmentReminders?.length ? attachmentReminders : undefined,
            attachment: prescriptionFile,
            attachmentName: prescriptionFile?.name,
            attachmentType: prescriptionFile?.type,
            appointmentAttachments: newAttachments?.map(({id, category, file}) => ({id, category, blob: file, name: file.name})),
        });
    }

    async enqueueEventDelete(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El evento no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'event-delete', status: 'pending', eventId: id, revision});
    }

    async enqueueAppointmentDelete(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El turno no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'appointment-delete', status: 'pending', appointmentId: id, revision});
    }

    async enqueueEpisodeRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El episodio no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'episode-restore', status: 'pending', episodeId: id, revision});
    }

    async enqueueAppointmentRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El turno no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'appointment-restore', status: 'pending', appointmentId: id, revision});
    }

    async enqueueEventRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El evento no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'event-restore', status: 'pending', eventId: id, revision});
    }

    async enqueueOperationRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('La operación no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'operation-restore', status: 'pending', operationId: id, revision});
    }

    async enqueuePortalRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El portal no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'portal-restore', status: 'pending', portalId: id, revision});
    }

    async enqueueDoctorDelete(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El médico no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'doctor-delete', status: 'pending', doctorId: id, revision});
    }

    async enqueueDoctorRestore(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El médico no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'doctor-restore', status: 'pending', doctorId: id, revision});
    }

    async enqueueEpisodeDelete(owner: string, id: string, revision: string): Promise<void> {
        if (!id || !revision) throw new Error('El episodio no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'episode-delete', status: 'pending', episodeId: id, revision});
    }

    async enqueuePortalDelete(owner: string, portal: Portal): Promise<void> {
        if (!portal.id || !portal.revision) throw new Error('El portal no tiene una revisión válida.');
        await this.enqueue({owner, kind: 'portal-delete', status: 'pending', portalId: portal.id, portal});
    }

    async list(owner: string): Promise<OutboxEntry[]> {
        return (await dbPromise).getAllFromIndex('entries', 'owner', owner);
    }

    /** Explicitly discarding a pending change is a user-facing action. */
    async discard(owner: string, id: number): Promise<void> {
        const tx = (await dbPromise).transaction('entries', 'readwrite');
        if ((await tx.store.get(id))?.owner === owner) await tx.store.delete(id);
        await tx.done;
    }

    /** Replaces a reviewed conflict atomically, keeping the local payload and attachment. */
    async retryConflict(owner: string, id: number, revision: string, profileId?: string): Promise<void> {
        if (!owner || !revision) throw new Error('No se pudo verificar la revisión actual.');
        const tx = (await dbPromise).transaction('entries', 'readwrite');
        const entry = await tx.store.get(id);
        if (!entry || entry.owner !== owner || entry.status !== 'conflict') {
            await tx.done;
            throw new Error('El cambio ya no está disponible para resolver.');
        }
        const {id: _oldId, lastError: _oldError, ...replacement} = entry;
        replacement.status = 'pending';
        if (entry.kind === 'save' && replacement.draft?.driveFileId) replacement.draft.revision = revision;
        else if (entry.kind === 'delete' && entry.studyId) replacement.revision = revision;
        else if (entry.kind === 'restore' && entry.studyId) replacement.revision = revision;
        else if (entry.kind === 'operation-save' && replacement.operationDraft?.id) replacement.operationDraft.revision = revision;
        else if (entry.kind === 'operation-delete' && entry.operationId) replacement.revision = revision;
        else if (entry.kind === 'operation-restore' && entry.operationId) replacement.revision = revision;
        else if (entry.kind === 'portal-save' && replacement.portalDraft?.id) replacement.portalDraft.revision = revision;
        else if (entry.kind === 'portal-delete' && replacement.portal?.id) replacement.portal.revision = revision;
        else if (entry.kind === 'portal-restore' && entry.portalId) replacement.revision = revision;
        else if (entry.kind === 'doctor-save' && replacement.doctorDraft?.id) replacement.doctorDraft.revision = revision;
        else if (entry.kind === 'doctor-delete' && entry.doctorId) replacement.revision = revision;
        else if (entry.kind === 'doctor-restore' && entry.doctorId) replacement.revision = revision;
        else if (entry.kind === 'event-save' && replacement.eventDraft?.id) replacement.eventDraft.revision = revision;
        else if (entry.kind === 'event-delete' && entry.eventId) replacement.revision = revision;
        else if (entry.kind === 'event-restore' && entry.eventId) replacement.revision = revision;
        else if (entry.kind === 'episode-save' && replacement.episodeDraft?.id) replacement.episodeDraft.revision = revision;
        else if (entry.kind === 'episode-delete' && entry.episodeId) replacement.revision = revision;
        else if (entry.kind === 'episode-restore' && entry.episodeId) replacement.revision = revision;
        else if (entry.kind === 'appointment-save' && replacement.appointmentDraft?.id) replacement.appointmentDraft.revision = revision;
        else if (entry.kind === 'appointment-delete' && entry.appointmentId) replacement.revision = revision;
        else if (entry.kind === 'appointment-restore' && entry.appointmentId) replacement.revision = revision;
        else if (entry.kind === 'reminder-save' && replacement.reminderDraft?.id) replacement.reminderDraft.revision = revision;
        else if (entry.kind === 'profile-save' && replacement.profileDraft && (profileId || replacement.profileDraft.id)) {
            const id = profileId ?? replacement.profileDraft.id;
            replacement.profileId = id;
            replacement.profileDraft = {...replacement.profileDraft, id, revision, createId: undefined};
        }
        else {
            await tx.done;
            throw new Error('Este conflicto requiere revisión manual.');
        }
        await tx.store.add(replacement);
        await tx.store.delete(id);
        await tx.done;
    }

    async sync(owner: string, remote: OutboxAdapter): Promise<void> {
        await remote.lock(`mis-estudios-outbox:${owner}`, async () => {
            if (await remote.accountId() !== owner) return;
            const db = await dbPromise;
            const queue = await this.list(owner);
            for (const entry of queue) {
                if (entry.id === undefined || entry.status !== 'pending') break;
                try {
                    if (await remote.accountId() !== owner) return;
                    let valid = true;
                    switch (entry.kind) {
                        case 'save': {
                            if (!entry.draft) {
                                valid = false;
                                break;
                            }
                            if (!entry.draft.driveFileId && !entry.draft.id) {
                                entry.draft.id = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            const file = entry.attachment ? new File([entry.attachment], entry.attachmentName ?? 'Informe.pdf', {type: entry.attachmentType || entry.attachment.type || 'application/pdf'}) : undefined;
                            await remote.save({...entry.draft, file});
                            break;
                        }
                        case 'delete': {
                            if (!entry.studyId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.delete(entry.studyId, entry.revision);
                            break;
                        }
                        case 'restore': {
                            if (!entry.studyId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restore(entry.studyId, entry.revision);
                            break;
                        }
                        case 'operation-save': {
                            if (!entry.operationDraft) {
                                valid = false;
                                break;
                            }
                            if (!entry.operationDraft.id && !entry.operationDraft.createId) {
                                entry.operationDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.saveOperation(entry.operationDraft);
                            break;
                        }
                        case 'operation-delete': {
                            if (!entry.operationId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.deleteOperation(entry.operationId, entry.revision);
                            break;
                        }
                        case 'portal-save': {
                            if (!entry.portalDraft) {
                                valid = false;
                                break;
                            }
                            if (!entry.portalDraft.id && !entry.portalDraft.createId) {
                                entry.portalDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.savePortal(entry.portalDraft);
                            break;
                        }
                        case 'portal-delete': {
                            if (!entry.portal) {
                                valid = false;
                                break;
                            }
                            await remote.deletePortal(entry.portal);
                            break;
                        }
                        case 'doctor-save': {
                            if (!entry.doctorDraft) {
                                valid = false;
                                break;
                            }
                            if (!entry.doctorDraft.id && !entry.doctorDraft.createId) {
                                entry.doctorDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.saveDoctor(entry.doctorDraft);
                            break;
                        }
                        case 'doctor-delete': {
                            if (!entry.doctorId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.deleteDoctor(entry.doctorId, entry.revision);
                            break;
                        }
                        case 'event-save': {
                            if (!entry.eventDraft) {
                                valid = false;
                                break;
                            }
                            if (!entry.eventDraft.id && !entry.eventDraft.createId) {
                                entry.eventDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.saveEvent(entry.eventDraft);
                            break;
                        }
                        case 'episode-save': {
                            if (!entry.episodeDraft) {
                                valid = false;
                                break;
                            }
                            if (!entry.episodeDraft.id && !entry.episodeDraft.createId) {
                                entry.episodeDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.saveEpisode(entry.episodeDraft);
                            break;
                        }
                        case 'appointment-save': {
                            if (!entry.appointmentDraft) {
                                valid = false;
                                break;
                            }
                            if (!entry.appointmentDraft.id && !entry.appointmentDraft.createId) {
                                entry.appointmentDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            const prescriptionFile = entry.attachment
                                ? new File([entry.attachment], entry.attachmentName ?? 'Receta', {type: entry.attachmentType})
                                : undefined;
                            const newAttachments = entry.appointmentAttachments?.map(({id, category, blob, name}) => ({
                                id, category, file: new File([blob], name, {type: blob.type}),
                            }));
                            await remote.saveAppointment({...entry.appointmentDraft, prescriptionFile, newAttachments});
                            if (entry.attachmentReminders?.length) {
                                // Uploading the attachments must succeed before these reminders are eligible to sync.
                                const tx = db.transaction('entries', 'readwrite');
                                const followups: OutboxEntry[] = [];
                                for (const reminderDraft of entry.attachmentReminders) {
                                    const reminder: OutboxEntry = {owner, kind: 'reminder-save', status: 'pending', reminderDraft};
                                    const id = await tx.store.add(reminder);
                                    followups.push({...reminder, id});
                                }
                                await tx.store.delete(entry.id);
                                await tx.done;
                                queue.push(...followups);
                                continue;
                            }
                            if (entry.bookingReminder && remote.saveReminder) {
                                entry.kind = 'reminder-save';
                                entry.reminderDraft = entry.bookingReminder;
                                delete entry.bookingReminder;
                                delete entry.appointmentDraft;
                                delete entry.appointmentAttachments;
                                await db.put('entries', entry);
                                await remote.saveReminder(entry.reminderDraft);
                            }
                            break;
                        }
                        case 'episode-delete': {
                            if (!entry.episodeId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.deleteEpisode(entry.episodeId, entry.revision);
                            break;
                        }
                        case 'event-delete': {
                            if (!entry.eventId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.deleteEvent(entry.eventId, entry.revision);
                            break;
                        }
                        case 'appointment-delete': {
                            if (!entry.appointmentId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.deleteAppointment(entry.appointmentId, entry.revision);
                            break;
                        }
                        case 'episode-restore': {
                            if (!entry.episodeId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restoreEpisode(entry.episodeId, entry.revision);
                            break;
                        }
                        case 'appointment-restore': {
                            if (!entry.appointmentId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restoreAppointment(entry.appointmentId, entry.revision);
                            break;
                        }
                        case 'event-restore': {
                            if (!entry.eventId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restoreEvent(entry.eventId, entry.revision);
                            break;
                        }
                        case 'operation-restore': {
                            if (!entry.operationId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restoreOperation(entry.operationId, entry.revision);
                            break;
                        }
                        case 'portal-restore': {
                            if (!entry.portalId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restorePortal(entry.portalId, entry.revision);
                            break;
                        }
                        case 'doctor-restore': {
                            if (!entry.doctorId || !entry.revision) {
                                valid = false;
                                break;
                            }
                            await remote.restoreDoctor(entry.doctorId, entry.revision);
                            break;
                        }
                        case 'reminder-save': {
                            const draft = entry.reminderDraft;
                            if (!draft || !remote.saveReminder) {
                                valid = false;
                                break;
                            }
                            if (!draft.id && !draft.createId) {
                                draft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.saveReminder(draft);
                            break;
                        }
                        case 'profile-save': {
                            if (!entry.profileDraft || !remote.saveProfile) {
                                valid = false;
                                break;
                            }
                            if (!entry.profileDraft.id && !entry.profileDraft.createId) {
                                entry.profileDraft.createId = await remote.reserveId();
                                await db.put('entries', entry);
                            }
                            await remote.saveProfile(entry.profileDraft);
                            break;
                        }
                        default:
                            valid = false;
                    }
                    if (!valid) {
                        entry.lastError = 'Cambio pendiente inválido.';
                        entry.status = 'failed';
                        await db.put('entries', entry);
                        break;
                    }
                    await this.discard(owner, entry.id);
                } catch (err) {
                    entry.status = err instanceof DriveConflictError ? 'conflict' : 'pending';
                    entry.lastError = err instanceof Error ? err.message : 'No se pudo sincronizar.';
                    await db.put('entries', entry);
                    break;
                }
            }
        });
    }
}
