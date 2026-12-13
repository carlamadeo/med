import {cleanBiomarkers} from '@domain/health-tracking';
import {isRecoverable, restoreDriveRecord} from './recovery-window';
import {DriveConflictError, DriveError, type DriveClient, type DriveFileResponse} from './drive-api';
import {storage, type StudyRecord} from '@core/storage';
import {cleanSpecialty, studyFileName} from '@domain/library';
import {validateStudyDraft} from '@domain/validation/study';
import type {Study, StudyDraft, StudyRepository, DriveFileMetadata} from '@domain/repository';
import {validateDocument} from './pdf-analysis';
import {listMedicalEvents} from './drive-medical-event-list';

function hasLegacyDocumentLinks(value: unknown): boolean {
    return Array.isArray(value) ? value.length > 0 : value !== undefined;
}

function stripLegacyDocumentIds(rawDescription: string | undefined): string | null {
    if (!rawDescription) return null;
    try {
        const parsed = JSON.parse(rawDescription) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('documentIds' in parsed)) {
            return null;
        }
        const {documentIds, ...rest} = parsed;
        if (!hasLegacyDocumentLinks(documentIds)) return null;
        return JSON.stringify(rest);
    } catch {
        return null;
    }
}

export class DriveStudyRepository implements StudyRepository {
    private pendingLegacyOwner: string | null = null;
    private pendingLegacyUnlinkIds = new Set<string>();

    constructor(private client: DriveClient, private cacheWrites = true) {
    }

    private syncPendingLegacyOwner(owner: string): void {
        if (this.pendingLegacyOwner !== owner) {
            this.pendingLegacyUnlinkIds.clear();
            this.pendingLegacyOwner = owner;
        }
    }

    private async cacheOwner(): Promise<string> {
        return this.client.cacheOwner();
    }

