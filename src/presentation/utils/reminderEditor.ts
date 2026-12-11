import {driveAuth, driveReminderRepo, DriveSessionError} from '@data';
import {Outbox} from '@data/outbox';
import {cleanReminderDetails, type ReminderDetails, type Reminder} from '@domain/reminders';
import {isLocalDemo, reminders} from '../state/store';
import {enqueueOffline} from './enqueueOffline';

const outbox = new Outbox();

function setReminder(item: Reminder) {
    reminders.value = [...reminders.value.filter(other => other.id !== item.id), item];
}

export async function saveReminder(details: ReminderDetails, existing?: Reminder, expectedToken?: string): Promise<void> {
    if (expectedToken !== undefined && await driveAuth.getAccessToken() !== expectedToken) throw new DriveSessionError();
    const fields = cleanReminderDetails(details);
    const changeId = crypto.randomUUID();
    if (isLocalDemo.value) {
        setReminder({...fields, id: existing?.id ?? changeId, revision: changeId, calendarStatus: 'synced'});
        return;
    }
    const token = expectedToken ?? await driveAuth.getAccessToken();
    const owner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
    if (!owner) throw new Error('Conectate primero para verificar tu cuenta.');
    const draft = {...fields, id: existing?.id, revision: existing?.revision, changeId};
    if (!navigator.onLine) {
        await enqueueOffline(owner, () => outbox.enqueueReminderSave(owner, draft), token);
        window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
        return;
    }
    const save = async () => {
        if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
        if (draft.id && (await outbox.list(owner)).some(item => item.reminderDraft?.id === draft.id)) {
            throw new Error('Este recordatorio ya tiene un cambio pendiente. Sincronizalo o revisalo antes de editarlo.');
        }
        return driveReminderRepo.save(draft, token);
    };
    const item = navigator.locks ? await navigator.locks.request(`mis-estudios-outbox:${owner}`, save) : await save();
    if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
    setReminder(item);
    await syncReminderNotifications([item]);
}

export async function syncReminderNotifications(items: Reminder[]): Promise<void> {
    const token = await driveAuth.getAccessToken();
    const updated = await driveReminderRepo.syncPending(items, token);
    if (await driveAuth.getAccessToken() !== token) return;
    for (const item of updated) {
        const inMemory = reminders.value.find(other => other.id === item.id);
        const before = items.find(other => other.id === item.id);
        if (inMemory && inMemory.revision === before?.revision) setReminder(item);
    }
}
