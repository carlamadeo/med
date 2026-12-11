import {storage} from '@core/storage';
import {cleanReminderDetails, type Reminder, type ReminderDetails, type ReminderDraft} from '@domain/reminders';
import {DriveConflictError, type DriveClient, type DriveFileResponse} from './drive-api';
import type {GoogleCalendarRepository} from './google-calendar';

const ROOT = 'https://www.googleapis.com/drive/v3/';
const MARKER = 'pendiente-v1';
const FIELDS = 'id,description,version,trashed,appProperties';
const NAME = 'Pendiente en Mis estudios';
const INVALID = 'Drive tiene un pendiente cuya ficha no se puede leer.';

export class DriveReminderRepository {
    constructor(private client: DriveClient, private calendar: GoogleCalendarRepository) {}

    private parse(file: DriveFileResponse): Reminder {
        if (file.trashed || file.appProperties?.misEstudios !== MARKER) throw new Error(INVALID);
        const fields = this.client.parseDescription<ReminderDetails & {changeId: string}>(file, INVALID);
        if (!fields || typeof fields.changeId !== 'string') throw new Error(INVALID);
        const confirmation = file.appProperties.calendarChange;
        return {
            ...cleanReminderDetails(fields),
            id: file.id,
            revision: fields.changeId,
            calendarStatus: confirmation === fields.changeId ? 'synced'
                : confirmation === 'missed:' + fields.changeId ? 'missed' : 'pending',
        };
    }

    private url(id: string): string {
        return this.client.url(ROOT, `files/${encodeURIComponent(id)}`, {fields: FIELDS});
    }

    private async get(id: string, token: string): Promise<Reminder> {
        const response = await this.client.request(this.url(id), {}, token);
        return this.parse(await response.json() as DriveFileResponse);
    }

    async list(): Promise<Reminder[]> {
        const token = await this.client.getAccessToken();
        const owner = await this.client.cacheOwner();
        if (!navigator.onLine) {
            const cached = await storage.readSessionDirectory<Reminder>(owner, 'remindersCache');
            await this.client.assertSession(token);
            return cached ?? [];
        }
        const files = await this.client.listFiles(MARKER, FIELDS, token);
        const reminders = files.map(file => this.parse(file));
        await this.client.assertSession(token);
        await storage.writeSessionDirectory(owner, 'remindersCache', reminders);
        await this.client.assertSession(token);
        return reminders;
    }

    private async updateCache(owner: string, reminder: Reminder): Promise<void> {
        await storage.updateSessionDirectory<Reminder>(owner, 'remindersCache', cached =>
            cached ? [...cached.filter(item => item.id !== reminder.id), reminder] : null,
        );
    }

    async save(draft: ReminderDraft, token: string): Promise<Reminder> {
        const fields = cleanReminderDetails(draft);
        const description = JSON.stringify({...fields, changeId: draft.changeId});
        await this.client.assertSession(token);
        const owner = await this.client.cacheOwner();
        await this.client.assertSession(token);
        let saved: Reminder;
        if (draft.id) {
            const current = await this.get(draft.id, token);
            if (current.revision === draft.changeId) return current;
            if (current.revision !== draft.revision) throw new DriveConflictError('pendiente');
            const result = await this.client.request(
                this.url(draft.id), this.client.jsonBody('PATCH', {description}), token,
            );
            saved = this.parse(await result.json() as DriveFileResponse);
        } else {
            const id = draft.createId ?? await this.client.reserveId(token);
            const folder = await this.client.getFolderId(token);
            await this.client.assertSession(token);
            try {
                const file = await this.client.upload('files', 'POST', {
                    id, description, name: NAME, mimeType: 'application/json',
                    parents: [folder], appProperties: {misEstudios: MARKER},
                }, new Blob([description], {type: 'application/json'}), 'application/json', undefined, token);
                saved = this.parse(file);
            } catch (error) {
                if (this.client.shouldRethrowCreateError(draft.createId, error)) throw error;
                saved = await this.get(id, token);
                if (saved.revision !== draft.changeId) throw new DriveConflictError('pendiente');
            }
        }
        await this.client.assertSession(token);
        await this.updateCache(owner, saved);
        return saved;
    }

    async syncPending(reminders: Reminder[], token: string): Promise<Reminder[]> {
        if (!navigator.onLine || !this.client.hasCalendarAccess ||
            !reminders.some(item => item.calendarStatus === 'pending')) return reminders;
        await this.client.assertSession(token);
        const owner = await this.client.cacheOwner();
        const sync = async () => {
            const result: Reminder[] = [];
            for (const item of reminders) {
                if (item.calendarStatus !== 'pending') {
                    result.push(item);
                    continue;
                }
                try {
                    const current = await this.get(item.id, token);
                    if (current.calendarStatus !== 'pending') {
                        result.push(current);
                        continue;
                    }
                    const status = await this.calendar.syncReminder(current, token);
                    const confirmation = status === 'missed' ? 'missed:' + current.revision : current.revision;
                    const response = await this.client.request(this.url(item.id), this.client.jsonBody('PATCH', {
                        appProperties: {misEstudios: MARKER, calendarChange: confirmation},
                    }), token);
                    const saved = this.parse(await response.json() as DriveFileResponse);
                    await this.client.assertSession(token);
                    await this.updateCache(owner, saved);
                    result.push(saved);
                } catch {
                    await this.client.assertSession(token);
                    result.push(item);
                }
            }
            return result;
        };
        const lock = `mis-estudios-reminders:${this.client.cachedAccountId()}`;
        return navigator.locks ? navigator.locks.request(lock, sync) : sync();
    }
}
