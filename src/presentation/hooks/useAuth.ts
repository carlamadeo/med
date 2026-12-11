import {useEffect, useRef, useCallback} from 'preact/hooks';
import {clearDemoLibrary} from '../state/demoLibrary';
import {driveAuth, driveStudyRepo} from '@data';
import {listIntakeReservationSources} from '@data/intake-reservations';
import {
    isSignedIn,
    isLocalDemo,
    studies,
    operations,
    portals,
    doctors,
    medicalEvents,
    episodes,
    appointments,
    healthProfile,
    reminders,
    reminderEditor,
    newEpisodeRequested,
    pendingChanges,
    syncMessage,
    studiesReady,
    studyLoadSkipped,
    directoriesReady,
    directoriesLoading,
    directoryFailures,
    resetLibraryFilters,
    isEditorOpen,
    deletingStudyId,
    view,
    closeAppointmentEditor,
    setEditorOpen,
} from '../state/store';
import {
    setIsSignedIn,
    setError,
    setApprovedFolderId,
    setIntakeCandidates,
    setIntakeError,
    setOffline,
} from '../state/store';

interface UseAuthOptions {
    loadStudies: (force?: boolean) => Promise<void>;
    loadDirectories: () => Promise<void>;
    prepareOutbox: () => Promise<void>;
    editorOwner: { current: Promise<string | null> };
    setSessionLost: (value: boolean) => void;
    onEditorReconnect?: () => void;
}

export function useAuth({
                            loadStudies,
                            loadDirectories,
                            prepareOutbox,
                            editorOwner,
                            setSessionLost,
                            onEditorReconnect,
                        }: UseAuthOptions): {
    connectDrive: (onError?: (message: string) => void) => Promise<void>;
} {
    const authSequence = useRef(0);

    const handleAuthChange = useCallback(
        (signedIn: boolean) => {
            const sequence = ++authSequence.current;
            if (isLocalDemo.peek()) clearDemoLibrary();
            studiesReady.value = false;
            studyLoadSkipped.value = 0;
            directoriesReady.value = false;
            directoriesLoading.value = false;
            directoryFailures.value = [];
            if (!signedIn) {
                const wasSignedIn = isSignedIn.peek();
                setIsSignedIn(false);
                view.value = 'cronologia';
                resetLibraryFilters();
                if (wasSignedIn && (location.hash.includes('?') || history.state?.archiveEntry)) {
                    const [hashPath = ''] = location.hash.split('?', 1);
                    history.replaceState(null, '', `${location.pathname}${location.search}${hashPath}`);
                }
                setApprovedFolderId(null);
                setIntakeCandidates([]);
                setIntakeError(null);
                studies.value = [];
                operations.value = [];
                portals.value = [];
                doctors.value = [];
                medicalEvents.value = [];
                episodes.value = [];
                appointments.value = [];
                reminders.value = [];
                reminderEditor.value = null;
                healthProfile.value = null;
                newEpisodeRequested.value = false;
                closeAppointmentEditor();
                pendingChanges.value = [];
                syncMessage.value = '';
                setSessionLost(true);
                return;
            }

            void (async () => {
                try {
                    const token = await driveAuth.getAccessToken();
                    let owner = driveAuth.cachedAccountId();
                    if (navigator.onLine) {
                        try {
                            owner = await driveAuth.getAccountId();
                        } catch {
                            if (!owner) {
                                await driveAuth.signOut();
                                setError('No se pudo verificar la cuenta de Google Drive. Conectate y volvé a intentar.');
                                return;
                            }
                        }
                    }
                    if (!owner) {
                        await driveAuth.signOut();
                        setError('No se pudo verificar la cuenta de Google Drive. Conectate y volvé a intentar.');
                        return;
                    }
                    const originalEditorOwner = isEditorOpen.value ? await editorOwner.current : null;
                    if ((await driveAuth.getAccessToken()) !== token || sequence !== authSequence.current) return;
                    if (isEditorOpen.value && originalEditorOwner !== owner) {
                        setEditorOpen(false);
                    }
                    setIsSignedIn(true);
                    setSessionLost(false);
                    setError(null);
                    // Update editorOwner ref after successful sign-in so future saves verify correctly
                    editorOwner.current = Promise.resolve(owner);
                    // Clear editor error on successful reconnect
                    onEditorReconnect?.();
                    // Retry a failed migration when the account opens Bandeja.
                    void listIntakeReservationSources(owner).catch(() => {
                    });
                    await loadStudies();
                    if (sequence !== authSequence.current) return;
                    await loadDirectories();
                    if (sequence !== authSequence.current) return;
                    await prepareOutbox();
                } catch (err) {
                    if (sequence !== authSequence.current) return;
                    await driveAuth.signOut();
                    setError(err instanceof Error ? err.message : 'No se pudo verificar la cuenta de Google Drive.');
                }
            })();
        },
        [
            loadStudies,
            loadDirectories,
            prepareOutbox,
            editorOwner,
            setSessionLost,
            onEditorReconnect,
        ]
    );

    const connectDrive = useCallback(async (onError: (message: string) => void = setError) => {
        setError(null);
        try {
            await driveAuth.signIn();
        } catch (err) {
            const message = err instanceof Error ? err.message : 'No se pudo conectar Google Drive.';
            onError(message);
        }
    }, []);

    useEffect(() => {
        const unsub = driveAuth.onAuthChange(handleAuthChange);
        if (driveAuth.configured) {
            driveAuth.restoreSession();
        }
        return () => {
            authSequence.current += 1;
            unsub();
        };
    }, [handleAuthChange]);

    useEffect(() => {
        const refresh = () => {
            if (!document.hidden && isSignedIn.value && driveAuth.isSignedIn() && !isEditorOpen.value && !deletingStudyId.value) {
                void loadStudies(true).then(() => {
                    if (driveStudyRepo.hasPendingLegacyDocumentLinks()) void prepareOutbox();
                });
            }
        };
        const online = () => {
            setOffline(false);
            if (isSignedIn.value && driveAuth.isSignedIn()) {
                void prepareOutbox();
                void loadStudies(true).then(() => {
                    if (driveStudyRepo.hasPendingLegacyDocumentLinks()) void prepareOutbox();
                });
                void loadDirectories();
            }
        };
        const disconnected = () => setOffline(true);
        const outboxChanged = () => {
            if (isSignedIn.value && driveAuth.isSignedIn()) void prepareOutbox();
        };
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('online', online);
        window.addEventListener('offline', disconnected);
        window.addEventListener('mis-estudios-outbox-changed', outboxChanged);
        return () => {
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('online', online);
            window.removeEventListener('offline', disconnected);
            window.removeEventListener('mis-estudios-outbox-changed', outboxChanged);
        };
    }, [prepareOutbox, loadStudies, loadDirectories]);

    return {connectDrive};
}
