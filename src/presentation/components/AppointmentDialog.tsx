import {saveReminder} from '../utils/reminderEditor';
import {useEffect, useRef, useState} from 'preact/hooks';
import {
    APPOINTMENT_ATTACHMENT_CATEGORIES,
    appointmentAttachments,
    nextAppointmentAttachmentBaseName,
} from '@domain/appointments';
import {cleanReimbursementStatus, reimbursementLabels} from '@domain/health-tracking';
import {findDoctorByName} from '@domain/doctors';
import {COMMON_SPECIALTIES, specialtyNames} from '@domain/library';
import type {Appointment, AppointmentAttachmentInput, AppointmentDraft} from '@domain/models';
import type {ReminderDraft, ReminderSchedule} from '@domain/reminders';
import {normalize} from '@domain/utils';
import {driveAuth} from '@data';
import {
    appointmentEditor,
    closeAppointmentEditor,
    doctorDirectory,
    isLocalDemo,
    operations,
    reminderEditor,
    visibleAppointments,
    visibleDoctors,
    visibleMedicalEvents,
} from '../state/store';
import {
    buildProfessionalOptions,
    deleteAppointment,
    resolveProfessionalSpecialty,
    saveAppointment,
    syncAutoField,
} from '../utils/appointmentEditor';
import {preferences} from '../state/preferencesStore';
import {useFocusTrap} from '../utils/focusTrap';
import {AppointmentStudyPicker} from './AppointmentStudies';
import {AutocompleteTextField} from './AutocompleteTextField';
import {ReminderControl} from './AttachmentReminder';
import {ConfirmActionDialog} from './ConfirmActionDialog';

function parseCost(value: FormDataEntryValue | null): number | null {
    const raw = typeof value === 'string' ? value.trim().replace(',', '.') : '';
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
}

function attachmentExtension(file: File): string {
    const matched = file.name.match(/\.(?:pdf|jpe?g|png)$/i)?.[0];
    if (matched) return matched.toLowerCase();
    if (file.type === 'application/pdf') return '.pdf';
    if (file.type === 'image/jpeg') return '.jpg';
    if (file.type === 'image/png') return '.png';
    return '';
}