    private studyToRecord(study: Study): StudyRecord {
        return {
            id: study.id,
            title: study.title,
            date: study.date,
            types: study.types,
            doctor: study.doctor,
            specialty: study.specialty,
            portal: study.portal,
            viewer: study.viewer,
            reportName: study.reportName,
            printed: study.printed,
            hasPdf: study.hasPdf,
            attachmentMime: study.attachmentMime,
            driveFileId: study.driveFileId,
            driveFileName: study.driveFileName,
            driveModifiedTime: study.driveModifiedTime,
            revision: study.revision,
            operationId: study.operationId,
            intakeSourceId: study.intakeSourceId,
            sourceAppointmentId: study.sourceAppointmentId,
            sourceOrderId: study.sourceOrderId,
            biomarkers: study.biomarkers,
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
    }

    private recordToStudy(record: StudyRecord): Study {
        return {
            id: record.id,
            title: record.title,
            date: record.date,
            types: record.types,
            doctor: record.doctor,
            specialty: record.specialty,
            portal: record.portal,
            viewer: record.viewer,
            reportName: record.reportName,
            printed: record.printed,
            hasPdf: record.hasPdf,
            attachmentMime: record.attachmentMime,
            driveFileId: record.driveFileId,
            driveFileName: record.driveFileName,
            driveModifiedTime: record.driveModifiedTime,
            revision: record.revision,
            operationId: record.operationId,
            intakeSourceId: record.intakeSourceId,
            sourceAppointmentId: record.sourceAppointmentId,
            sourceOrderId: record.sourceOrderId,
            biomarkers: record.biomarkers,
        };
    }

    async list(options: { force?: boolean } = {}): Promise<Study[]> {
        const {studies} = await this.readStudySnapshot(options, true);
        return studies;
    }

    async listForLibrary(options: { force?: boolean } = {}): Promise<{ studies: Study[]; skipped: number }> {
        return this.readStudySnapshot(options, false);
    }

    private async readStudySnapshot(options: { force?: boolean }, requireComplete: boolean): Promise<{
        studies: Study[];
        skipped: number
    }> {
        const token = await this.client.getAccessToken();
        const owner = await this.cacheOwner();
        this.syncPendingLegacyOwner(owner);
        if (!options.force || !navigator.onLine) {
            const cached = await storage.readSessionStudySnapshot(owner);
            if (cached && (!navigator.onLine || (!cached.skipped && Date.now() - cached.lastSync <= 24 * 60 * 60 * 1000))) {
                await this.client.assertSession(token);
                if (requireComplete && cached.skipped) {
                    throw new Error('Drive tiene fichas que no se pudieron leer. Revisalas para continuar.');
                }
                for (const record of cached.records) {
                    if (hasLegacyDocumentLinks((record as { documentIds?: unknown }).documentIds)) {
                        this.pendingLegacyUnlinkIds.add(record.id);
                    }
                }
                return {studies: cached.records.map(this.recordToStudy), skipped: cached.skipped};
            }
        }

        const files = await this.client.listFiles('estudio-v1', ENTRY_FIELDS, token);
        const studies: Study[] = [];
        const legacyIds = new Set<string>();
        for (const file of files) {
            try {
                studies.push(this.client.parseRecord(file));
                if (stripLegacyDocumentIds(file.description) !== null) {
                    legacyIds.add(file.id);
                }
            } catch (error) {
                if (requireComplete) throw error;
                // Keep the Drive original intact and continue reading the remaining files.
            }
        }
        const skipped = files.length - studies.length;

        await this.client.assertSession(token);
        this.pendingLegacyUnlinkIds = legacyIds;
        await storage.writeSessionStudies(owner, studies.map(this.studyToRecord), {skipped});
        await this.client.assertSession(token);
        return {studies, skipped};
    }

    private async fetchFile(id: string): Promise<Study> {
        const response = await this.client
            .request(this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}))
            .then((r) => r.json() as Promise<DriveFileResponse>);
        return this.client.parseRecord(response);
    }

    async get(id: string): Promise<Study> {
        const owner = await this.cacheOwner();
        const cached = (await storage.readSessionStudies(owner))?.find((record) => record.id === id);
        if (cached) return this.recordToStudy(cached);
        return this.fetchFile(id);
    }

    async reserveId(expectedToken?: string): Promise<string> {
        return this.client.reserveId(expectedToken);
    }

    private async checkDocumentDependencies(existingId: string): Promise<void> {
        const events = await listMedicalEvents(this.client);
        if (events.some((event) => event.documentIds.includes(existingId))) throw new Error('Desvinculá el documento de los eventos antes de reemplazarlo o quitarlo.');
    }

    async save(draft: StudyDraft, expectedToken?: string): Promise<Study> {
        const validationErrors = validateStudyDraft(draft);
        if (validationErrors.length) throw new Error(validationErrors[0]);
        const token = await this.client.getAccessToken();
        if (expectedToken !== undefined) await this.client.assertSession(expectedToken);
        const owner = this.cacheWrites ? await this.cacheOwner() : undefined;
        const isUpdate = Boolean(draft.driveFileId);
        // On edit we must start from what Drive has now, not from what the form remembers.
        const existing = draft.driveFileId ? await this.fetchFile(draft.driveFileId) : null;
        if (existing && existing.revision !== draft.revision) throw new DriveConflictError();
        if ((existing?.hasPdf || existing?.attachmentMime) && (draft.file || draft.removeReport)) {
            await this.checkDocumentDependencies(existing.id);
        }
        const id = existing?.id ?? draft.id ?? (await this.client.reserveId());

        const keepDocument = Boolean(existing?.hasPdf || existing?.attachmentMime) && !draft.file && !draft.removeReport;
        const newMime = draft.file?.type.startsWith('image/') ? await validateDocument(draft.file) : draft.file ? 'application/pdf' : undefined;
        if (draft.file?.type.startsWith('image/') && newMime === 'application/pdf') throw new Error('Elegí una imagen JPEG o PNG válida.');
        const documentMime = newMime ?? (keepDocument ? existing?.attachmentMime ?? 'application/pdf' : undefined);
        const reportName = draft.file?.name ?? (keepDocument ? (existing?.reportName ?? '') : '');

        const payload: DriveFileMetadata = {
            id,
            title: draft.title,
            date: draft.date,
            types: draft.types,
            doctor: draft.doctor,
            specialty: cleanSpecialty(draft.specialty ?? existing?.specialty),
            portal: draft.portal,
            viewer: draft.viewer,
            reportName,
            printed: draft.printed ?? existing?.printed,
            operationId: draft.operationId ?? existing?.operationId ?? '',
            intakeSourceId: draft.intakeSourceId ?? existing?.intakeSourceId,
            sourceAppointmentId: draft.sourceAppointmentId ?? existing?.sourceAppointmentId,
            sourceOrderId: draft.sourceOrderId ?? existing?.sourceOrderId,
            biomarkers: draft.biomarkers === undefined ? existing?.biomarkers : cleanBiomarkers(draft.biomarkers),
        };
        const description = JSON.stringify(payload);
        const fileName = studyFileName(draft, documentMime);

        let response: DriveFileResponse;
        // Same rule as the original: no new file and no PDF to drop means only the ficha changes.
        if (existing && !draft.file && !(draft.removeReport && (existing.hasPdf || existing.attachmentMime))) {
            // Leave the stored file (and its mimeType) untouched.
            await this.client.assertSession(token);
            response = await this.client
                .request(
                    this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}),
                    this.client.jsonBody('PATCH', {name: fileName, description}), token
                )
                .then((r) => r.json() as Promise<DriveFileResponse>);
        } else {
            const media = draft.file ?? new Blob([description], {type: 'application/json'});
            const mediaType = draft.file ? documentMime! : 'application/json';
            const metadata: Record<string, unknown> = {name: fileName, description, mimeType: mediaType};
            if (!isUpdate) {
                metadata.id = id;
                metadata.parents = [await this.client.getFolderId(token)];
                metadata.appProperties = {misEstudios: 'estudio-v1'};
            }
            await this.client.assertSession(token);
            const path = isUpdate ? `files/${encodeURIComponent(id)}` : 'files';
            try {
                response = await this.client.upload(path, isUpdate ? 'PATCH' : 'POST', metadata, media, mediaType, undefined, token);
            } catch (error: unknown) {
                // A retried create may have already landed: accept it only if it is identical.
                if (isUpdate || (error as { status?: number }).status !== 409) throw error;
                response = await this.client
                    .request(this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}), {}, token)
                    .then((r) => r.json() as Promise<DriveFileResponse>);
                if (response.description !== description) {
                    throw new Error('La carga anterior ya se guardó. Actualizá la lista para revisarla.', {cause: error});
                }
                if (draft.file) {
                    if (response.mimeType !== documentMime) throw new Error('La carga anterior es diferente. Actualizá la lista para revisarla.', {cause: error});
                    const remoteFile = await this.getDocumentFile(id, token);
                    const [localDigest, remoteDigest] = await Promise.all([
                        draft.file.arrayBuffer().then((bytes) => crypto.subtle.digest('SHA-256', bytes)),
                        remoteFile.arrayBuffer().then((bytes) => crypto.subtle.digest('SHA-256', bytes)),
                    ]);
                    if (!new Uint8Array(localDigest).every((byte, index) => byte === new Uint8Array(remoteDigest)[index])) {
                        throw new Error('La carga anterior es diferente. Actualizá la lista para revisarla.', {cause: error});
                    }
                    await this.client.assertSession(token);
                }
            }
        }

        await this.client.assertSession(token);
        const saved = this.client.parseRecord(response);
        if (owner !== undefined) await storage.writeSessionStudies(owner, [this.studyToRecord(saved)]);
        return saved;
    }

    async delete(id: string, revision: string): Promise<void> {
        const token = await this.client.getAccessToken();
        const owner = await this.cacheOwner();
        if (await this.client.isAlreadyTrashed(id, 'estudio-v1')) {
            await this.client.assertSession(token);
            await storage.deleteSessionStudy(owner, id);
            return;
        }
        const existingFile = await this.client.request(this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}), {}, token).then(r => r.json() as Promise<DriveFileResponse>);
        if (this.client.parseRecord(existingFile).revision !== revision) throw new DriveConflictError();
        const events = await listMedicalEvents(this.client);
        if (events.some((event) => event.studyIds.includes(id) || event.documentIds.includes(id))) {
            throw new Error('Desvinculá el estudio y su documento de los eventos antes de eliminarlo.');
        }
        await this.client.assertSession(token);
        await this.client.request(
            this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: 'id'}),
            this.client.jsonBody('PATCH', {
                trashed: true,
                appProperties: {
                    ...existingFile.appProperties,
                    misEstudios: 'estudio-v1',
                    deletedAt: new Date().toISOString()
                }
            }), token
        );
        await storage.deleteSessionStudy(owner, id);
    }

    async listDeleted(): Promise<Array<{
        id: string;
        title: string;
        date: string;
        deletedAt: string;
        revision: string;
        recoverable: boolean;
        intakeSourceId?: string
    }>> {
        const token = await this.client.getAccessToken();
        const owner = await this.cacheOwner();
        const result: Array<{
            id: string;
            title: string;
            date: string;
            deletedAt: string;
            revision: string;
            recoverable: boolean;
            intakeSourceId?: string
        }> = [];
        if (!navigator.onLine) {
            const cached = await storage.readSessionDirectory<typeof result[number]>(owner, 'deletedStudiesCache');
            if (!cached) throw new Error('Conectate para consultar los estudios eliminados antes de recuperarlos sin conexión.');
            return cached.map(item => {
                return {...item, recoverable: isRecoverable(item.deletedAt)};
            });
        }
        let pageToken = '';
        do {
            const response = await this.client.request(this.client.url('https://www.googleapis.com/drive/v3/', 'files', {
                q: `trashed = true and appProperties has { key='misEstudios' and value='estudio-v1' }`,
                fields: `nextPageToken,files(${ENTRY_FIELDS})`, pageSize: '100',
                ...(pageToken ? {pageToken} : {}),
            }), {}, token).then(r => r.json() as Promise<DriveFileResponse>);
            for (const file of response.files ?? []) {
                if (!file.trashed || file.appProperties?.misEstudios !== 'estudio-v1') continue;
                const study = this.client.parseRecord({...file, trashed: false});
                const deletedAt = file.appProperties.deletedAt ?? '';
                result.push({
                    id: study.id,
                    title: study.title,
                    date: study.date,
                    revision: study.revision,
                    intakeSourceId: study.intakeSourceId,
                    deletedAt,
                    recoverable: isRecoverable(deletedAt)
                });
            }
            pageToken = response.nextPageToken ?? '';
        } while (pageToken);
        await this.client.assertSession(token);
        await storage.writeSessionDirectory(owner, 'deletedStudiesCache', result);
        return result;
    }

    async restore(id: string, revision: string): Promise<Study> {
        return restoreDriveRecord({
            client: this.client,
            id,
            revision,
            marker: 'estudio-v1',
            fields: ENTRY_FIELDS,
            invalidRevisionMessage: 'La ficha no tiene una revisión válida.',
            expiredMessage: 'Este estudio ya no está disponible para recuperación desde la aplicación.',
            deletedCacheKey: 'deletedStudiesCache',
            parse: (file) => this.client.parseRecord(file),
            onRestored: async (owner, study) => {
                await storage.writeSessionStudies(owner, [this.studyToRecord(study)]);
            },
        });
    }

    async getPdfFile(fileId: string, expectedToken?: string): Promise<File> {
        const response = await this.client.request(
            this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(fileId)}`, {alt: 'media'}),
            {}, expectedToken,
        );
        const blob = await response.blob();
        if (expectedToken !== undefined) await this.client.assertSession(expectedToken);
        return new File([blob], 'informe.pdf', {type: 'application/pdf'});
    }

    async getDocumentFile(fileId: string, expectedToken?: string, signal?: AbortSignal): Promise<File> {
        const response = await this.client.request(
            this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(fileId)}`, {alt: 'media'}),
            {signal}, expectedToken,
        );
        const blob = await response.blob();
        if (expectedToken !== undefined) await this.client.assertSession(expectedToken);
        const type = blob.type.split(';')[0] ?? '';
        if (!['application/pdf', 'image/jpeg', 'image/png'].includes(type)) throw new Error('El archivo de Drive tiene un formato no compatible.');
        return new File([blob], type === 'image/png' ? 'informe.png' : type === 'image/jpeg' ? 'informe.jpg' : 'informe.pdf', {type});
    }

    hasPendingLegacyDocumentLinks(): boolean {
        return this.pendingLegacyUnlinkIds.size > 0;
    }

    async unlinkLegacyDocuments(
        options: { skipStudyIds?: ReadonlySet<string>; shouldSkip?: (id: string) => boolean } = {},
        expectedToken?: string,
    ): Promise<Study[]> {
        if (!this.pendingLegacyUnlinkIds.size || !navigator.onLine) return [];
        const token = await this.client.getAccessToken();
        if (expectedToken !== undefined) await this.client.assertSession(expectedToken);
        const owner = await this.cacheOwner();
        if (this.pendingLegacyOwner !== owner) {
            this.syncPendingLegacyOwner(owner);
            return [];
        }
        const updated: Study[] = [];
        for (const id of [...this.pendingLegacyUnlinkIds]) {
            if (options.skipStudyIds?.has(id) || options.shouldSkip?.(id)) continue;
            let currentFile: DriveFileResponse;
            try {
                currentFile = await this.client
                    .request(this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}), {}, token)
                    .then((r) => r.json() as Promise<DriveFileResponse>);
            } catch (err) {
                if (err instanceof DriveError && err.status === 404) {
                    this.pendingLegacyUnlinkIds.delete(id);
                    continue;
                }
                throw err;
            }
            if (currentFile.trashed || currentFile.appProperties?.misEstudios !== 'estudio-v1') {
                this.pendingLegacyUnlinkIds.delete(id);
                continue;
            }
            const cleanedDescription = stripLegacyDocumentIds(currentFile.description);
            if (cleanedDescription === null) {
                try {
                    const cleanStudy = this.client.parseRecord(currentFile);
                    await this.client.assertSession(token);
                    if (this.cacheWrites) await storage.writeSessionStudies(owner, [this.studyToRecord(cleanStudy)]);
                    updated.push(cleanStudy);
                } catch (err) {
                    if (err instanceof DriveError || err instanceof Error && err.name === 'DriveSessionError') throw err;
                }
                this.pendingLegacyUnlinkIds.delete(id);
                continue;
            }
            let preview: Study;
            try {
                preview = this.client.parseRecord({...currentFile, description: cleanedDescription});
            } catch {
                this.pendingLegacyUnlinkIds.delete(id);
                continue;
            }
            if (options.skipStudyIds?.has(id) || options.shouldSkip?.(id)) continue;
            await this.client.assertSession(token);
            let response: DriveFileResponse;
            if (currentFile.mimeType === 'application/json') {
                const name = currentFile.name?.trim() || studyFileName(preview, undefined);
                const media = new Blob([cleanedDescription], {type: 'application/json'});
                response = await this.client.upload(`files/${encodeURIComponent(id)}`, 'PATCH', {
                    name,
                    description: cleanedDescription,
                    mimeType: 'application/json',
                }, media, 'application/json', undefined, token);
            } else {
                response = await this.client
                    .request(
                        this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}),
                        this.client.jsonBody('PATCH', {description: cleanedDescription}),
                        token,
                    )
                    .then((r) => r.json() as Promise<DriveFileResponse>);
            }
            await this.client.assertSession(token);
            const saved = this.client.parseRecord(response);
            if (this.cacheWrites) await storage.writeSessionStudies(owner, [this.studyToRecord(saved)]);
            this.pendingLegacyUnlinkIds.delete(id);
            updated.push(saved);
        }
        return updated;
    }
}

const ENTRY_FIELDS = 'id,name,description,version,modifiedTime,mimeType,trashed,appProperties';
