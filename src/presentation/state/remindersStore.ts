import {computed, signal} from '@preact/signals';
import type {DocumentReminderSource, Reminder, ReminderDetails, ReminderSchedule, ReminderSource} from '@domain/reminders';
import {pendingChanges} from './outboxStore';

export type ReminderInitial = Pick<ReminderDetails, 'source' | 'title' | 'professional' | 'specialty'>;

export const reminders = signal<Reminder[]>([]);
export const reminderEditor = signal<{
    initial: ReminderInitial;
    reminder?: Reminder;
    staged?: {
        schedule?: ReminderSchedule;
        onSave: (schedule: ReminderSchedule | undefined) => void;
    };
} | null>(null);
export const queuedReminderChanges = computed(() => pendingChanges.value.filter(entry => entry.reminderDraft));

function matchesDocument(source: DocumentReminderSource, candidate: ReminderSource) {
    if (candidate.kind !== source.kind) return false;
    return 'eventId' in source
        ? 'eventId' in candidate && candidate.eventId === source.eventId && candidate.documentId === source.documentId
        : 'appointmentId' in candidate && candidate.appointmentId === source.appointmentId &&
            candidate.attachmentId === source.attachmentId;
}

export function documentReminderState(source: DocumentReminderSource) {
    return {
        saved: reminders.value.find(item => (!item.completed || item.calendarStatus === 'pending') && matchesDocument(source, item.source)),
        queued: queuedReminderChanges.value.find(entry => entry.reminderDraft && matchesDocument(source, entry.reminderDraft.source)),
    };
}

export function openReminderEditor(initial: ReminderInitial) {
    const source = initial.source;
    reminderEditor.value = {
        initial,
        reminder: source.kind === 'booking' ? undefined : documentReminderState(source).saved,
    };
}