function renameAttachment(attachment: AppointmentAttachmentInput, value: FormDataEntryValue | null): AppointmentAttachmentInput {
    if (typeof value !== 'string') return attachment;
    const {file} = attachment;
    const extension = attachmentExtension(file);
    const originalName = file.name.slice(0, file.name.length - extension.length);
    let name = value.trim();
    if (!name || name === originalName) return attachment;
    if (extension && name.toLowerCase().endsWith(extension.toLowerCase())) {
        name = name.slice(0, -extension.length);
    }
    name = name.replace(/[<>:"\\|?*/]/g, '_').replace(/[. ]+$/, '');
    if (!name) return attachment;
    return {...attachment, file: new File([file], `${name}${extension}`, {type: file.type, lastModified: file.lastModified})};
}

type AttachmentSchedules = Partial<Record<string, ReminderSchedule>>;

interface AppointmentFormProps {
    editor: NonNullable<typeof appointmentEditor.value>;
    busy: boolean;
    message: string;
    error: string | null;
    onSubmit: (event: Event, attachments: AppointmentAttachmentInput[], schedules: AttachmentSchedules) => Promise<void>;
    onClose: () => void;
    onRequestDelete: () => void;
}

function AppointmentForm({
                             editor,
                             busy,
                             message,
                             error,
                             onSubmit,
                             onClose,
                             onRequestDelete,
                         }: AppointmentFormProps) {
    const appointment = editor.appointment;
    const consultation = editor.mode === 'consultation';
    const registering = consultation && appointment?.status === 'scheduled';
    const directory = doctorDirectory.value;
    const bookingReminder = editor.mode === 'appointment' ? editor.bookingReminder : undefined;
    const initialProfessional = appointment?.professional ?? bookingReminder?.professional ?? '';
    const initialSpecialty = appointment?.specialty ?? bookingReminder?.specialty ?? '';
    const initialDoctor = findDoctorByName(directory, initialProfessional);

    const [professional, setProfessional] = useState(initialProfessional);
    const [specialty, setSpecialty] = useState(initialSpecialty);
    const [location, setLocation] = useState(appointment?.location ?? '');
    const [reimbursementStatus, setReimbursementStatus] = useState(appointment?.reimbursementStatus ?? '');
    const [newAttachments, setNewAttachments] = useState<AppointmentAttachmentInput[]>([]);
    const [attachmentSchedules, setAttachmentSchedules] = useState<AttachmentSchedules>({});
    const [removedAttachmentIds, setRemovedAttachmentIds] = useState<string[]>([]);
    const savedAttachments = appointmentAttachments(appointment);

    const autoLocationRef = useRef<string | null>(
        appointment?.location &&
        initialDoctor?.addresses.some((addr) => normalize(addr) === normalize(appointment.location!))
            ? appointment.location
            : null,
    );
    const initialResolvedSpecialty = resolveProfessionalSpecialty(
        initialProfessional,
        directory,
        visibleAppointments.value,
        visibleMedicalEvents.value,
    );
    const autoSpecialtyRef = useRef<string | null>(
        initialSpecialty &&
        initialResolvedSpecialty &&
        normalize(initialResolvedSpecialty) === normalize(initialSpecialty)
            ? initialSpecialty
            : null,
    );

    const handleProfessionalChange = (nextValue: string) => {
        setProfessional(nextValue);
        const matched = findDoctorByName(directory, nextValue);
        const nextDefault = matched?.addresses[0] ?? '';
        syncAutoField(location, nextDefault, autoLocationRef, setLocation);

        const nextSpecialty = resolveProfessionalSpecialty(
            nextValue,
            directory,
            visibleAppointments.value,
            visibleMedicalEvents.value,
        );
        syncAutoField(specialty, nextSpecialty, autoSpecialtyRef, setSpecialty);
    };

    const {consultationMode, timeZone} = preferences.value;
    const specialties = !consultation
        ? specialtyNames(
            [...visibleAppointments.value, ...visibleMedicalEvents.value, ...visibleDoctors.value],
            COMMON_SPECIALTIES,
        )
        : [];

    const professionalOptions = !consultation
        ? buildProfessionalOptions(
            directory,
            visibleAppointments.value,
            visibleMedicalEvents.value,
            operations.value,
        )
        : [];

    const selectedDoctor = !consultation ? findDoctorByName(directory, professional) : undefined;
    const title = consultation
        ? registering
            ? 'Registrar consulta'
            : 'Editar consulta'
        : appointment
            ? 'Editar turno'
            : 'Agendar turno';
    const saveLabel = consultation ? 'Guardar consulta' : 'Guardar turno';

    return (
        <form id="appointment-form" onSubmit={event => void onSubmit(event, newAttachments, attachmentSchedules)}>
            <div className="dialog-heading">
                <div>
                    <p className="eyebrow">Seguimiento</p>
                    <h2 id="appointment-dialog-title">{title}</h2>
                </div>
                <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose} disabled={busy}>
                    <svg className="icon">
                        <use href="#i-close"/>
                    </svg>
                </button>
            </div>

            <div className="form-grid two">
                {!consultation && (
                    <>
                        <label className="field">
                            <span>Fecha</span>
                            <input
                                id="appointment-date"
                                name="date"
                                type="date"
                                defaultValue={appointment?.date ?? ''}
                                required
                                disabled={busy}
                            />
                        </label>
                        <label className="field">
                            <span>Hora</span>
                            <input
                                id="appointment-time"
                                name="time"
                                type="time"
                                defaultValue={appointment?.time ?? ''}
                                aria-describedby="appointment-timezone-hint"
                                required
                                disabled={busy}
                            />
                        </label>
                        <p className="hint field wide" id="appointment-timezone-hint">
                            Zona horaria: {appointment?.timeZone ?? timeZone}
                        </p>
                        <AutocompleteTextField
                            id="appointment-professional"
                            name="professional"
                            label="Profesional"
                            value={professional}
                            onChange={handleProfessionalChange}
                            options={professionalOptions}
                            placeholder="Dra. Pérez"
                            listId="appointment-professionals"
                            className="field wide"
                            disabled={busy}
                        />
                        <AutocompleteTextField
                            id="appointment-specialty"
                            name="specialty"
                            label="Especialidad"
                            value={specialty}
                            onChange={(nextValue) => {
                                autoSpecialtyRef.current = null;
                                setSpecialty(nextValue);
                            }}
                            options={specialties}
                            placeholder="Elegí o escribí una especialidad"
                            listId="appointment-specialties"
                            className="field wide"
                            disabled={busy}
                        />
                        <label className="field wide" htmlFor="appointment-location">
                            <span className="field-label">
                                Lugar o dirección <small aria-hidden="true">Opcional</small>
                            </span>
                            <input
                                id="appointment-location"
                                name="location"
                                type="text"
                                maxLength={240}
                                autoComplete="street-address"
                                placeholder="Consultorio, institución o dirección"
                                value={location}
                                onInput={(event) => {
                                    autoLocationRef.current = null;
                                    setLocation(event.currentTarget.value);
                                }}
                                disabled={busy}
                            />
                        </label>
                        {selectedDoctor && selectedDoctor.addresses.length > 0 && (
                            <div
                                className="appointment-doctor-addresses field wide"
                                role="group"
                                aria-label={`Direcciones de ${selectedDoctor.name}`}
                            >
                                <span className="appointment-addresses-label">Direcciones guardadas</span>
                                <div className="appointment-address-options">
                                    {selectedDoctor.addresses.map((address, index) => {
                                        const selected = normalize(location) === normalize(address);
                                        return (
                                            <button
                                                key={address}
                                                type="button"
                                                className={`appointment-address-option ${selected ? 'is-selected' : ''}`}
                                                aria-pressed={selected}
                                                disabled={busy}
                                                onClick={() => {
                                                    autoLocationRef.current = address;
                                                    setLocation(address);
                                                }}
                                            >
                                                <span>{address}</span>
                                                {index === 0 && (
                                                    <span className="appointment-address-badge">Predeterminada</span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </>
                )}
                <label className={consultation ? 'field' : 'field wide'}>
                    <span>Estado</span>
                    <span className="select-control">
                        <select
                            id="appointment-status"
                            name="status"
                            defaultValue={registering ? 'completed' : (appointment?.status ?? 'scheduled')}
                            disabled={busy}
                        >
                            <option value="cancelled">Cancelado</option>
                            <option value="absent">No asistí</option>
                            <option value="scheduled">Programado</option>
                            <option value="completed">Realizado</option>
                        </select>
                        <svg className="icon" aria-hidden="true">
                            <use href="#i-chevron-down"/>
                        </svg>
                    </span>
                </label>
                {!consultationMode && <label className="field">
                    <span className="field-label">
                        Importe <small aria-hidden="true">Opcional</small>
                    </span>
                    <input
                        id="appointment-cost"
                        name="cost"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0,00"
                        defaultValue={appointment?.cost ?? ''}
                        disabled={busy}
                    />
                </label>}
                {!consultation && (
                    <>
                        <label className="field">
                            <span className="field-label">
                                Cobertura <small aria-hidden="true">Opcional</small>
                            </span>
                            <span className="select-control">
                                <select
                                    id="appointment-coverage"
                                    name="coverage"
                                    defaultValue={appointment?.coverage ?? ''}
                                    disabled={busy}
                                >
                                    <option value="">Desconocida</option>
                                    <option value="partial">Parcial</option>
                                    <option value="none">Sin cobertura</option>
                                    <option value="all">Total</option>
                                </select>
                                <svg className="icon" aria-hidden="true">
                                    <use href="#i-chevron-down"/>
                                </svg>
                            </span >
                        </label>
                        {!consultationMode && (
                            <>
                                <label className="field">
                                    <span className="field-label">
                                        Reintegro <small aria-hidden="true">Opcional</small>
                                    </span>
                                    <span className="select-control">
                                        <select
                                            id="appointment-reimbursement-status"
                                            name="reimbursementStatus"
                                            value={reimbursementStatus}
                                            onChange={(event) => setReimbursementStatus(event.currentTarget.value)}
                                            disabled={busy}
                                        >
                                            <option value="">Sin trámite</option>
                                            {(['pending', 'submitted', 'paid'] as const).map(statusKey => (
                                                <option key={statusKey} value={statusKey}>
                                                    {reimbursementLabels[statusKey]}
                                                </option>
                                            ))}
                                        </select>
                                        <svg className="icon" aria-hidden="true">
                                            <use href="#i-chevron-down"/>
                                        </svg>
                                    </span>
                                </label>
                                {reimbursementStatus === 'paid' && (
                                    <label className="field">
                                        <span className="field-label">Importe reintegrado</span>
                                        <input
                                            id="appointment-reimbursed-amount"
                                            name="reimbursedAmount"
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            required
                                            placeholder="0,00"
                                            defaultValue={appointment?.reimbursedAmount ?? ''}
                                            disabled={busy}
                                        />
                                    </label>
                                )}
                            </>
                        )}
                        {!consultationMode && <label className="field wide">
                            <span className="field-label">
                                Motivo de la consulta <small aria-hidden="true">Opcional</small>
                            </span>
                            <textarea
                                id="appointment-reason"
                                name="reason"
                                defaultValue={appointment?.reason ?? ''}
                                disabled={busy}
                            />
                        </label>}
                    </>
                )}
                {consultation && !consultationMode && (
                    <label className="field wide">
                        <span className="field-label">
                            Notas de la consulta <small aria-hidden="true">Opcional</small>
                        </span>
                        <textarea
                            id="appointment-notes"
                            name="notes"
                            placeholder="Estudio, indicaciones o comentarios"
                            defaultValue={appointment?.notes ?? ''}
                            disabled={busy}
                        />
                    </label>
                )}
            </div>

            {consultation && (['prescription', 'order'] as const).map(category => (
                <fieldset key={category} className="appointment-study-picker" disabled={busy || Boolean(message)}>
                    <legend>{APPOINTMENT_ATTACHMENT_CATEGORIES[category]}</legend>
                    {savedAttachments.filter(item => item.category === category).map(item => {
                        const pendingRemoval = removedAttachmentIds.includes(item.id);
                        return (
                            <div key={item.id} className="appointment-attachment-remove">
                                <div className="appointment-attachment-name">
                                    <span>{item.name}</span>
                                    <span className="appointment-attachment-removal-status" role="status">
                                        {pendingRemoval && 'Se quitará al guardar'}
                                    </span>
                                </div>
                                {pendingRemoval && <input type="hidden" name="removeAttachmentId" value={item.id}/>}
                                <button type="button"
                                        className={pendingRemoval ? 'button quiet button-sm' : 'button ghost icon-button appointment-attachment-remove-button'}
                                        aria-label={pendingRemoval ? `Deshacer la quita de ${item.name}` : `Quitar ${item.name}`}
                                        title={pendingRemoval ? 'Deshacer' : 'Quitar archivo'}
                                        onClick={() => setRemovedAttachmentIds(previous => pendingRemoval
                                            ? previous.filter(id => id !== item.id)
                                            : [...previous, item.id])}>
                                    {!pendingRemoval && <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>}
                                    {pendingRemoval && 'Deshacer'}
                                </button>
                            </div>
                        );
                    })}
                    <label className="field">
                        <span>{category === 'prescription' ? 'Adjuntar recetas' : 'Adjuntar órdenes de estudio'} (PDF, JPG o PNG)</span>
                        <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                               onChange={event => {
                                   const files = Array.from(event.currentTarget.files ?? []);
                                   event.currentTarget.value = '';
                                   if (!files.length) return;
                                   setNewAttachments(previous => {
                                       const existingNames = [
                                           ...savedAttachments
                                               .filter(item => item.category === category && !removedAttachmentIds.includes(item.id))
                                               .map(item => item.name),
                                           ...previous
                                               .filter(item => item.category === category)
                                               .map(item => item.file.name),
                                       ];
                                       const added = files.map(file => {
                                           const extension = attachmentExtension(file);
                                           const baseName = nextAppointmentAttachmentBaseName({
                                               date: appointment?.date,
                                               professional: appointment?.professional,
                                               category,
                                               existingNames,
                                           });
                                           const renamedName = `${baseName}${extension}`;
                                           existingNames.push(renamedName);
                                           const renamedFile = new File([file], renamedName, {
                                               type: file.type,
                                               lastModified: file.lastModified,
                                           });
                                           return {id: crypto.randomUUID(), category, file: renamedFile};
                                       });
                                       return [...previous, ...added];
                                   });
                               }}/>
                    </label>
                    {newAttachments.filter(item => item.category === category).map(({id, file}) => {
                        const extension = attachmentExtension(file);
                        return (
                            <div key={id} className="appointment-attachment-edit">
                                <label className="appointment-attachment-label" htmlFor={`attachment-name-${id}`}>Nombre del archivo</label>
                                <div className="field">
                                    <span className="appointment-attachment-filename">
                                        <input type="text" id={`attachment-name-${id}`} name={`attachment-name-${id}`}
                                               aria-label={`Nombre del archivo: ${file.name}`}
                                               defaultValue={file.name.slice(0, file.name.length - extension.length)}/>
                                        {extension && <span>{extension}</span>}
                                    </span>
                                </div>
                                <div className="appointment-attachment-edit-actions">
                                    {appointment && <ReminderControl title={file.name} schedule={attachmentSchedules[id]} onOpen={() => {
                                        reminderEditor.value = {
                                            initial: {
                                                source: {kind: category, appointmentId: appointment.id, attachmentId: id},
                                                title: file.name,
                                                professional,
                                                specialty,
                                            },
                                            staged: {
                                                schedule: attachmentSchedules[id],
                                                onSave: schedule => setAttachmentSchedules(current => ({...current, [id]: schedule})),
                                            },
                                        };
                                    }}/>}
                                    <button type="button" className="button ghost icon-button appointment-attachment-remove-button"
                                            aria-label={`Quitar ${file.name}`} title="Quitar archivo"
                                            onClick={() => {
                                                setNewAttachments(previous => previous.filter(item => item.id !== id));
                                                setAttachmentSchedules(previous => {
                                                    const next = {...previous};
                                                    delete next[id];
                                                    return next;
                                                });
                                            }}>
                                        <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </fieldset>
            ))}
            {!consultation && (
                <>
                    <label className="field">
                        <span>Recordatorio de Google Calendar</span>
                        <span className="select-control">
                            <select id="appointment-reminder" name="reminder" disabled={busy}
                                    defaultValue={appointment ? appointment.reminderMinutes ?? appointment.calendarReminders ?? '' : 'standard'}>
                                <option value="">Sin recordatorio</option>
                                <option value="15">15 minutos antes</option>
                                <option value="60">1 hora antes</option>
                                <option value="1440">24 horas antes</option>
                                <option value="standard">Estándar (7 días y 1 día antes a las 11:00)</option>
                            </select>
                            <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                        </span>
                    </label>
                    <AppointmentStudyPicker studyIds={appointment?.studyIds} disabled={busy}/>
                    {!isLocalDemo.value && (
                        <p className="appointment-note">
                            {driveAuth.hasCalendarAccess()
                                ? 'Se sincroniza automáticamente con tu calendario «Turnos» en Google Calendar.'
                                : 'Para sincronizar con tu calendario «Turnos» en Google Calendar, salí y volvé a conectar tu cuenta autorizando Calendario.'}
                        </p>
                    )}
                </>
            )}

            {message && (
                <p className="form-message" role="status">
                    {message}
                </p>
            )}
            {error && (
                <p className="form-error" role="alert">
                    {error}
                </p>
            )}
            {!navigator.locks && navigator.onLine && (
                <p className="hint">
                    Este navegador no expone Web Locks, necesario para sincronizar cambios entre pestañas.
                </p>
            )}
            {navigator.serviceWorker && !navigator.onLine && (
                <p className="hint">Guardado sin conexión: se sincronizará al recuperar la red.</p>
            )}

            <div className="dialog-actions">
                {appointment && !consultation && (
                    <button
                        className="button danger"
                        type="button"
                        onClick={onRequestDelete}
                        disabled={busy || Boolean(message)}
                    >
                        Borrar turno
                    </button>
                )}
                <button className="button secondary" type="button" onClick={onClose} disabled={busy}>
                    {message ? 'Cerrar' : 'Cancelar'}
                </button>
                <button
                    className="button primary"
                    type="submit"
                    disabled={busy || Boolean(message) || (!driveAuth.configured && !isLocalDemo.value)}
                >
                    {busy ? 'Guardando…' : saveLabel}
                </button>
            </div>
        </form>
    );
}

export function AppointmentDialog() {
    const editor = appointmentEditor.value;
    const appointment = editor?.appointment ?? null;
    const open = editor !== null;
    const consultation = editor?.mode === 'consultation';
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [confirmingDelete, setConfirmingDelete] = useState(false);

    useFocusTrap(dialogRef, open);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!open) {
            if (dialog?.open) dialog.close();
            setConfirmingDelete(false);
            return;
        }
        if (dialog && !dialog.open) dialog.showModal();
        setMessage('');
        setError(null);
        setBusy(false);
    }, [editor]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        dialog.addEventListener('close', closeAppointmentEditor);
        return () => dialog.removeEventListener('close', closeAppointmentEditor);
    }, []);

    const close = () => {
        if (dialogRef.current?.open) dialogRef.current.close();
        closeAppointmentEditor();
    };

    const submit = async (event: Event, newAttachments: AppointmentAttachmentInput[], schedules: AttachmentSchedules) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        if (busy || message) return;
        const data = new FormData(form);
        const reminder = data.get('reminder');
        const reminderMinutes = Number(reminder);
        const draft: AppointmentDraft = {
            id: appointment?.id,
            revision: appointment?.revision,
            date: String(data.get('date') ?? appointment?.date ?? ''),
            time: String(data.get('time') ?? appointment?.time ?? ''),
            timeZone: appointment?.timeZone ?? preferences.peek().timeZone,
            professional: String(data.get('professional') ?? appointment?.professional ?? '').trim(),
            specialty: String(data.get('specialty') ?? appointment?.specialty ?? ''),
            location: String(data.get('location') ?? appointment?.location ?? '').trim() || undefined,
            reason: String(data.get('reason') ?? appointment?.reason ?? '').trim() || undefined,
            newAttachments: newAttachments.map(item => renameAttachment(item, data.get(`attachment-name-${item.id}`))),
            removeAttachmentIds: data.getAll('removeAttachmentId').map(String),
            notes: String(data.get('notes') ?? appointment?.notes ?? ''),
            status: (data.get('status') as Appointment['status']) ?? 'scheduled',
            cost: data.has('cost') ? parseCost(data.get('cost')) : appointment?.cost ?? null,
            reimbursementStatus: data.has('reimbursementStatus')
                ? cleanReimbursementStatus(data.get('reimbursementStatus'))
                : appointment?.reimbursementStatus,
            reimbursedAmount: data.has('reimbursementStatus')
                ? (cleanReimbursementStatus(data.get('reimbursementStatus')) === 'paid'
                    ? (parseCost(data.get('reimbursedAmount')) ?? undefined)
                    : undefined)
                : appointment?.reimbursedAmount,
            reminderMinutes: reminder === null ? appointment?.reminderMinutes :
                reminderMinutes === 15 || reminderMinutes === 60 || reminderMinutes === 1440 ? reminderMinutes : null,
            calendarReminders: reminder === null ? appointment?.calendarReminders :
                reminder === 'standard' ? 'standard' : null,
            coverage: ((data.get('coverage') ?? appointment?.coverage) as Appointment['coverage'] | '') || null,
            studyIds: consultation ? appointment?.studyIds : data.getAll('studyId').map(String),
        };
        setBusy(true);
        setMessage('');
        setError(null);
        try {
            const booking = editor?.mode === 'appointment' ? editor.bookingReminder : undefined;
            const completion = booking ? {...booking, completed: true, changeId: crypto.randomUUID()} : undefined;
            const attachmentReminders: ReminderDraft[] = [];
            if (appointment && consultation) {
                for (const item of draft.newAttachments ?? []) {
                    const schedule = schedules[item.id];
                    if (!schedule) continue;
                    attachmentReminders.push({
                        ...schedule,
                        source: {kind: item.category, appointmentId: appointment.id, attachmentId: item.id},
                        title: item.file.name,
                        professional: draft.professional,
                        specialty: draft.specialty ?? '',
                        completed: false,
                        changeId: crypto.randomUUID(),
                    });
                }
            }
            const result = await saveAppointment(draft, appointment, completion, attachmentReminders);
            if (!form.isConnected) return;
            if (result.error) {
                setError(result.error);
                return;
            }
            if (result.appointment && booking && completion) {
                try {
                    await saveReminder(completion, booking);
                } catch {
                    if (form.isConnected) setMessage('El turno se guardó. Revisá el pendiente para marcarlo como hecho.');
                    return;
                }
                if (!form.isConnected) return;
            }
            if (result.message) {
                setMessage(result.message);
                return;
            }
            close();
        } catch (cause) {
            if (form.isConnected) setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            if (form.isConnected) setBusy(false);
        }
    };

    const remove = () => {
        const form = dialogRef.current?.querySelector('form');
        if (!appointment || !form) return;
        setConfirmingDelete(true);
    };

    const executeRemove = async () => {
        const form = dialogRef.current?.querySelector('form');
        if (!appointment || !form) {
            setConfirmingDelete(false);
            return;
        }
        setBusy(true);
        setMessage('');
        setError(null);
        try {
            const result = await deleteAppointment(appointment);
            if (!form.isConnected) return;
            if (result.error) {
                setError(result.error);
                return;
            }
            if (result.message) {
                setMessage(result.message);
                return;
            }
            close();
        } catch (cause) {
            if (form.isConnected) setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            if (form.isConnected) {
                setBusy(false);
                setConfirmingDelete(false);
            }
        }
    };

    return (
        <>
            <dialog
                ref={dialogRef}
                id="appointment-dialog"
                className="dialog appointment-dialog"
                aria-labelledby="appointment-dialog-title"
                onCancel={(event) => {
                    if (busy) event.preventDefault();
                }}
            >
                {editor && (
                    <AppointmentForm
                        key={`${editor.mode}:${appointment?.id ?? 'new'}`}
                        editor={editor}
                        busy={busy}
                        message={message}
                        error={error}
                        onSubmit={submit}
                        onClose={close}
                        onRequestDelete={remove}
                    />
                )}
            </dialog>
            <ConfirmActionDialog
                open={confirmingDelete}
                title="Eliminar turno"
                message={appointment ? `¿Borrar el turno de ${appointment.professional || 'este profesional'}?` : ''}
                confirmLabel="Eliminar turno"
                busy={busy}
                onConfirm={executeRemove}
                onCancel={() => setConfirmingDelete(false)}
            />
        </>
    );
}
