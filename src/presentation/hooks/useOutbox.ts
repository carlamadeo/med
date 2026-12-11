import {useCallback, useRef} from 'preact/hooks';
import type {Outbox, OutboxEntry} from '@data/outbox';
import {
    driveAuth, driveStudyRepo, driveOperationRepo, drivePortalRepo, driveDoctorRepo,
    driveMedicalEventRepo, driveEpisodeRepo, driveAppointmentRepo, driveProfileRepo, driveReminderRepo, googleCalendarRepo, DriveSessionError,
} from '@data';
import {
    pendingChanges, syncMessage, syncing, studies, setStudies, operations, portals, doctors,
    medicalEvents, episodes, appointments, healthProfile, reminders, editingStudy, isEditorOpen, deletingStudyId, isSignedIn,
} from '../state/store';

export function useOutbox(
    outbox: Outbox,
    loadStudies: (force?: boolean) => Promise<void>,
    loadDirectories: () => Promise<void>,
) {
    const syncTail = useRef<Promise<void>>(Promise.resolve());
    const cleanupLegacyStudyLinks = useCallback(async (owner: string) => {
        if (!navigator.onLine || !driveStudyRepo.hasPendingLegacyDocumentLinks()) return;
        const token = await driveAuth.getAccessToken();
        const previous = syncTail.current;
        const {promise: current, resolve: release} = Promise.withResolvers<void>();
        syncTail.current = current;
        await previous;
        try {
            const run = async () => {
                if (await driveAuth.getAccessToken() !== token || driveAuth.cachedAccountId() !== owner) return;
                const remaining = await outbox.list(owner);
                if (!navigator.locks && remaining.length > 0) return;
                const skipStudyIds = new Set<string>();
                for (const entry of remaining) {
                    if (entry.studyId) skipStudyIds.add(entry.studyId);
                    if (entry.draft?.driveFileId) skipStudyIds.add(entry.draft.driveFileId);
                }
                const shouldSkip = (id: string) => Boolean(
                    (isEditorOpen.value && (editingStudy.value?.id === id || editingStudy.value?.driveFileId === id))
                    || deletingStudyId.value === id,
                );
                const updated = await driveStudyRepo.unlinkLegacyDocuments({skipStudyIds, shouldSkip}, token);
                if (updated.length > 0 && await driveAuth.getAccessToken() === token && isSignedIn.value) {
                    const byId = new Map(updated.map((item) => [item.id, item]));
                    setStudies(studies.value.map((item) => (!shouldSkip(item.id) && byId.get(item.id)) || item));
                }
            };
            if (navigator.locks) await navigator.locks.request(`mis-estudios-outbox:${owner}`, run);
            else await run();
        } catch {
            // Background cleanup is best-effort; pending study links remain ignored in memory and retry on next sync.
        } finally {
            release();
        }
    }, [outbox]);

    // --- Outbox ---
    const prepareOutbox = useCallback(async () => {
        try {
            const token = await driveAuth.getAccessToken();
            let owner = driveAuth.cachedAccountId();
            if (navigator.onLine) {
                try {
                    owner = await driveAuth.getAccountId();
                } catch {
                    if (!owner) return;
                }
            }
            if (!owner) return;
            const pending = await outbox.list(owner);
            if (await driveAuth.getAccessToken() !== token) return;
            pendingChanges.value = pending;
            if (navigator.onLine && pending.length) await syncOutbox(owner);
            if (navigator.onLine && driveStudyRepo.hasPendingLegacyDocumentLinks()) {
                await cleanupLegacyStudyLinks(owner);
            }
        } catch {
            syncMessage.value = 'No se pudo verificar la cuenta para sincronizar los cambios pendientes.';
        }
    }, []);

    const syncOutbox = useCallback(async (owner: string) => {
        if (!navigator.locks) {
            syncMessage.value = 'Este navegador no puede sincronizar cambios pendientes de forma segura.';
            return;
        }
        const token = await driveAuth.getAccessToken();
        const previous = syncTail.current;
        const {promise: current, resolve: release} = Promise.withResolvers<void>();
        syncTail.current = current;
        await previous;
        const assertToken = async () => {
            if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
        };
        let calendarSyncFailed = false;
        const syncCalendarSafely = async (action: () => Promise<unknown>) => {
            if (!driveAuth.hasCalendarAccess()) return;
            try {
                await action();
                await assertToken();
            } catch (err) {
                if (err instanceof DriveSessionError) throw err;
                calendarSyncFailed = true;
            }
        };
        try {
            await assertToken();
            syncing.value = true;
            syncMessage.value = '';
            await outbox.sync(owner, {
                accountId: async () => {
                    await assertToken();
                    const id = await driveAuth.getAccountId();
                    await assertToken();
                    return id;
                },
                reserveId: async () => {
                    await assertToken();
                    const id = await driveStudyRepo.reserveId();
                    await assertToken();
                    return id;
                },
                save: async (draft) => {
                    await assertToken();
                    await driveStudyRepo.save(draft);
                    await assertToken();
                },
                delete: async (id, revision) => {
                    await assertToken();
                    await driveStudyRepo.delete(id, revision);
                    await assertToken();
                },
                restore: async (id, revision) => {
                    await assertToken();
                    await driveStudyRepo.restore(id, revision);
                    await assertToken();
                },
                saveOperation: async (draft) => {
                    await assertToken();
                    await driveOperationRepo.save(draft);
                    await assertToken();
                },
                deleteOperation: async (id, revision) => {
                    await assertToken();
                    await driveOperationRepo.delete(id, revision);
                    await assertToken();
                },
                restoreOperation: async (id, revision) => {
                    await assertToken();
                    await driveOperationRepo.restore(id, revision);
                    await assertToken();
                },
                savePortal: async (draft) => {
                    await assertToken();
                    await drivePortalRepo.save(draft);
                    await assertToken();
                },
                deletePortal: async (portal) => {
                    await assertToken();
                    await drivePortalRepo.delete(portal);
                    await assertToken();
                },
                restorePortal: async (id, revision) => {
                    await assertToken();
                    await drivePortalRepo.restore(id, revision);
                    await assertToken();
                },
                saveDoctor: async (draft) => {
                    await assertToken();
                    await driveDoctorRepo.save(draft);
                    await assertToken();
                },
                deleteDoctor: async (id, revision) => {
                    await assertToken();
                    await driveDoctorRepo.delete(id, revision);
                    await assertToken();
                },
                restoreDoctor: async (id, revision) => {
                    await assertToken();
                    await driveDoctorRepo.restore(id, revision);
                    await assertToken();
                },
                saveEvent: async (draft) => {
                    await assertToken();
                    await driveMedicalEventRepo.save(draft);
                    await assertToken();
                },
                deleteEvent: async (id, revision) => {
                    await assertToken();
                    await driveMedicalEventRepo.delete(id, revision);
                    await assertToken();
                },
                restoreEvent: async (id, revision) => {
                    await assertToken();
                    await driveMedicalEventRepo.restore(id, revision);
                    await assertToken();
                },
                saveEpisode: async (draft) => {
                    await assertToken();
                    await driveEpisodeRepo.save(draft);
                    await assertToken();
                },
                deleteEpisode: async (id, revision) => {
                    await assertToken();
                    await driveEpisodeRepo.delete(id, revision);
                    await assertToken();
                },
                restoreEpisode: async (id, revision) => {
                    await assertToken();
                    await driveEpisodeRepo.restore(id, revision);
                    await assertToken();
                },
                saveAppointment: async (draft) => {
                    await assertToken();
                    const saved = await driveAppointmentRepo.save(draft, token);
                    await assertToken();
                    await syncCalendarSafely(() => googleCalendarRepo.syncAppointment(saved, token));
                },
                deleteAppointment: async (id, revision) => {
                    await assertToken();
                    await driveAppointmentRepo.delete(id, revision);
                    await assertToken();
                    await syncCalendarSafely(() => googleCalendarRepo.removeAppointment(id, token));
                },
                restoreAppointment: async (id, revision) => {
                    await assertToken();
                    const restored = await driveAppointmentRepo.restore(id, revision);
                    await assertToken();
                    await syncCalendarSafely(() => googleCalendarRepo.syncAppointment(restored, token));
                },
                saveReminder: async (draft) => {
                    await assertToken();
                    await driveReminderRepo.save(draft, token);
                    await assertToken();
                },
                saveProfile: async (draft) => {
                    await assertToken();
                    await driveProfileRepo.save(draft);
                    await assertToken();
                },
                lock: async (name, callback) => {
                    await navigator.locks.request(name, callback);
                },
            });
            await assertToken();
            const remaining = await outbox.list(owner);
            pendingChanges.value = remaining;
            if (remaining.some((entry) => entry.status === 'conflict')) syncMessage.value = 'Un estudio cambió en Drive. Revisá el cambio pendiente antes de continuar.';
            else if (remaining.some((entry) => entry.status === 'failed')) syncMessage.value = 'Hay un cambio que no se puede sincronizar. Revisalo o descartalo para continuar.';
            else if (remaining.length) syncMessage.value = 'Hay cambios pendientes que no se pudieron sincronizar.';
            else if (calendarSyncFailed) syncMessage.value = 'Los cambios se sincronizaron en Drive, pero no se pudo actualizar Google Calendar.';
            await loadStudies(true);
            await loadDirectories();
        } catch {
            syncMessage.value = 'No se pudieron sincronizar los cambios pendientes.';
        } finally {
            if (syncTail.current === current) syncing.value = false;
            release();
        }
    }, []);

    const discardPending = useCallback(async (entry: OutboxEntry) => {
        const owner = driveAuth.cachedAccountId();
        if (!owner || entry.id === undefined || !navigator.locks) {
            syncMessage.value = 'Este navegador no puede modificar la cola de forma segura.';
            return;
        }
        const message = entry.appointmentAttachments?.length
            ? '¿Descartar este cambio pendiente y los archivos guardados en este dispositivo?'
            : entry.attachment ? '¿Descartar este cambio pendiente y el archivo guardado en este dispositivo?'
                : '¿Descartar este cambio pendiente?';
        if (!window.confirm(message)) return;
        try {
            const token = await driveAuth.getAccessToken();
            await navigator.locks.request(`mis-estudios-outbox:${owner}`, async () => {
                if (await driveAuth.getAccessToken() !== token || driveAuth.cachedAccountId() !== owner) throw new DriveSessionError();
                await outbox.discard(owner, entry.id!);
            });
            if (await driveAuth.getAccessToken() === token) {
                pendingChanges.value = await outbox.list(owner);
                syncMessage.value = '';
                if (entry.status === 'conflict' && navigator.onLine) {
                    await loadStudies(true);
                    await loadDirectories();
                }
            }
        } catch (err) {
            syncMessage.value = err instanceof Error ? err.message : 'No se pudo descartar el cambio pendiente.';
        }
    }, []);

    const resolveConflict = useCallback(async (entry: OutboxEntry, reviewedRevision: string) => {
        const owner = driveAuth.cachedAccountId();
        if (!owner || entry.id === undefined || !navigator.locks || !navigator.onLine) {
            syncMessage.value = 'Conectate para revisar la versión actual de Drive.';
            return;
        }
        if (!window.confirm('¿Conservar tu cambio y aplicarlo sobre la versión de Drive que revisaste?')) return;
        try {
            const token = await driveAuth.getAccessToken();
            await navigator.locks.request(`mis-estudios-outbox:${owner}`, async () => {
                if (await driveAuth.getAccessToken() !== token || await driveAuth.getAccountId() !== owner) throw new DriveSessionError();
                let currentRevision: string | undefined;
                let currentProfileId: string | undefined;
                if (entry.studyId) {
                    const current = await driveStudyRepo.list({force: true});
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    setStudies(current);
                    currentRevision = current.find((item) => item.id === entry.studyId)?.revision;
                } else if (entry.operationId) {
                    const current = await driveOperationRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    operations.value = current;
                    currentRevision = current.find((item) => item.id === entry.operationId)?.revision;
                } else if (entry.portalId) {
                    const current = await drivePortalRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    portals.value = current;
                    currentRevision = current.find((item) => item.id === entry.portalId)?.revision;
                } else if (entry.doctorId) {
                    const current = await driveDoctorRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    doctors.value = current;
                    currentRevision = current.find((item) => item.id === entry.doctorId)?.revision;
                } else if (entry.eventId) {
                    const current = await driveMedicalEventRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    medicalEvents.value = current;
                    currentRevision = current.find((item) => item.id === entry.eventId)?.revision;
                } else if (entry.episodeId) {
                    const current = await driveEpisodeRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    episodes.value = current;
                    currentRevision = current.find((item) => item.id === entry.episodeId)?.revision;
                } else if (entry.appointmentId) {
                    const current = await driveAppointmentRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    appointments.value = current;
                    currentRevision = current.find((item) => item.id === entry.appointmentId)?.revision;
                } else if (entry.reminderDraft?.id) {
                    const current = await driveReminderRepo.list();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    reminders.value = current;
                    currentRevision = current.find(item => item.id === entry.reminderDraft?.id)?.revision;
                } else if (entry.kind === 'profile-save') {
                    const current = await driveProfileRepo.getProfile();
                    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
                    healthProfile.value = current;
                    currentRevision = current?.revision;
                    if (entry.profileId && entry.profileId !== current?.id) {
                        throw new Error('La ficha activa cambió en Drive. Revisá el cambio pendiente.');
                    }
                    currentProfileId = current?.id;
                }
                if (!currentRevision || currentRevision !== reviewedRevision) throw new Error('La versión de Drive cambió o ya no está disponible. Revisala nuevamente.');
                await outbox.retryConflict(owner, entry.id!, currentRevision, currentProfileId);
            });
            if (await driveAuth.getAccessToken() !== token) return;
            pendingChanges.value = await outbox.list(owner);
            syncMessage.value = '';
            await syncOutbox(owner);
        } catch (err) {
            syncMessage.value = err instanceof Error ? err.message : 'No se pudo resolver el conflicto.';
        }
    }, []);

    return {prepareOutbox, discardPending, resolveConflict};
}
