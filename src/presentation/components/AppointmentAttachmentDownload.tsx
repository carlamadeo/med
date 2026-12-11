import {useEffect, useRef, useState} from 'preact/hooks';
import type {Appointment, AppointmentAttachment} from '@domain/models';
import {isLocalDemo, offline} from '../state/store';
import {AppointmentAttachmentReminder} from './AttachmentReminder';
import {getAppointmentAttachment} from '../utils/appointmentEditor';

export function AppointmentAttachmentDownload({appointment, attachment}: {
    appointment: Appointment;
    attachment: AppointmentAttachment;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const current = useRef<Appointment | null>(appointment);
    current.current = appointment;
    useEffect(() => () => {
        current.current = null;
    }, []);

    async function download() {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            const file = await getAppointmentAttachment(appointment, attachment.id);
            if (current.current !== appointment) return;
            const url = URL.createObjectURL(file);
            const link = document.createElement('a');
            link.href = url;
            link.download = file.name;
            document.body.append(link);
            try {
                link.click();
            } finally {
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        } catch (cause) {
            if (current.current === appointment) {
                setError(cause instanceof Error ? cause.message : 'No se pudo descargar el archivo.');
            }
        } finally {
            if (current.current) setBusy(false);
        }
    }

    const unavailable = offline.value && !isLocalDemo.value;
    return <div className="appointment-attachment">
        <span className="appointment-attachment-name">{attachment.name}</span>
        {unavailable
            ? <p className="appointment-study-note">Conectate para descargar el archivo.</p>
            : <button type="button" className="button secondary button-sm"
                      aria-label={`Descargar ${attachment.name}`}
                      disabled={busy || Boolean(appointment.syncStatus)} onClick={() => void download()}>
                {busy ? 'Descargando…' : 'Descargar'}
            </button>}
        <AppointmentAttachmentReminder appointment={appointment} attachment={attachment}/>
        {error && <p className="form-error" role="alert">{error}</p>}
    </div>;
}
