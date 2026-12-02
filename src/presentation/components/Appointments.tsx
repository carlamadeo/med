import {useEffect, useState} from 'preact/hooks';
import {APPOINTMENT_ATTACHMENT_CATEGORIES, appointmentAttachments, appointmentStatus} from '@domain/appointments';
import {normalize} from '@domain/utils';
import type {Appointment} from '@domain/models';
import {setEditingAppointment, visibleAppointments} from '../state/store';
import {deleteAppointment as removeAppointment} from '../utils/appointmentEditor';
import {PrepareAppointment} from './AppointmentStudies';
import {AppointmentDetailDialog, appointmentCoverageLabels, appointmentStatusLabels} from './AppointmentDetailDialog';
import {ConfirmActionDialog} from './ConfirmActionDialog';
import {MedicalEvents} from './MedicalEvents';

export function Appointments() {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [query, setQuery] = useState('');
    const [pendingDelete, setPendingDelete] = useState<Appointment | null>(null);
    const [hoveredNotes, setHoveredNotes] = useState<string | null>(null);
    const [pinnedNotes, setPinnedNotes] = useState<string | null>(null);
    const [detail, setDetail] = useState<{id: string; trigger: HTMLButtonElement} | null>(null);
    const selectedAppointment = detail && visibleAppointments.value.find(item => item.id === detail.id);
    useEffect(() => {
        if (detail && !selectedAppointment) setDetail(null);
    }, [detail, selectedAppointment]);

    function remove(appointment: Appointment) {
        setPendingDelete(appointment);
    }

    async function executeRemove(appointment: Appointment) {
        setBusy(true);
        setMessage('');
        try {
            const result = await removeAppointment(appointment);
            if (result.error) {
                setMessage(result.error);
                return;
            }
            setDetail(null);
            if (result.message) {
                setMessage(result.message);
                return;
            }
            setMessage('Turno eliminado.');
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'No se pudo eliminar el turno.');
        } finally {
            setBusy(false);
            setPendingDelete(null);
        }
    }

    const normalizedQuery = normalize(query);
    const visible = [...visibleAppointments.value]
        .filter(appointment => {
            if (!normalizedQuery) return true;
            const files = appointmentAttachments(appointment);
            return [appointment.date, appointment.time, appointment.professional, appointment.specialty,
                appointment.location, appointment.reason, appointment.notes,
                ...files.flatMap(item => [item.name, APPOINTMENT_ATTACHMENT_CATEGORIES[item.category]]),
                appointment.status === 'completed' ? 'consulta' : 'turno'].some(
                value => normalize(value ?? '').includes(normalizedQuery)
            );
        })
        .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));

    return (
        <section className="appointments" aria-labelledby="appointments-title">
            <div className="appointments-head">
                <div>
                    <p className="eyebrow">Seguimiento</p>
                    <h2 id="appointments-title">Turnos, consultas y recetas</h2>
                    <p className="appointments-desc">
                        Agendá un turno y, después de la consulta, guardá notas, recetas y órdenes de estudio.
                    </p>
                </div>
                <div className="appointments-head-actions">
                    <span className="count-badge">{visibleAppointments.value.length}</span>
                    <button className="button primary" type="button" onClick={() => setEditingAppointment(null)}>
                        <svg className="icon" aria-hidden="true">
                            <use href="#i-plus"/>
                        </svg>
                        Nuevo turno
                    </button>
                </div>
            </div>

            <div className="appointments-toolbar">
                <label className="appointments-search">
                    <svg className="icon" aria-hidden="true">
                        <use href="#i-search"/>
                    </svg>
                    <span className="sr-only">Buscar turnos, consultas y recetas</span>
                    <input
                        id="appointment-search"
                        type="search"
                        placeholder="Buscar turnos o consultas…"
                        value={query}
                        onInput={event => setQuery((event.target as HTMLInputElement).value)}
                    />
                </label>
            </div>

            {message && !selectedAppointment && (
                <p className="appointment-message" role="status">
                    {message}
                </p>
            )}

            {visible.length ? (
                <ul id="appointments-list" className="appointment-list">
                    {visible.map(item => {
                        const status = appointmentStatus(item, new Date());
                        const tone =
                            status === 'upcoming'
                                ? 'primary'
                                : status === 'overdue'
                                    ? 'warning'
                                    : status === 'completed'
                                        ? 'success'
                                        : 'neutral';
                        const [year, month, day] = item.date.split('-').map(Number);
                        const monthLabel =
                            year && month
                                ? new Intl.DateTimeFormat('es-AR', {month: 'short'})
                                    .format(new Date(year, month - 1, 1))
                                    .replace('.', '')
                                : '';
                        const syncLabel =
                            item.syncStatus === 'conflict'
                                ? 'Requiere revisión'
                                : item.syncStatus === 'pending'
                                    ? 'Pendiente de sincronización'
                                    : item.syncStatus === 'failed'
                                        ? 'No se puede sincronizar'
                                        : '';
                        const professional = item.professional || 'Turno médico';
                        const hasNotes = Boolean(item.notes?.trim());
                        const showNotes = hasNotes && (pinnedNotes ?? hoveredNotes) === item.id;
                        const notesId = `appointment-notes-${item.id}`;
                        return (
                            <li key={item.id} className="appointment-card"
                                onPointerEnter={event => {
                                    if (event.pointerType === 'mouse' && matchMedia('(hover: hover)').matches) {
                                        setHoveredNotes(hasNotes ? item.id : null);
                                    }
                                }}
                                onPointerLeave={() => setHoveredNotes(previous => previous === item.id ? null : previous)}
                                onKeyDown={event => {
                                    if (event.key !== 'Escape' || !showNotes) return;
                                    setHoveredNotes(null);
                                    setPinnedNotes(null);
                                    event.currentTarget.querySelector<HTMLButtonElement>('.appointment-notes-toggle')?.focus();
                                }}>
                                <div className="appointment-date" aria-label={`${day ?? ''} de ${monthLabel}`}>
                                    <span>{monthLabel || '—'}</span>
                                    <strong>{day ?? '—'}</strong>
                                </div>
                                <div className="appointment-card-body">
                                    <div className="appointment-card-top">
                                        <h3>
                                            <button
                                                className="appointment-card-detail"
                                                type="button"
                                                aria-label={item.professional ? `Ver turno de ${item.professional}` : 'Ver turno'}
                                                aria-haspopup="dialog"
                                                onClick={event => {
                                                    setMessage('');
                                                    setHoveredNotes(null);
                                                    setPinnedNotes(null);
                                                    setDetail({id: item.id, trigger: event.currentTarget});
                                                }}
                                            >
                                                {professional}
                                                <svg className="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg>
                                            </button>
                                        </h3>
                                        <span className="status-pill" data-tone={tone}>
                      {appointmentStatusLabels[status]}
                    </span>
                                    </div>
                                    <p className="appointment-card-meta">
                                        <span>{item.time}</span>
                                        {item.specialty && <span className="event-specialty">{item.specialty}</span>}
                                    </p>
                                    {item.location && <p className="appointment-location">{item.location}</p>}
                                    {item.reason && <p className="appointment-notes">Motivo: {item.reason}</p>}
                                    {(item.cost !== null || item.coverage) && (
                                        <div className="appointment-tags">
                                            {item.cost !== null && (
                                                <span className="tag">
                          Importe: ${item.cost.toLocaleString('es-AR', {maximumFractionDigits: 2})}
                        </span>
                                            )}
                                            {item.coverage && (
                                                <span className="tag">
                          Cobertura: {appointmentCoverageLabels[item.coverage]}
                        </span>
                                            )}
                                        </div>
                                    )}
                                    {syncLabel && (
                                        <span
                                            className="status-pill"
                                            data-tone={item.syncStatus === 'conflict' ? 'danger' : 'warning'}
                                        >
                      {syncLabel}
                    </span>
                                    )}
                                </div>
                                <div className="appointment-actions">
                                    {hasNotes && (
                                        <button type="button" className="button ghost button-sm appointment-notes-toggle"
                                                aria-controls={notesId} aria-expanded={showNotes}
                                                onClick={() => {
                                                    setPinnedNotes(pinnedNotes === item.id ? null : item.id);
                                                    setHoveredNotes(null);
                                                }}>
                                            {pinnedNotes === item.id ? 'Ocultar notas' : 'Ver notas'}
                                        </button>
                                    )}
                                    <PrepareAppointment studyIds={item.studyIds}/>
                                </div>
                                {hasNotes && (
                                    <section id={notesId} className="appointment-notes-preview" hidden={!showNotes}
                                             aria-label="Notas de la consulta" tabIndex={0}>{item.notes}</section>
                                )}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="appointment-empty">
          <span className="appointment-empty-icon">
            <svg className="icon" aria-hidden="true">
              <use href="#i-calendar"/>
            </svg>
          </span>
                    <p>
                        {normalizedQuery
                            ? 'No hay turnos que coincidan con la búsqueda.'
                            : 'Todavía no hay turnos guardados.'}
                    </p>
                    {normalizedQuery ? (
                        <button className="button secondary" type="button" onClick={() => setQuery('')}>
                            Limpiar búsqueda
                        </button>
                    ) : (
                        <button
                            className="button secondary"
                            type="button"
                            onClick={() => setEditingAppointment(null)}
                        >
                            Agendar primer turno
                        </button>
                    )}
                </div>
            )}

            <MedicalEvents query={normalizedQuery}/>

            {detail && selectedAppointment && (
                <AppointmentDetailDialog appointment={selectedAppointment} returnFocus={detail.trigger}
                                         message={message} onClose={() => setDetail(null)} onDelete={remove}/>
            )}

            <ConfirmActionDialog
                open={Boolean(pendingDelete)}
                title="Eliminar turno"
                message={
                    pendingDelete
                        ? `¿Eliminar el turno del ${pendingDelete.date} a las ${pendingDelete.time}?`
                        : ''
                }
                confirmLabel="Eliminar turno"
                busy={busy}
                onConfirm={() => {
                    if (pendingDelete) void executeRemove(pendingDelete);
                }}
                onCancel={() => setPendingDelete(null)}
            />
        </section>
    );
}
