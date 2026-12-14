import {DriveConflictError, DriveSessionError, driveAuth, driveDoctorRepo, drivePortalRepo, driveStudyRepo} from '@data';
import {Outbox} from '@data/outbox';
import {cleanDoctorAddresses, cleanDoctorName} from '@domain/doctors';
import {normalizeDoctorName} from '@domain/library';
import type {Biomarker, Doctor, DoctorDraft, Portal, PortalDraft, Study, StudyDraft} from '@domain/models';
import {normalize} from '@domain/utils';
import {validateStudyDraft} from '@domain/validation/study';
import {doctors, isLocalDemo, pendingChanges, portals, setStudies, studies} from '../state/store';

export type StudyBatchChanges = Partial<Pick<StudyDraft, 'portal' | 'doctor' | 'specialty' | 'types' | 'operationId'>>;

type StudyChange = {
    study: Study;
    changes: StudyBatchChanges & {biomarkers?: Biomarker[]};
};

interface BatchFailure {
    study: Study;
    message: string;
}

interface BatchResult {
    changed: number;
    queued: boolean;
    failures: BatchFailure[];
}

type Session = {
    token?: string;
    queued: boolean;
    owner: string;
};

const outbox = new Outbox();

async function assertBatchSession(token?: string): Promise<void> {
    if (token && await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
}

async function withBatchSession<T>(run: (session: Session) => Promise<T>, requiresConnection = false): Promise<T> {
    if (isLocalDemo.value || !driveAuth.configured) return run({queued: false, owner: ''});
    const queued = !navigator.onLine;
    if (queued && requiresConnection) throw new Error('Conectate a Drive para renombrar o unificar el directorio.');
    const token = await driveAuth.getAccessToken();
    const owner = driveAuth.cachedAccountId() ?? (queued ? null : await driveAuth.getAccountId());
    if (!owner) throw new Error('Conectate primero para verificar tu cuenta.');
    if (queued && !navigator.locks) throw new Error('Este navegador no admite la sincronización segura sin conexión.');
    const action = async () => {
        await assertBatchSession(token);
        if (driveAuth.cachedAccountId() !== owner) throw new DriveSessionError();
        return run({token, queued, owner});
    };
    return navigator.locks ? navigator.locks.request(`mis-estudios-outbox:${owner}`, action) : action();
}

async function applyStudyChanges(
    entries: readonly StudyChange[],
    {token, queued, owner}: Session,
    onProgress?: (processed: number) => void,
): Promise<BatchResult> {
    const failures: BatchFailure[] = [];
    const updated = new Map<string, Study>();
    const pending = token ? await outbox.list(owner) : [];
    const pendingIds = new Set(pending.map(item => item.studyId));
    let changed = 0;

    for (const {study, changes} of entries) {
        await assertBatchSession(token);
        try {
            if (study.syncStatus || pendingIds.has(study.id) || pendingIds.has(study.driveFileId)) {
                throw new Error('El estudio ya tiene un cambio pendiente.');
            }
            if (changes.operationId && pending.some(item =>
                item.kind === 'operation-delete' && item.operationId === changes.operationId)) {
                throw new Error('La operación tiene una eliminación pendiente.');
            }
            if (token && (!study.driveFileId || !study.revision)) throw new Error('El estudio no tiene una revisión válida.');
            const draft: StudyDraft = {
                id: study.id, driveFileId: study.driveFileId, revision: study.revision,
                title: study.title, date: study.date, types: study.types,
                doctor: study.doctor, specialty: study.specialty, portal: study.portal,
                viewer: study.viewer, reportName: study.reportName, printed: study.printed,
                operationId: study.operationId,
                intakeSourceId: study.intakeSourceId,
                sourceAppointmentId: study.sourceAppointmentId, sourceOrderId: study.sourceOrderId,
                biomarkers: study.biomarkers,
                ...changes,
            };
            const [error] = validateStudyDraft(draft);
            if (error) throw new Error(error);

            if (!token) updated.set(study.id, {...study, ...changes});
            else if (queued) await outbox.enqueueSave(owner, draft);
            else updated.set(study.id, await driveStudyRepo.save(draft, token));
            changed++;
        } catch (error) {
            if (error instanceof DriveSessionError) throw error;
            failures.push({study, message: error instanceof Error ? error.message : 'No se pudo guardar el estudio.'});
        }
        onProgress?.(changed + failures.length);
    }

    if (queued) {
        const entries = await outbox.list(owner);
        await assertBatchSession(token);
        pendingChanges.value = entries;
        window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
    } else if (updated.size) {
        await assertBatchSession(token);
        const next = new Map(studies.value.map(study => [study.id, study]));
        for (const [id, study] of updated) next.set(id, study);
        setStudies([...next.values()]);
    }
    return {changed, queued, failures};
}

export function editStudyBatch(selected: readonly Study[], changes: StudyBatchChanges): Promise<BatchResult> {
    return withBatchSession(session => applyStudyChanges(selected.map(study => ({study, changes})), session));
}

export function saveLabBatch(
    entries: readonly {study: Study; imported: Biomarker[]}[],
    owner: string,
    onProgress: (processed: number) => void,
): Promise<BatchResult> {
    if (!navigator.onLine) throw new Error('Conectate a Drive para guardar los resultados.');
    return withBatchSession(session => {
        if (!session.token || session.owner !== owner) throw new DriveSessionError();
        if (session.queued) throw new Error('Conectate a Drive para guardar los resultados.');
        return applyStudyChanges(entries.map(({study, imported}) => ({
            study, changes: {biomarkers: [...(study.biomarkers ?? []), ...imported]},
        })), session, onProgress);
    });
}

function assertCatalogUpdate(result: BatchResult): number {
    if (result.failures.length) {
        const first = result.failures[0]!;
        throw new Error(`Se actualizaron ${result.changed} estudios y quedaron ${result.failures.length} sin cambiar. No se cambió el directorio. ${first.study.title}: ${first.message}`);
    }
    return result.changed;
}

async function moveLinkedStudies(
    field: 'doctor' | 'portal',
    matches: (name: string) => boolean,
    newName: string,
    session: Session,
): Promise<number> {
    const records = new Map(studies.value.map(study => [study.id, study]));
    if (session.token) {
        const remote = await driveStudyRepo.list({force: true});
        await assertBatchSession(session.token);
        for (const study of remote) {
            const loaded = records.get(study.id);
            if (matches(study[field]) && (!loaded || !matches(loaded[field]))) records.set(study.id, study);
        }
        const pending = await outbox.list(session.owner);
        if (pending.some(entry => entry.kind === 'save' && entry.draft && matches(entry.draft[field]))) {
            throw new Error('Hay un estudio vinculado pendiente de sincronización.');
        }
    }
    const linked = [...records.values()].filter(study => matches(study[field]) && study[field] !== newName);
    return assertCatalogUpdate(await applyStudyChanges(
        linked.map(study => ({study, changes: {[field]: newName}})), session,
    ));
}

export function renameDoctorAndStudies(
    source: Pick<Doctor, 'name'> & Partial<Doctor>,
    name: string,
    target?: Doctor,
): Promise<number> {
    return withBatchSession(async session => {
        const {token, owner} = session;
        const newName = cleanDoctorName(name);
        if (!newName) throw new Error('Ingresá el nombre del médico.');
        if (target?.id && target.id === source.id) throw new Error('Elegí otro médico para unificar.');
        const fromKey = normalizeDoctorName(source.name);
        const targetKey = normalizeDoctorName(newName);
        const remote = token ? await driveDoctorRepo.list() : doctors.value;
        const pending = token ? await outbox.list(owner) : [];
        if (pending.some(entry => entry.doctorId && (entry.doctorId === source.id || entry.doctorId === target?.id))) {
            throw new Error('Hay un cambio del directorio pendiente de sincronización.');
        }
        if ((source.id && !remote.some(item => item.id === source.id && item.revision === source.revision)) ||
            (target && !remote.some(item => item.id === target.id && item.revision === target.revision))) {
            throw new DriveConflictError('médico');
        }
        if (remote.some(item => item.id !== source.id && item.id !== target?.id && normalizeDoctorName(item.name) === targetKey)) {
            throw new Error('Ya existe un médico con ese nombre. Elegilo para unificar.');
        }

        const count = await moveLinkedStudies('doctor', value => normalizeDoctorName(value) === fromKey, newName, session);
        const keeper = target ?? source;
        const {addresses, defaultAddress} = cleanDoctorAddresses(
            [...(keeper.addresses ?? []), ...(target ? source.addresses ?? [] : [])],
            keeper.defaultAddress,
        );
        const draft: DoctorDraft = {
            id: keeper.id, revision: keeper.revision,
            name: newName, specialty: keeper.specialty ?? source.specialty, addresses, defaultAddress,
        };
        await assertBatchSession(token);
        const saved: Doctor = token
            ? await driveDoctorRepo.save(draft, token)
            : {...draft, id: draft.id ?? `demo-doctor-${Date.now()}`, revision: '1'};
        await assertBatchSession(token);
        doctors.value = [...doctors.value.filter(item => item.id !== saved.id), saved];
        if (target && source.id) {
            if (token) await driveDoctorRepo.delete(source.id, source.revision ?? '', token);
            await assertBatchSession(token);
            doctors.value = doctors.value.filter(item => item.id !== source.id);
        }
        return count;
    }, true);
}

export function renamePortalAndStudies(source: Portal, name: string, target?: Portal): Promise<number> {
    return withBatchSession(async session => {
        const {token, owner} = session;
        const newName = name.trim().replace(/\s+/g, ' ');
        if (!newName) throw new Error('Ingresá el nuevo nombre de la institución.');
        if (target?.id && target.id === source.id) throw new Error('Elegí otra institución para unificar.');
        const fromKey = normalize(source.name);
        const targetKey = normalize(newName);
        const remote = token ? await drivePortalRepo.list() : portals.value;
        const pending = token ? await outbox.list(owner) : [];
        if (pending.some(entry => entry.portalId && (entry.portalId === source.id || entry.portalId === target?.id))) {
            throw new Error('Hay un cambio del directorio pendiente de sincronización.');
        }
        if ((source.id && !remote.some(item => item.id === source.id && item.revision === source.revision)) ||
            (target && !remote.some(item => item.id === target.id && item.revision === target.revision))) {
            throw new DriveConflictError('portal');
        }
        if (remote.some(item => item.id !== source.id && item.id !== target?.id && normalize(item.name) === targetKey)) {
            throw new Error('Ya existe una institución con ese nombre. Elegila para unificar.');
        }

        const count = await moveLinkedStudies('portal', value => normalize(value) === fromKey, newName, session);
        const keeper = target ?? source;
        const notes = new Set([keeper.notes, target ? source.notes : undefined]);
        if (target?.url && source.url && target.url !== source.url) notes.add(source.url);
        const draft: PortalDraft = {
            id: keeper.id, revision: keeper.revision,
            name: newName,
            displayName: target?.displayName ?? newName,
            url: keeper.url || source.url,
            notes: [...notes].filter(Boolean).join('\n'),
        };
        await assertBatchSession(token);
        const saved: Portal = token
            ? await drivePortalRepo.save(draft, token)
            : {...draft, id: draft.id ?? `demo-portal-${Date.now()}`, revision: '1'};
        await assertBatchSession(token);
        portals.value = [...portals.value.filter(item => item.id !== saved.id), saved];
        if (target && source.id) {
            if (token) await drivePortalRepo.delete(source, token);
            await assertBatchSession(token);
            portals.value = portals.value.filter(item => item.id !== source.id);
        }
        return count;
    }, true);
}
