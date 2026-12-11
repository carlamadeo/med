import {scheduledInstant} from './appointments';

export type DocumentReminderSource =
    | {kind: 'prescription'; eventId: string; documentId?: string}
    | {kind: 'prescription' | 'order'; appointmentId: string; attachmentId: string};

export type ReminderSource = {kind: 'booking'} | DocumentReminderSource;

export interface ReminderSchedule {
    date: string;
    time: string;
    timeZone: string;
}

export interface ReminderDetails extends ReminderSchedule {
    source: ReminderSource;
    title: string;
    professional: string;
    specialty: string;
    completed: boolean;
}

export interface ReminderDraft extends ReminderDetails {
    id?: string;
    revision?: string;
    createId?: string;
    changeId: string;
}

export interface Reminder extends ReminderDetails {
    id: string;
    revision: string;
    calendarStatus: 'pending' | 'synced' | 'missed';
}

export function reminderLabel(source: ReminderSource): string {
    switch (source.kind) {
        case 'booking': return 'Pedir turno';
        case 'order': return 'Orden de estudio';
        case 'prescription': return 'Receta';
    }
}

export function cleanReminderDetails(draft: ReminderDetails): ReminderDetails {
    const {source, date, time, timeZone, completed} = draft;
    const validId = (id: unknown) => typeof id === 'string' && /^[\w-]+$/.test(id);
    if (!source || (source.kind !== 'booking' &&
        !(source.kind === 'prescription' && 'eventId' in source && validId(source.eventId) &&
            (source.documentId === undefined || validId(source.documentId))) &&
        !((source.kind === 'prescription' || source.kind === 'order') && 'appointmentId' in source &&
            validId(source.appointmentId) && validId(source.attachmentId)))) {
        throw new Error('El documento vinculado al recordatorio no es válido.');
    }
    if (!scheduledInstant(draft) || typeof completed !== 'boolean') {
        throw new Error('Elegí una fecha y hora válidas para el aviso.');
    }
    const title = draft.title?.trim().slice(0, 200);
    const professional = draft.professional?.trim().slice(0, 160) ?? '';
    const specialty = draft.specialty?.trim().slice(0, 100) ?? '';
    if (source.kind === 'booking' && !professional && !specialty) {
        throw new Error('Ingresá el profesional o la especialidad.');
    }
    return {source, title: title || reminderLabel(source), professional, specialty, date, time, timeZone, completed};
}
