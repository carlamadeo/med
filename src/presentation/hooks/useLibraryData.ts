import {batch} from '@preact/signals';
import {useCallback, useRef} from 'preact/hooks';
import {
    driveAuth, driveStudyRepo, driveOperationRepo, drivePortalRepo, driveDoctorRepo,
    driveMedicalEventRepo, driveEpisodeRepo, driveAppointmentRepo, driveProfileRepo, driveReminderRepo, DriveSessionError,
} from '@data';
import {
    isSignedIn, deletingStudyId, isEditorOpen, setLoading, setError, setIsSignedIn,
    setStudies, operations, portals, doctors, medicalEvents, episodes, appointments, healthProfile, reminders, directoriesLoading,
    studiesReady, studyLoadSkipped, directoriesReady, directoryFailures, type DirectoryResource,
} from '../state/store';

export function useLibraryData() {
    // --- Studies ---
    const loadSequence = useRef(0);
    const loadStudies = useCallback(async (force = false) => {
        if (!isSignedIn.value) return;
        const seq = ++loadSequence.current;
        studiesReady.value = false;
        setLoading(true);
        setError(null);
        let token: string | undefined;
        try {
            token = await driveAuth.getAccessToken();
            const {studies, skipped} = await driveStudyRepo.listForLibrary({force});
            if (await driveAuth.getAccessToken() !== token || seq !== loadSequence.current || !isSignedIn.value) return;
            studyLoadSkipped.value = skipped;
            setStudies(studies);
            studiesReady.value = true;
        } catch (err) {
            if (token && await driveAuth.getAccessToken().catch(() => null) !== token) return;
            if (seq !== loadSequence.current) return;
            if (err instanceof DriveSessionError && !isEditorOpen.value && !deletingStudyId.value) {
                setIsSignedIn(false);
                return;
            }
            setError(err instanceof Error ? err.message : 'No se pudo abrir el archivo.');
        } finally {
            if (seq === loadSequence.current) setLoading(false);
        }
    }, []);

    // --- Directories ---
    const directorySequence = useRef(0);
    const loadDirectories = useCallback(async () => {
        if (!isSignedIn.value) return;
        const seq = ++directorySequence.current;
        batch(() => {
            directoriesLoading.value = true;
            directoriesReady.value = false;
        });
        try {
            const token = await driveAuth.getAccessToken().catch(() => null);
            if (!token) return;
            const reminderSnapshot = reminders.peek();
            const [operationResult, portalResult, doctorResult, eventResult, episodeResult, appointmentResult, profileResult, reminderResult] = await Promise.allSettled([
                driveOperationRepo.list(),
                drivePortalRepo.list(),
                driveDoctorRepo.list(),
                driveMedicalEventRepo.list(),
                driveEpisodeRepo.list(),
                driveAppointmentRepo.list(),
                driveProfileRepo.getProfile(),
                driveReminderRepo.list().then(items => driveReminderRepo.syncPending(items, token)),
            ]);
            if (await driveAuth.getAccessToken().catch(() => null) !== token || seq !== directorySequence.current || !isSignedIn.value) return;
            const results: Array<[DirectoryResource, PromiseSettledResult<unknown>]> = [
                ['operations', operationResult], ['portals', portalResult], ['doctors', doctorResult],
                ['events', eventResult], ['episodes', episodeResult], ['appointments', appointmentResult],
                ['profile', profileResult], ['reminders', reminderResult],
            ];
            batch(() => {
                if (operationResult.status === 'fulfilled') operations.value = operationResult.value;
                if (portalResult.status === 'fulfilled') portals.value = portalResult.value;
                if (doctorResult.status === 'fulfilled') doctors.value = doctorResult.value;
                if (eventResult.status === 'fulfilled') medicalEvents.value = eventResult.value;
                if (episodeResult.status === 'fulfilled') episodes.value = episodeResult.value;
                if (appointmentResult.status === 'fulfilled') appointments.value = appointmentResult.value;
                if (reminderResult.status === 'fulfilled') {
                    const changed = reminders.peek().filter(item => !reminderSnapshot.includes(item));
                    reminders.value = [...reminderResult.value.filter(item => !changed.some(local => local.id === item.id)), ...changed];
                }
                if (profileResult.status === 'fulfilled') healthProfile.value = profileResult.value;
                const failures = results.filter(([, result]) => result.status === 'rejected').map(([name]) => name);
                directoryFailures.value = failures;
                directoriesReady.value = failures.length === 0;
            });
        } finally {
            if (seq === directorySequence.current) directoriesLoading.value = false;
        }
    }, []);

    const invalidateStudies = useCallback(() => {
        loadSequence.current += 1;
    }, []);
    return {loadStudies, loadDirectories, invalidateStudies};
}
