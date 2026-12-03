import {cleanPreventiveChecks} from '@domain/health-tracking';
import {DriveConflictError, type DriveClient, type DriveFileResponse} from './drive-api';
import {storage} from '@core/storage';
import type {HealthProfile, HealthProfileDraft, Medication} from '@domain/models';
import {isValidDate} from '@domain/utils';

const ENTRY_FIELDS = 'id,name,description,version,modifiedTime,mimeType,trashed,appProperties';
const DELETED_FIELDS = `${ENTRY_FIELDS},explicitlyTrashed`;
const MARKER = 'perfil-v1';

function cleanStringList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of value) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLocaleLowerCase('es');
        if (!seen.has(lower)) {
            seen.add(lower);
            result.push(trimmed);
        }
    }
    return result;
}

function cleanMedications(value: unknown): Medication[] {
    if (!Array.isArray(value)) return [];
    const result: Medication[] = [];
    for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const raw = item as Record<string, unknown>;
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        const frequency = typeof raw.frequency === 'string' ? raw.frequency.trim() : '';
        const instructions = typeof raw.instructions === 'string' ? raw.instructions.trim() : '';
        if (!name && !frequency && !instructions) continue;
        result.push({
            name,
            ...(frequency ? {frequency} : {}),
            ...(instructions ? {instructions} : {}),
        });
    }
    return result;
}

function cleanOptionalText(value: unknown, maxLen = 200): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim().slice(0, maxLen);
    return trimmed || undefined;
}

export class DriveProfileRepository {
    constructor(public client: DriveClient) {
    }

    private parse(file: DriveFileResponse): HealthProfile {
        const ID_PATTERN = /^[\w-]+$/;
        if (!ID_PATTERN.test(file.id) || file.trashed || file.appProperties?.misEstudios !== MARKER) {
            throw new Error('Ficha médica no disponible.');
        }
        const item = this.client.parseDescription<HealthProfileDraft>(
            file,
            'Drive tiene una ficha médica que no se puede leer.',
        );
        const birthDate = isValidDate(item.birthDate) ? item.birthDate : undefined;
        return {
            id: file.id,
            fullName: cleanOptionalText(item.fullName, 120),
            birthDate,
            bloodType: cleanOptionalText(item.bloodType, 16),
            allergies: cleanStringList(item.allergies),
            chronicConditions: cleanStringList(item.chronicConditions),
            regularMedications: cleanMedications(item.regularMedications),
            preventiveChecks: item.preventiveChecks === undefined ? undefined : cleanPreventiveChecks(item.preventiveChecks),
            insuranceProvider: cleanOptionalText(item.insuranceProvider, 120),
            insurancePlan: cleanOptionalText(item.insurancePlan, 120),
            insuranceMemberId: cleanOptionalText(item.insuranceMemberId, 80),
            emergencyContactName: cleanOptionalText(item.emergencyContactName, 120),
            emergencyContactPhone: cleanOptionalText(item.emergencyContactPhone, 60),
            notes: cleanOptionalText(item.notes, 2000),
            revision: file.version,
        };
    }

    async getProfile(): Promise<HealthProfile | null> {
        const token = await this.client.getAccessToken();
        const owner = await this.client.cacheOwner();
        if (!navigator.onLine) {
            const cached = await storage.readSessionDirectory<HealthProfile>(owner, 'profileCache');
            if (cached) {
                await this.client.assertSession(token);
                return cached[0] ?? null;
            }
        }
        const files = await this.client.listFiles(MARKER, ENTRY_FIELDS, token);
        const parsed = files.map((file) => this.parse(file));
        const current = parsed[0] ?? null;
        await this.client.assertSession(token);
        await storage.writeSessionDirectory(owner, 'profileCache', current ? [current] : []);
        await this.client.assertSession(token);
        return current;
    }

    async listDeleted() {
        if (!navigator.onLine) return [];
        const token = await this.client.getAccessToken();
        const files = await this.client.listFiles(MARKER, DELETED_FIELDS, token, true);
        return files
            .filter(file => file.trashed && file.appProperties?.misEstudios === MARKER)
            .map(file => ({
                id: file.id,
                title: 'Ficha médica personal',
                date: '',
                revision: file.version,
                deletedAt: file.appProperties?.deletedAt ?? '',
                recoverable: Boolean(file.explicitlyTrashed && file.version),
            }));
    }

