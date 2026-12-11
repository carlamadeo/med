import {scheduledInstant} from '@domain/appointments';
import type {Appointment, AppointmentAttachment} from '@domain/models';
import type {DocumentReminderSource, ReminderSchedule} from '@domain/reminders';
import {documentReminderState, openReminderEditor, type ReminderInitial} from '../state/remindersStore';

type AttachmentReminderInitial = ReminderInitial & {source: DocumentReminderSource};

export function AttachmentReminder({initial, existingOnly = false}: {
    initial: AttachmentReminderInitial;
    existingOnly?: boolean;
}) {
    const {saved, queued} = documentReminderState(initial.source);
    const schedule = queued?.reminderDraft ?? saved;
    if (existingOnly && !schedule) return null;
    const status = queued?.status === 'conflict' ? 'Requiere revisión en Cambios pendientes'
        : queued ? 'Guardado en este dispositivo · por sincronizar'
            : saved?.calendarStatus === 'missed' ? 'Venció antes de sincronizarse'
                : saved?.calendarStatus === 'pending'
                    ? saved.completed ? 'Por retirar de Google Calendar' : 'Por sincronizar con Google Calendar'
                    : '';

    return <ReminderControl title={initial.title} schedule={schedule?.completed ? undefined : schedule}
                            hasReminder={Boolean(schedule)} status={status} onOpen={() => openReminderEditor(initial)}/>;
}

export function ReminderControl({title, schedule, hasReminder = Boolean(schedule), status, onOpen}: {
    title: string;
    schedule?: ReminderSchedule;
    hasReminder?: boolean;
    status?: string;
    onOpen: () => void;
}) {
    const label = `${hasReminder ? 'Editar aviso' : 'Configurar aviso'} para ${title}`;
    return <span className="attachment-reminder">
        <button type="button" className="button ghost icon-button attachment-reminder-button"
                aria-label={label} title={label} aria-haspopup="dialog"
                data-scheduled={schedule ? '' : undefined} onClick={onOpen}>
            <svg className="icon" aria-hidden="true"><use href="#i-calendar-clock"/></svg>
        </button>
        {schedule && <time dateTime={scheduledInstant(schedule)?.toISOString()}>{schedule.date.split('-').reverse().join('/')} · {schedule.time}</time>}
        {status && <span role="status">{status}</span>}
    </span>;
}

export function AppointmentAttachmentReminder({appointment, attachment}: {
    appointment: Appointment;
    attachment: AppointmentAttachment;
}) {
    if (appointment.syncStatus) return null;
    return <AttachmentReminder initial={{
        source: {kind: attachment.category, appointmentId: appointment.id, attachmentId: attachment.id},
        title: attachment.name,
        professional: appointment.professional,
        specialty: appointment.specialty ?? '',
    }}/>;
}
