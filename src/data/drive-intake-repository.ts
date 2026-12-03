import {storage} from '@core/storage';
import {CONFIG} from '@core/config';
import type {DriveClient, DriveFileResponse} from './drive-api';
import type {IntakeCandidate} from '@domain/repository';
import {validateDocument} from './pdf-analysis';

const INTAKE_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

export class DriveIntakeRepository {
    constructor(private client: DriveClient) {
    }

    private parseCandidate(file: DriveFileResponse): IntakeCandidate {
        return {
            id: file.id,
            name: file.name || 'Informe.pdf',
            mimeType: file.mimeType,
            modifiedTime: file.modifiedTime ?? '',
            size: Number(file.size) || 0,
            status: 'new',
        };
    }

    async listCandidates(folderId: string): Promise<IntakeCandidate[]> {
        const owner = await this.client.cacheOwner();
        const candidates: IntakeCandidate[] = [];
        let pageToken = '';
        const query = `'${folderId}' in parents and (mimeType = 'application/pdf' or mimeType = 'image/jpeg' or mimeType = 'image/png') and trashed = false`;
        do {
            const response = await this.client.request(
                this.client.url('https://www.googleapis.com/drive/v3/', 'files', {
                    q: query,
                    spaces: 'drive',
                    pageSize: '100',
                    fields: `nextPageToken,files(${ENTRY_FIELDS},size)`,
                    ...(pageToken ? {pageToken} : {}),
                })
            ).then((r) => r.json() as Promise<DriveFileResponse>);

            const files = (response.files ?? []).filter(file =>
                INTAKE_MIMES.has(file.mimeType) && file.appProperties?.misEstudios !== CONFIG.DRIVE_APP_PROPERTIES.STUDY,
            );
            candidates.push(...files.map((f) => this.parseCandidate(f)));
            pageToken = response.nextPageToken ?? '';
        } while (pageToken);

        // Load status from local storage (imported/discarded/pending)
        const stored = await storage.readSessionDirectory<IntakeCandidate>(owner, 'intakeCandidatesStatus');
        if (stored) {
            const statusMap = new Map(stored.map(c => [c.id, c.status]));
            candidates.forEach(c => {
                if (statusMap.has(c.id)) c.status = statusMap.get(c.id)!;
            });
        }
        return candidates;
    }

    async getPdfFile(fileId: string, name = 'informe.pdf', expectedMime = 'application/pdf'): Promise<File> {
        const response = await this.client.request(
            this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(fileId)}`, {alt: 'media'})
        );
        const blob = await response.blob();
        const initialType = blob.type.split(';')[0] || expectedMime;
        const raw = new File([blob], name, {type: INTAKE_MIMES.has(initialType) ? initialType : expectedMime});
        const validated = await validateDocument(raw);
        return raw.type === validated ? raw : new File([raw], raw.name, {type: validated});
    }
}

const ENTRY_FIELDS = 'id,name,description,version,modifiedTime,mimeType,trashed,appProperties';