    async restore(id: string, revision: string): Promise<HealthProfile> {
        if (!navigator.onLine) throw new Error('Conectate a Drive para recuperar tu ficha médica.');
        if (!/^[\w-]+$/.test(id) || !revision) throw new DriveConflictError('perfil');
        const token = await this.client.getAccessToken();
        const owner = await this.client.cacheOwner();
        return this.withProfileLock(owner, async () => {
            await this.client.assertSession(token);
            const url = this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: DELETED_FIELDS});
            const file = await this.client.request(url, {}, token).then(r => r.json() as Promise<DriveFileResponse>);
            if (file.appProperties?.misEstudios !== MARKER) throw new DriveConflictError('perfil');
            if (!file.trashed && file.appProperties.restoredRevision === revision) return this.cacheProfile(file, token, owner);
            if (!file.trashed || !file.explicitlyTrashed || file.version !== revision) {
                throw new DriveConflictError('perfil');
            }
            if ((await this.client.listFiles(MARKER, ENTRY_FIELDS, token)).length) {
                throw new Error('Ya existe una ficha médica activa en Drive.');
            }
            const restored = await this.client.request(url, this.client.jsonBody('PATCH', {
                trashed: false,
                appProperties: {...file.appProperties, deletedAt: null, restoredRevision: revision},
            }), token).then(r => r.json() as Promise<DriveFileResponse>);
            return this.cacheProfile(restored, token, owner);
        });
    }

    private async withProfileLock<T>(owner: string, action: () => Promise<T>): Promise<T> {
        return navigator.locks ? navigator.locks.request(`mis-estudios-profile-${owner}`, action) : action();
    }

    private async cacheProfile(file: DriveFileResponse, token: string, owner: string): Promise<HealthProfile> {
        const profile = this.parse(file);
        await this.client.assertSession(token);
        await storage.writeSessionDirectory(owner, 'profileCache', [profile]);
        await this.client.assertSession(token);
        return profile;
    }

    async save(draft: HealthProfileDraft): Promise<HealthProfile> {
        if (draft.birthDate && !isValidDate(draft.birthDate)) {
            throw new Error('Ingresá una fecha de nacimiento válida.');
        }
        const token = await this.client.getAccessToken();
        const owner = await this.client.cacheOwner();
        let existingFile: DriveFileResponse | null = null;
        let existingProfile: HealthProfile | null = null;
        if (draft.id) {
            const fetched = await this.client
                .request(
                    this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(draft.id)}`, {fields: ENTRY_FIELDS}),
                    {},
                    token,
                )
                .then((r) => r.json() as Promise<DriveFileResponse>);
            existingFile = fetched;
            existingProfile = this.parse(fetched);
            if (!draft.revision || existingProfile.revision !== draft.revision) {
                throw new DriveConflictError('perfil');
            }
        }
        const preventiveChecks = draft.preventiveChecks === undefined
            ? existingProfile?.preventiveChecks
            : cleanPreventiveChecks(draft.preventiveChecks);
        const payload = {
            ...(cleanOptionalText(draft.fullName, 120) ? {fullName: cleanOptionalText(draft.fullName, 120)} : {}),
            ...(draft.birthDate && isValidDate(draft.birthDate) ? {birthDate: draft.birthDate} : {}),
            ...(cleanOptionalText(draft.bloodType, 16) ? {bloodType: cleanOptionalText(draft.bloodType, 16)} : {}),
            allergies: cleanStringList(draft.allergies),
            chronicConditions: cleanStringList(draft.chronicConditions),
            regularMedications: cleanMedications(draft.regularMedications),
            ...(preventiveChecks ? {preventiveChecks} : {}),
            ...(cleanOptionalText(draft.insuranceProvider, 120) ? {insuranceProvider: cleanOptionalText(draft.insuranceProvider, 120)} : {}),
            ...(cleanOptionalText(draft.insurancePlan, 120) ? {insurancePlan: cleanOptionalText(draft.insurancePlan, 120)} : {}),
            ...(cleanOptionalText(draft.insuranceMemberId, 80) ? {insuranceMemberId: cleanOptionalText(draft.insuranceMemberId, 80)} : {}),
            ...(cleanOptionalText(draft.emergencyContactName, 120) ? {emergencyContactName: cleanOptionalText(draft.emergencyContactName, 120)} : {}),
            ...(cleanOptionalText(draft.emergencyContactPhone, 60) ? {emergencyContactPhone: cleanOptionalText(draft.emergencyContactPhone, 60)} : {}),
            ...(cleanOptionalText(draft.notes, 2000) ? {notes: cleanOptionalText(draft.notes, 2000)} : {}),
        };
        const description = JSON.stringify(payload);

        let file: DriveFileResponse;
        if (draft.id && existingFile) {
            await this.client.assertSession(token);
            file = await this.client
                .request(
                    this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(draft.id)}`, {fields: ENTRY_FIELDS}),
                    this.client.jsonBody('PATCH', {description}),
                    token,
                )
                .then((r) => r.json() as Promise<DriveFileResponse>);
        } else {
            return this.withProfileLock(owner, async () => {
                const existing = await this.client.listFiles(MARKER, ENTRY_FIELDS, token);
                if (existing.length) {
                    const prior = existing.find(item => item.id === draft.createId && item.description === description);
                    if (!prior) throw new DriveConflictError('perfil');
                    return this.cacheProfile(prior, token, owner);
                }
                let created: DriveFileResponse;
                const id = draft.createId ?? await this.client.reserveId(token);
                const folder = await this.client.getFolderId(token);
                await this.client.assertSession(token);
                try {
                    created = await this.client.upload(
                        'files',
                        'POST',
                        {
                            id,
                            name: 'Ficha médica personal',
                            description,
                            mimeType: 'application/json',
                            parents: [folder],
                            appProperties: {misEstudios: MARKER},
                        },
                        new Blob([description], {type: 'application/json'}),
                        'application/json',
                        undefined,
                        token,
                    );
                } catch (err) {
                    if (this.client.shouldRethrowCreateError(draft.createId, err)) throw err;
                    created = await this.client
                        .request(
                            this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {fields: ENTRY_FIELDS}),
                            {},
                            token,
                        )
                        .then((r) => r.json() as Promise<DriveFileResponse>);
                    if (created.description !== description) throw new DriveConflictError('perfil');
                }
                return this.cacheProfile(created, token, owner);
            });
        }
        return this.cacheProfile(file, token, owner);
    }
}
