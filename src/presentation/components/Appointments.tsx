import {useEffect, useState} from 'preact/hooks';
import {APPOINTMENT_ATTACHMENT_CATEGORIES, appointmentAttachments, appointmentStatus} from '@domain/appointments';
import {annualExpenses, reimbursementLabels} from '@domain/health-tracking';
import {pendingMedicalOrders} from '@domain/medical-orders';
import {formatStudyDate} from '@domain/library';
import {normalize} from '@domain/utils';
import type {Appointment} from '@domain/models';
import {setEditingAppointment, setEditingConsultation, visibleAppointments, visibleStudies} from '../state/store';
import {preferences} from '../state/preferencesStore';
import {deleteAppointment as removeAppointment} from '../utils/appointmentEditor';
import {PrepareAppointment} from './AppointmentStudies';
import {
    AppointmentDetailDialog,
    appointmentCoverageLabels,
    appointmentStatusLabels,
    type OrderResultRequest,
} from './AppointmentDetailDialog';
import {ConfirmActionDialog} from './ConfirmActionDialog';
import {MedicalEvents} from './MedicalEvents';

interface AppointmentsProps {
    onLoadOrderResult?: (order: OrderResultRequest) => void;
}

export function Appointments({onLoadOrderResult}: AppointmentsProps = {}) {
    const {consultationMode} = preferences.value;
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [query, setQuery] = useState('');
    const [pendingDelete, setPendingDelete] = useState<Appointment | null>(null);
    const [hoveredNotes, setHoveredNotes] = useState<string | null>(null);
    const [pinnedNotes, setPinnedNotes] = useState<string | null>(null);
    const [detail, setDetail] = useState<string | null>(null);
    const [expenseYear, setExpenseYear] = useState(() => String(new Date().getFullYear()));
    const selectedAppointment = detail && visibleAppointments.value.find(item => item.id === detail);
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

    const now = new Date();
    const normalizedQuery = normalize(query);
    const matching = [...visibleAppointments.value]
        .filter(appointment => {
            if (!normalizedQuery) return true;
            const files = appointmentAttachments(appointment);
            return [appointment.date, appointment.time, appointment.professional, appointment.specialty,
                appointment.location, ...(consultationMode ? [] : [appointment.reason, appointment.notes]),
                ...files.flatMap(item => [item.name, APPOINTMENT_ATTACHMENT_CATEGORIES[item.category]]),
                appointment.status === 'completed' ? 'consulta' : 'turno'].some(
                value => normalize(value ?? '').includes(normalizedQuery)
            );
        });

    const activeAppointments = matching
        .filter(item => {
            const st = appointmentStatus(item, now);
            return st === 'upcoming' || st === 'overdue';
        })
        .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));

    const historyAppointments = matching
        .filter(item => {
            const st = appointmentStatus(item, now);
            return st !== 'upcoming' && st !== 'overdue';
        })
        .sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`));

    const pendingOrders = pendingMedicalOrders(visibleAppointments.value, visibleStudies.value, now)
        .filter(order => {
            if (!normalizedQuery) return true;
            return [
                order.attachment.name,
                order.appointment.professional,
                order.appointment.specialty,
                order.appointment.date,
            ].some(val => normalize(val ?? '').includes(normalizedQuery));
        });

    const expenseYears = [...new Set(
        visibleAppointments.value
            .filter(item => item.status === 'completed' && ((item.cost ?? 0) > 0 || item.reimbursementStatus))
            .map(item => item.date.slice(0, 4))
            .filter(year => /^\d{4}$/.test(year)),
    )].sort().reverse();
    const activeExpenseYear = expenseYears.includes(expenseYear) ? expenseYear : (expenseYears[0] ?? expenseYear);
    const expenses = !consultationMode && expenseYears.length > 0
        ? annualExpenses(visibleAppointments.value, activeExpenseYear)
        : null;

    function renderAppointmentCard(item: Appointment) {
        const status = appointmentStatus(item, now);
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
        const hasNotes = !consultationMode && Boolean(item.notes?.trim());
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
                        <h4>
                            <button
                                id={`appointment-detail-trigger-${item.id}`}
                                className="appointment-card-detail"
                                type="button"
                                aria-label={item.professional ? `Ver turno de ${item.professional}` : 'Ver turno'}
                                aria-haspopup="dialog"
                                onClick={() => {
                                    setMessage('');
                                    setHoveredNotes(null);
                                    setPinnedNotes(null);
                                    setDetail(item.id);
                                }}
                            >
                                {professional}
                                <svg className="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg>
                            </button>
                        </h4>
                        <span className="status-pill" data-tone={tone}>
                            {appointmentStatusLabels[status]}
                        </span>
                    </div>
                    <p className="appointment-card-meta">
                        <span>{item.time}</span>
                        {item.specialty && <span className="event-specialty">{item.specialty}</span>}
                    </p>
                    {item.location && <p className="appointment-location">{item.location}</p>}
                    {!consultationMode && item.reason && <p className="appointment-notes">Motivo: {item.reason}</p>}
                    {((!consultationMode && (item.cost !== null || item.reimbursementStatus)) || item.coverage) && (
                        <div className="appointment-tags">
                            {!consultationMode && item.cost !== null && (
                                <span className="tag">
                                    Importe: ${item.cost.toLocaleString('es-AR', {maximumFractionDigits: 2})}
                                </span>
                            )}
                            {item.coverage && (
                                <span className="tag">
                                    Cobertura: {appointmentCoverageLabels[item.coverage]}
                                </span>
                            )}
                            {!consultationMode && item.reimbursementStatus && (
                                <span className="tag">
                                    Reintegro: {reimbursementLabels[item.reimbursementStatus]}
                                    {item.reimbursementStatus === 'paid' && item.reimbursedAmount !== undefined
                                        ? ` ($${item.reimbursedAmount.toLocaleString('es-AR', {maximumFractionDigits: 2})})`
                                        : ''}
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
                    {status === 'overdue' && !item.syncStatus && (
                        <button type="button" className="button secondary button-sm appointment-register-btn"
                                onClick={() => setEditingConsultation(item)}>
                            Registrar consulta
                        </button>
                    )}
                    <PrepareAppointment appointment={item} studyIds={item.studyIds}/>
                </div>
                {hasNotes && (
                    <section id={notesId} className="appointment-notes-preview" hidden={!showNotes}
                             aria-label="Notas de la consulta" tabIndex={0}>{item.notes}</section>
                )}
            </li>
        );
    }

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

            {expenses && (
                <section className="annual-expenses" aria-labelledby="annual-expenses-title">
                    <div className="annual-expenses-head">
                        <h3 id="annual-expenses-title">Resumen anual de gastos médicos</h3>
                        {expenseYears.length > 1 && (
                            <label className="annual-expenses-year">
                                <span className="sr-only">Año de gastos médicos</span>
                                <span className="select-control">
                                    <select value={activeExpenseYear}
                                            onChange={event => setExpenseYear(event.currentTarget.value)}>
                                        {expenseYears.map(year => <option key={year} value={year}>{year}</option>)}
                                    </select>
                                    <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                                </span>
                            </label>
                        )}
                    </div>
                    <dl className="annual-expenses-grid">
                        <div>
                            <dt>Gastado ({activeExpenseYear})</dt>
                            <dd>${expenses.spent.toLocaleString('es-AR', {maximumFractionDigits: 2})}</dd>
                        </div>
                        <div>
                            <dt>Reintegrado</dt>
                            <dd>${expenses.reimbursed.toLocaleString('es-AR', {maximumFractionDigits: 2})}</dd>
                        </div>
                        <div>
                            <dt>Neto</dt>
                            <dd>${expenses.net.toLocaleString('es-AR', {maximumFractionDigits: 2})}</dd>
                        </div>
                    </dl>
                </section>
            )}

            {pendingOrders.length > 0 && (
                <section className="pending-orders" aria-labelledby="pending-orders-title">
                    <div className="appointments-group-head">
                        <h3 id="pending-orders-title">Órdenes de estudio pendientes</h3>
                        <span className="count-badge">{pendingOrders.length}</span>
                    </div>
                    <ul className="pending-orders-list">
                        {pendingOrders.map(order => {
                            const tone = order.urgency === '60-days'
                                ? 'danger'
                                : order.urgency === '30-days'
                                    ? 'warning'
                                    : 'primary';
                            const urgencyLabel = order.urgency === '60-days'
                                ? `60 días o más (${order.ageDays} d)`
                                : order.urgency === '30-days'
                                    ? `30 a 59 días (${order.ageDays} d)`
                                    : `Pendiente · ${order.ageDays} ${order.ageDays === 1 ? 'día' : 'días'}`;
                            return (
                                <li key={`${order.appointment.id}-${order.attachment.id}`} className="pending-order-item">
                                    <div className="pending-order-body">
                                        <strong>{order.attachment.name}</strong>
                                        <p className="pending-order-meta">
                                            {order.appointment.professional || 'Consulta médica'}
                                            {' · '}
                                            <time dateTime={order.appointment.date}>
                                                {formatStudyDate(order.appointment.date)}
                                            </time>
                                        </p>
                                    </div>
                                    <div className="pending-order-actions">
                                        <span className="status-pill" data-tone={tone}>{urgencyLabel}</span>
                                        {onLoadOrderResult && !order.appointment.syncStatus && (
                                            <button
                                                type="button"
                                                className="button secondary button-sm"
                                                aria-label={`Cargar resultado de ${order.attachment.name}`}
                                                onClick={() => onLoadOrderResult({
                                                    sourceAppointmentId: order.appointment.id,
                                                    sourceOrderId: order.attachment.id,
                                                    doctor: order.appointment.professional,
                                                    specialty: order.appointment.specialty,
                                                    orderName: order.attachment.name,
                                                })}
                                            >
                                                Cargar resultado
                                            </button>
                                        )}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            )}

            {matching.length ? (
                <div id="appointments-list" className="appointments-groups">
                    {activeAppointments.length > 0 && (
                        <section className="appointments-group" aria-labelledby="appointments-active-title">
                            <div className="appointments-group-head">
                                <h3 id="appointments-active-title">Próximos y pendientes de cierre</h3>
                                <span className="count-badge">{activeAppointments.length}</span>
                            </div>
                            <ul className="appointment-list">
                                {activeAppointments.map(renderAppointmentCard)}
                            </ul>
                        </section>
                    )}
                    {historyAppointments.length > 0 && (
                        <section className="appointments-group" aria-labelledby="appointments-history-title">
                            <div className="appointments-group-head">
                                <h3 id="appointments-history-title">Historial de consultas y turnos</h3>
                                <span className="count-badge">{historyAppointments.length}</span>
                            </div>
                            <ul className="appointment-list">
                                {historyAppointments.map(renderAppointmentCard)}
                            </ul>
                        </section>
                    )}
                </div>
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
                <AppointmentDetailDialog
                    appointment={selectedAppointment}
                    returnFocusId={`appointment-detail-trigger-${detail}`}
                    message={message}
                    onClose={() => setDetail(null)}
                    onDelete={remove}
                    onLoadOrderResult={onLoadOrderResult}
                />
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
