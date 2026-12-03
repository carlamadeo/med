import {useEffect, useRef, useState} from 'preact/hooks';
import {
    driveAppointmentRepo,
    driveAuth,
    driveDoctorRepo,
    driveEpisodeRepo,
    driveMedicalEventRepo,
    driveOperationRepo,
    drivePortalRepo,
    driveProfileRepo,
    driveStudyRepo,
} from '@data';
import {validateDocument} from '@data/pdf-analysis';
import {
    buildBackupRestorePlan,
    parseBackupZip,
    remapIds,
    type BackupRestorePlan,
    type ParsedBackupArchive,
} from '@domain/backup-restore';
import {
    appointments,
    doctors,
    episodes,
    healthProfile,
    isBackupRestoreOpen,
    isLocalDemo,
    medicalEvents,
    operations,
    portals,
    setBackupRestoreOpen,
    setStudies,
    studies,
} from '../state/store';
import {useFocusTrap, useModalDialog} from '../utils/focusTrap';

interface BackupRestoreDialogProps {
    onRestored: () => Promise<void> | void;
}

export function BackupRestoreDialog({onRestored}: BackupRestoreDialogProps) {
    const open = isBackupRestoreOpen.value;
    const dialog = useRef<HTMLDialogElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const [parsed, setParsed] = useState<ParsedBackupArchive | null>(null);
    const [plan, setPlan] = useState<BackupRestorePlan | null>(null);
    const [fileName, setFileName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [resultMessage, setResultMessage] = useState('');

    useFocusTrap(dialog, open);
    useModalDialog(dialog, open);

    useEffect(() => {
        if (!open) {
            setParsed(null);
            setPlan(null);
            setFileName('');
            setBusy(false);
            setError('');
            setResultMessage('');
            if (inputRef.current) inputRef.current.value = '';
        }
    }, [open]);

    function close() {
        if (busy) return;
        setBackupRestoreOpen(false);
    }

    async function handleFileChange(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;
        setBusy(true);
        setError('');
        setResultMessage('');
        try {
            const archive = await parseBackupZip(file);
            const nextPlan = buildBackupRestorePlan(archive, {
                studies: studies.value,
                operations: operations.value,
                portals: portals.value,
                doctors: doctors.value,
                medicalEvents: medicalEvents.value,
                episodes: episodes.value,
                appointments: appointments.value,
                healthProfile: healthProfile.value,
            });
            setParsed(archive);
            setPlan(nextPlan);
            setFileName(file.name);
        } catch (err) {
            setParsed(null);
            setPlan(null);
            setError(err instanceof Error ? err.message : 'No se pudo leer el backup.');
        } finally {
            setBusy(false);
        }
    }

    async function restore() {
        if (!parsed || !plan || busy) return;
        if (!isLocalDemo.value && driveAuth.configured && !navigator.onLine) {
            setError('Conectate a Google Drive para restaurar un backup.');
            return;
        }
        setBusy(true);
        setError('');
        setResultMessage('');
        try {
            const opMap = new Map(plan.idMap.operations);
            const apMap = new Map(plan.idMap.appointments);
            const stMap = new Map(plan.idMap.studies);
            const evMap = new Map(plan.idMap.medicalEvents);
            let createdCount = 0;

            if (isLocalDemo.value || !driveAuth.configured) {
                const newOps = plan.operations.items.map(({oldId, draft}) => {
                    const id = `demo-op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                    if (oldId) opMap.set(oldId, id);
                    return {id, name: draft.name, studyIds: [], color: draft.color ?? '#0b7a75', date: draft.date, surgeon: draft.surgeon, institution: draft.institution, type: draft.type, notes: draft.notes, revision: '1'};
                });
                const newPortals = plan.portals.items.map(({draft}) => ({
                    ...draft, id: `demo-portal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, revision: '1',
                }));
                const newDoctors = plan.doctors.items.map(({draft}) => ({
                    ...draft, id: `demo-doctor-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, revision: '1',
                }));
                const newAps = plan.appointments.items.map(({oldId, draft}) => {
                    const id = `demo-ap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                    if (oldId) apMap.set(oldId, id);
                    return {...draft, id, revision: '1'};
                });
                const newStudies = plan.studies.items.map(({oldId, draft, attachmentKey}) => {
                    const id = `demo-st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                    if (oldId) stMap.set(oldId, id);
                    const attachment = attachmentKey ? parsed.attachments.get(attachmentKey) : undefined;
                    return {
                        id, driveFileId: '', title: draft.title, date: draft.date, types: draft.types,
                        doctor: draft.doctor, specialty: draft.specialty, portal: draft.portal, viewer: draft.viewer,
                        reportName: attachment?.fileName ?? draft.reportName, printed: draft.printed,
                        hasPdf: Boolean(attachment),
                        attachmentMime: attachment && attachment.mimeType !== 'application/pdf' ? attachment.mimeType : undefined,
                        driveModifiedTime: new Date().toISOString(), revision: '1',
                        operationId: draft.operationId ? (opMap.get(draft.operationId) ?? draft.operationId) : '',
                        sourceAppointmentId: draft.sourceAppointmentId ? (apMap.get(draft.sourceAppointmentId) ?? draft.sourceAppointmentId) : undefined,
                        sourceOrderId: draft.sourceOrderId,
                        biomarkers: draft.biomarkers,
                    };
                });
                const newEvents = plan.medicalEvents.items.map(({oldId, draft}) => {
                    const id = `demo-ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                    if (oldId) evMap.set(oldId, id);
                    return {
                        ...draft, id, revision: '1',
                        studyIds: remapIds(draft.studyIds, stMap),
                        documentIds: remapIds(draft.documentIds, stMap),
                    };
                });
                const newEpisodes = plan.episodes.items.map(({draft}) => ({
                    id: `demo-ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    illness: draft.illness,
                    observations: draft.observations ?? [],
                    medications: draft.medications ?? [],
                    studyIds: remapIds(draft.studyIds, stMap),
                    appointmentIds: remapIds(draft.appointmentIds, apMap),
                    eventIds: remapIds(draft.eventIds, evMap),
                    closed: draft.closed,
                    endDate: draft.endDate,
                    revision: '1',
                }));
                if (newOps.length) operations.value = [...operations.value, ...newOps];
                if (newPortals.length) portals.value = [...portals.value, ...newPortals];
                if (newDoctors.length) doctors.value = [...doctors.value, ...newDoctors];
                if (newAps.length) appointments.value = [...appointments.value, ...newAps];
                if (newStudies.length) setStudies([...studies.value, ...newStudies]);
                if (newEvents.length) medicalEvents.value = [...medicalEvents.value, ...newEvents];
                if (newEpisodes.length) episodes.value = [...episodes.value, ...newEpisodes];
                if (plan.healthProfile.draft) {
                    healthProfile.value = {
                        ...plan.healthProfile.draft,
                        id: 'demo-profile',
                        revision: '1',
                    };
                    createdCount++;
                }
                createdCount += newOps.length + newPortals.length + newDoctors.length + newAps.length +
                    newStudies.length + newEvents.length + newEpisodes.length;
                setResultMessage(`Se restauraron ${createdCount} registros sin duplicados.`);
                return;
            }

            const token = await driveAuth.getAccessToken();
            const checkSession = async () => {
                if (await driveAuth.getAccessToken() !== token) throw new Error('Volvé a conectar Google Drive para continuar.');
            };

            for (const {oldId, draft} of plan.operations.items) {
                await checkSession();
                const saved = await driveOperationRepo.save(draft);
                if (oldId) opMap.set(oldId, saved.id);
                createdCount++;
            }
            for (const {draft} of plan.portals.items) {
                await checkSession();
                await drivePortalRepo.save(draft, token);
                createdCount++;
            }
            for (const {draft} of plan.doctors.items) {
                await checkSession();
                await driveDoctorRepo.save(draft, token);
                createdCount++;
            }
            for (const {oldId, draft} of plan.appointments.items) {
                await checkSession();
                const saved = await driveAppointmentRepo.save({
                    ...draft,
                    studyIds: remapIds(draft.studyIds, stMap),
                }, token);
                if (oldId) apMap.set(oldId, saved.id);
                createdCount++;
            }
            for (const {oldId, draft, attachmentKey} of plan.studies.items) {
                await checkSession();
                let file: File | undefined;
                if (attachmentKey) {
                    const entry = parsed.attachments.get(attachmentKey);
                    if (entry) {
                        const rawFile = new File([Uint8Array.from(entry.bytes)], entry.fileName, {type: entry.mimeType});
                        const validType = await validateDocument(rawFile);
                        file = rawFile.type === validType ? rawFile : new File([rawFile], rawFile.name, {type: validType});
                    }
                }
                const saved = await driveStudyRepo.save({
                    ...draft,
                    file,
                    reportName: file?.name ?? draft.reportName,
                    operationId: draft.operationId ? (opMap.get(draft.operationId) ?? draft.operationId) : '',
                    sourceAppointmentId: draft.sourceAppointmentId ? (apMap.get(draft.sourceAppointmentId) ?? draft.sourceAppointmentId) : undefined,
                    documentIds: [],
                }, token);
                if (oldId) stMap.set(oldId, saved.id);
                createdCount++;
            }
            for (const {oldId, draft} of plan.medicalEvents.items) {
                await checkSession();
                const saved = await driveMedicalEventRepo.save({
                    ...draft,
                    studyIds: remapIds(draft.studyIds, stMap),
                    documentIds: remapIds(draft.documentIds, stMap),
                });
                if (oldId) evMap.set(oldId, saved.id);
                createdCount++;
            }
            for (const {draft} of plan.episodes.items) {
                await checkSession();
                await driveEpisodeRepo.save({
                    ...draft,
                    studyIds: remapIds(draft.studyIds, stMap),
                    appointmentIds: remapIds(draft.appointmentIds, apMap),
                    eventIds: remapIds(draft.eventIds, evMap),
                });
                createdCount++;
            }
            if (plan.healthProfile.draft) {
                await checkSession();
                await driveProfileRepo.save(plan.healthProfile.draft);
                createdCount++;
            }
            await onRestored();
            setResultMessage(`Se restauraron ${createdCount} registros en Google Drive.`);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo completar la restauración del backup.');
        } finally {
            setBusy(false);
        }
    }

    const totalNew = plan
        ? plan.studies.items.length + plan.appointments.items.length + plan.episodes.items.length +
        plan.medicalEvents.items.length + plan.operations.items.length + plan.portals.items.length +
        plan.doctors.items.length + (plan.healthProfile.draft ? 1 : 0)
        : 0;
    const totalSkipped = plan
        ? plan.studies.skipped + plan.appointments.skipped + plan.episodes.skipped +
        plan.medicalEvents.skipped + plan.operations.skipped + plan.portals.skipped +
        plan.doctors.skipped + plan.healthProfile.skipped
        : 0;

    return (
        <dialog ref={dialog} className="dialog backup-restore-dialog" aria-labelledby="backup-restore-title"
                onCancel={event => {
                    event.preventDefault();
                    close();
                }}>
            <div className="dialog-heading">
                <div>
                    <p className="eyebrow">Archivo</p>
                    <h2 id="backup-restore-title">Restaurar desde backup (.zip)</h2>
                    <p>Importá estudios, turnos, episodios y ficha médica desde un ZIP exportado sin duplicar registros.</p>
                </div>
                <button type="button" className="icon-button" aria-label="Cerrar" disabled={busy} onClick={close}>
                    <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                </button>
            </div>
            <label className="field backup-restore-picker">
                <span>Elegí el archivo .zip de respaldo</span>
                <input ref={inputRef} type="file" accept=".zip,application/zip" disabled={busy}
                       onChange={event => void handleFileChange(event)}/>
            </label>
            {plan && (
                <section className="backup-restore-summary" aria-label="Resumen del respaldo">
                    <h3>{fileName}</h3>
                    <ul>
                        <li>Estudios: {plan.studies.items.length} nuevos ({plan.studies.skipped} ya existentes)</li>
                        <li>Turnos y consultas: {plan.appointments.items.length} nuevos ({plan.appointments.skipped} ya existentes)</li>
                        <li>Episodios: {plan.episodes.items.length} nuevos ({plan.episodes.skipped} ya existentes)</li>
                        <li>Consultas/recetas sin turno: {plan.medicalEvents.items.length} nuevas ({plan.medicalEvents.skipped} ya existentes)</li>
                        <li>Operaciones, portales y médicos: {plan.operations.items.length + plan.portals.items.length + plan.doctors.items.length} nuevos</li>
                        <li>Ficha médica: {plan.healthProfile.draft ? 'se importará' : plan.healthProfile.skipped ? 'omitida (ya existe una ficha)' : 'no incluida'}</li>
                    </ul>
                    <p className="hint">
                        Total a incorporar: {totalNew} {totalNew === 1 ? 'registro' : 'registros'} · Omitidos por duplicado: {totalSkipped}.
                    </p>
                </section>
            )}
            {resultMessage && <p className="health-profile-message" role="status">{resultMessage}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="dialog-actions">
                <button type="button" className="button secondary" disabled={busy} onClick={close}>Cerrar</button>
                <button type="button" className="button primary" disabled={busy || !plan || totalNew === 0 || Boolean(resultMessage)}
                        onClick={() => void restore()}>
                    {busy ? 'Restaurando…' : `Restaurar (${totalNew})`}
                </button>
            </div>
        </dialog>
    );
}
