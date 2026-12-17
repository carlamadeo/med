import { useEffect, useRef, useState } from 'preact/hooks';
import {
  APPOINTMENT_ATTACHMENT_CATEGORIES,
  appointmentAttachments,
  appointmentStatus,
} from '@domain/appointments';
import { annualExpenses, reimbursementLabels } from '@domain/health-tracking';
import { pendingMedicalOrders } from '@domain/medical-orders';
import { formatStudyDate } from '@domain/library';
import { matchesWordPrefix, normalize } from '@domain/utils';
import type { Appointment } from '@domain/models';
import {
  appointmentEditor,
  directoryFailures,
  pendingAppointmentDetailId,
  pendingAppointmentsQuery,
  setEditingAppointment,
  setEditingConsultation,
  showStudyInLibrary,
  visibleAppointments,
  visibleStudies,
} from '../state/store';
import { preferences } from '../state/preferencesStore';
import { deleteAppointment as removeAppointment } from '../utils/appointmentEditor';
import { PrepareAppointment } from './AppointmentStudies';
import {
  AppointmentDetailDialog,
  appointmentCoverageLabels,
  appointmentStatusLabels,
  type OrderResultRequest,
} from './AppointmentDetailDialog';
import { ConfirmActionDialog } from './ConfirmActionDialog';
import { MedicalEvents } from './MedicalEvents';
import { DirectoryRecovery } from './DirectoryRecovery';
import { Reminders } from './Reminders';
import {
  rememberAppointmentTab,
  restoredAppointmentTab,
  takeAppointmentTab,
  type AppointmentTab,
} from './appointmentViewState';
import { AppointmentCalendar } from './AppointmentCalendar';
import '../styles/appointments-view.css';
import { AppointmentAttachmentReminder } from './AttachmentReminder';

function AppointmentLinkedStudies({ ids }: { ids: readonly string[] }) {
  return (
    <div className="appointment-linked-studies">
      {ids.map(id => {
        const study = visibleStudies.value.find(record => record.id === id);
        return study ? (
          <button
            type="button"
            key={id}
            className="button ghost button-sm appointment-linked-study"
            onClick={() => showStudyInLibrary(study)}
          >
            <span className="appointment-linked-study-label">
              <svg className="icon" aria-hidden="true">
                <use href="#i-file" />
              </svg>
              <span>Ver estudio · {study.title}</span>
            </span>
            <svg className="icon appointment-linked-study-chevron" aria-hidden="true">
              <use href="#i-chevron-right" />
            </svg>
          </button>
        ) : (
          <span key={id} className="appointment-linked-study-missing">
            Estudio no disponible
          </span>
        );
      })}
    </div>
  );
}

interface AppointmentsProps {
  onLoadOrderResult?: (order: OrderResultRequest) => void;
  onRetryDirectories: () => Promise<void>;
}

export function Appointments({ onLoadOrderResult, onRetryDirectories }: AppointmentsProps) {
  const { consultationMode } = preferences.value;
  const [tab, setTab] = useState<AppointmentTab>(restoredAppointmentTab);
  useEffect(() => {
    rememberAppointmentTab(tab);
  }, [tab]);
  const selectTab = (next: AppointmentTab) => {
    setTab(next);
    rememberAppointmentTab(next);
  };
  useEffect(() => {
    const handleTab = () => {
      const next = takeAppointmentTab();
      if (next) selectTab(next);
    };
    window.addEventListener('mis-estudios-appointment-tab', handleTab);
    return () => window.removeEventListener('mis-estudios-appointment-tab', handleTab);
  }, []);
  const [layout, setLayout] = useState<'list' | 'calendar'>('list');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Appointment | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [expandedStudies, setExpandedStudies] = useState<Set<string>>(() => new Set());
  const registeringId = useRef<string | null>(null);
  const [expenseYear, setExpenseYear] = useState(() => String(new Date().getFullYear()));
  const selectedAppointment = detail && visibleAppointments.value.find(item => item.id === detail);
  const editor = appointmentEditor.value;
  useEffect(() => {
    if (editor || !registeringId.current) return;
    const updated = visibleAppointments.value.find(item => item.id === registeringId.current);
    if (updated?.status !== 'completed') registeringId.current = null;
  }, [editor]);

  useEffect(() => {
    const id = registeringId.current ?? detail;
    const updated = id ? visibleAppointments.value.find(item => item.id === id) : undefined;
    if (!updated || updated.status !== 'completed' || tab !== 'upcoming') return;
    selectTab('history');
    setLayout('list');
  }, [visibleAppointments.value, detail, tab]);

  useEffect(() => {
    const id = registeringId.current;
    if (!id || editor || tab !== 'history' || layout !== 'list') return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(`appointment-detail-trigger-${id}`)?.focus();
      registeringId.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, tab, layout]);

  const pendingDetailId = pendingAppointmentDetailId.value;
  const pendingQuery = pendingAppointmentsQuery.value;
  useEffect(() => {
    if (pendingDetailId) {
      setDetail(pendingDetailId);
      pendingAppointmentDetailId.value = null;
    }
    if (pendingQuery !== null) {
      setQuery(pendingQuery);
      selectTab('upcoming');
      pendingAppointmentsQuery.value = null;
    }
  }, [pendingDetailId, pendingQuery]);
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
  const matching = [...visibleAppointments.value].filter(appointment => {
    if (!normalizedQuery) return true;
    const files = appointmentAttachments(appointment);
    return [
      appointment.date,
      appointment.time,
      appointment.professional,
      appointment.specialty,
      appointment.location,
      ...(consultationMode ? [] : [appointment.reason, appointment.notes]),
      ...files.flatMap(item => [item.name, APPOINTMENT_ATTACHMENT_CATEGORIES[item.category]]),
      appointment.status === 'completed' ? 'consulta' : 'turno',
    ].some(value => matchesWordPrefix(normalize(value ?? ''), normalizedQuery));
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

  const pendingOrders = pendingMedicalOrders(
    visibleAppointments.value,
    visibleStudies.value,
    now
  ).filter(order => {
    if (!normalizedQuery) return true;
    return [
      order.attachment.name,
      order.appointment.professional,
      order.appointment.specialty,
      order.appointment.date,
    ].some(val => matchesWordPrefix(normalize(val ?? ''), normalizedQuery));
  });

  const expenseYears = [
    ...new Set(
      visibleAppointments.value
        .filter(
          item => item.status === 'completed' && ((item.cost ?? 0) > 0 || item.reimbursementStatus)
        )
        .map(item => item.date.slice(0, 4))
        .filter(year => /^\d{4}$/.test(year))
    ),
  ]
    .sort()
    .reverse();
  const activeExpenseYear = expenseYears.includes(expenseYear)
    ? expenseYear
    : (expenseYears[0] ?? expenseYear);
  const expenses =
    !consultationMode && expenseYears.length > 0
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
        ? new Intl.DateTimeFormat('es-AR', { month: 'short' })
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
    return (
      <li key={item.id} className="appointment-card">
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
                  setDetail(item.id);
                }}
              >
                {professional}
                <svg className="icon" aria-hidden="true">
                  <use href="#i-chevron-right" />
                </svg>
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
          {!consultationMode && item.reason && (
            <p className="appointment-notes">Motivo: {item.reason}</p>
          )}
          {((!consultationMode && (item.cost !== null || item.reimbursementStatus)) ||
            item.coverage) && (
            <div className="appointment-tags">
              {!consultationMode && item.cost !== null && (
                <span className="tag">
                  Importe: ${item.cost.toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                </span>
              )}
              {item.coverage && (
                <span className="tag">Cobertura: {appointmentCoverageLabels[item.coverage]}</span>
              )}
              {!consultationMode && item.reimbursementStatus && (
                <span className="tag">
                  Reintegro: {reimbursementLabels[item.reimbursementStatus]}
                  {item.reimbursementStatus === 'paid' && item.reimbursedAmount !== undefined
                    ? ` ($${item.reimbursedAmount.toLocaleString('es-AR', { maximumFractionDigits: 2 })})`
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
          {status === 'overdue' && !item.syncStatus && (
            <button
              type="button"
              className="button secondary button-sm appointment-register-btn"
              onClick={() => {
                registeringId.current = item.id;
                setEditingConsultation(item);
              }}
            >
              Registrar consulta
            </button>
          )}
          {status === 'completed' && !item.syncStatus && (
            <button
              type="button"
              className="button ghost button-sm"
              onClick={() => setEditingConsultation(item)}
            >
              Editar consulta
            </button>
          )}
          {Boolean(item.studyIds?.length) && (
            <button
              type="button"
              className="button ghost button-sm appointment-studies-trigger"
              aria-expanded={expandedStudies.has(item.id)}
              onClick={() =>
                setExpandedStudies(previous => {
                  const next = new Set(previous);
                  if (next.has(item.id)) next.delete(item.id);
                  else next.add(item.id);
                  return next;
                })
              }
            >
              <svg className="icon" aria-hidden="true">
                <use href="#i-file" />
              </svg>
              Estudios vinculados ({item.studyIds?.length})
            </button>
          )}
          <PrepareAppointment appointment={item} studyIds={item.studyIds} />
        </div>
        {expandedStudies.has(item.id) && Boolean(item.studyIds?.length) && (
          <AppointmentLinkedStudies ids={item.studyIds ?? []} />
        )}
      </li>
    );
  }

  return (
    <section className="appointments" aria-labelledby="appointments-title">
      <div className="appointments-head">
        <div>
          <p className="eyebrow">Seguimiento</p>
          <div className="page-title-row">
            <h2 id="appointments-title" tabIndex={-1}>
              Turnos, consultas y recetas
            </h2>
            <span className="count-badge">{visibleAppointments.value.length}</span>
          </div>
          <p className="appointments-desc">
            Agendá un turno y, después de la consulta, guardá notas, recetas y órdenes de estudio.
          </p>
        </div>
        <div className="appointments-head-actions">
          <button
            className="button primary"
            type="button"
            onClick={() => setEditingAppointment(null)}
          >
            <svg className="icon" aria-hidden="true">
              <use href="#i-plus" />
            </svg>
            Nuevo turno
          </button>
        </div>
      </div>

      <div className="appointments-toolbar">
        <label className="appointments-search">
          <svg className="icon" aria-hidden="true">
            <use href="#i-search" />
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

      <div className="appointments-nav-bar">
        <nav className="appointment-tabs" aria-label="Turnos y consultas">
          {(
            [
              ['upcoming', 'Próximos'],
              ['history', 'Consultas anteriores'],
              ['orders', 'Órdenes y recetas'],
              ...(!consultationMode ? [['expenses', 'Gastos'] as const] : []),
            ] as const
          ).map(([key, label]) => (
            <button
              type="button"
              key={key}
              className="button secondary"
              aria-pressed={tab === key}
              onClick={() => selectTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        {(tab === 'upcoming' || tab === 'history') && (
          <div className="appointment-view-switch" aria-label="Vista de turnos">
            <button
              type="button"
              className="button secondary button-sm"
              aria-pressed={layout === 'list'}
              onClick={() => setLayout('list')}
            >
              Lista
            </button>
            <button
              type="button"
              className="button secondary button-sm"
              aria-pressed={layout === 'calendar'}
              onClick={() => setLayout('calendar')}
            >
              Calendario
            </button>
          </div>
        )}
      </div>
      {tab !== 'history' && (
        <Reminders onRetryDirectories={onRetryDirectories} compact={tab !== 'upcoming'} />
      )}

      {message && !selectedAppointment && (
        <p className="appointment-message" role="status">
          {message}
        </p>
      )}

      {tab === 'expenses' && expenses && (
        <section className="annual-expenses" aria-labelledby="annual-expenses-title">
          <div className="annual-expenses-head">
            <h3 id="annual-expenses-title">Resumen anual de gastos médicos</h3>
            {expenseYears.length > 1 && (
              <label className="annual-expenses-year">
                <span className="sr-only">Año de gastos médicos</span>
                <span className="select-control">
                  <select
                    value={activeExpenseYear}
                    onChange={event => setExpenseYear(event.currentTarget.value)}
                  >
                    {expenseYears.map(year => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                  <svg className="icon" aria-hidden="true">
                    <use href="#i-chevron-down" />
                  </svg>
                </span>
              </label>
            )}
          </div>
          <dl className="annual-expenses-grid">
            <div>
              <dt>Gastado ({activeExpenseYear})</dt>
              <dd>${expenses.spent.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</dd>
            </div>
            <div>
              <dt>Reintegrado</dt>
              <dd>${expenses.reimbursed.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</dd>
            </div>
            <div>
              <dt>Neto</dt>
              <dd>${expenses.net.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</dd>
            </div>
          </dl>
        </section>
      )}

      {tab === 'expenses' && !expenses && <p role="status">Todavía no hay gastos registrados.</p>}
      {tab === 'orders' && pendingOrders.length > 0 && (
        <section className="pending-orders" aria-labelledby="pending-orders-title">
          <div className="appointments-group-head">
            <h3 id="pending-orders-title">Órdenes de estudio pendientes</h3>
            <span className="count-badge">{pendingOrders.length}</span>
          </div>
          <ul className="pending-orders-list">
            {pendingOrders.map(order => {
              const tone =
                order.urgency === '60-days'
                  ? 'danger'
                  : order.urgency === '30-days'
                    ? 'warning'
                    : 'primary';
              const urgencyLabel =
                order.urgency === '60-days'
                  ? `60 días o más (${order.ageDays} d)`
                  : order.urgency === '30-days'
                    ? `30 a 59 días (${order.ageDays} d)`
                    : `Pendiente · ${order.ageDays} ${order.ageDays === 1 ? 'día' : 'días'}`;
              return (
                <li
                  key={`${order.appointment.id}-${order.attachment.id}`}
                  className="pending-order-item"
                >
                  <div className="pending-order-body">
                    <strong>{order.attachment.name}</strong>
                    <p className="pending-order-meta">
                      {order.appointment.professional || 'Profesional sin registrar'}
                      {order.appointment.specialty && ' · ' + order.appointment.specialty}
                      {' · Emisión: '}
                      <time dateTime={order.appointment.date}>
                        {formatStudyDate(order.appointment.date)}
                      </time>
                    </p>
                  </div>
                  <div className="pending-order-actions">
                    <span className="status-pill" data-tone={tone}>
                      {urgencyLabel}
                    </span>
                    {onLoadOrderResult && !order.appointment.syncStatus && (
                      <button
                        type="button"
                        className="button secondary button-sm"
                        aria-label={`Cargar resultado de ${order.attachment.name}`}
                        onClick={() =>
                          onLoadOrderResult({
                            sourceAppointmentId: order.appointment.id,
                            sourceOrderId: order.attachment.id,
                            doctor: order.appointment.professional,
                            specialty: order.appointment.specialty,
                            orderName: order.attachment.name,
                          })
                        }
                      >
                        Cargar resultado
                      </button>
                    )}
                    <AppointmentAttachmentReminder
                      appointment={order.appointment}
                      attachment={order.attachment}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <DirectoryRecovery
        resources={['appointments']}
        onRetry={onRetryDirectories}
        focusTargetId="appointments-title"
      />
      {(tab === 'upcoming' || tab === 'history') && layout === 'calendar' && (
        <AppointmentCalendar
          appointments={tab === 'upcoming' ? activeAppointments : historyAppointments}
          onOpen={item => {
            setMessage('');
            setDetail(item.id);
          }}
        />
      )}
      {(tab === 'upcoming' || tab === 'history') &&
      layout === 'list' &&
      (tab === 'upcoming' ? activeAppointments : historyAppointments).length ? (
        <div id="appointments-list" className="appointments-groups">
          {tab === 'upcoming' && activeAppointments.length > 0 && (
            <section className="appointments-group" aria-labelledby="appointments-active-title">
              <div className="appointments-group-head">
                <h3 id="appointments-active-title">Próximos turnos y consultas por registrar</h3>
                <span className="count-badge">{activeAppointments.length}</span>
              </div>
              <ul className="record-card-grid appointment-list">
                {activeAppointments.map(renderAppointmentCard)}
              </ul>
            </section>
          )}
          {tab === 'history' && historyAppointments.length > 0 && (
            <section className="appointments-group" aria-labelledby="appointments-history-title">
              <div className="appointments-group-head">
                <h3 id="appointments-history-title">Historial de consultas y turnos</h3>
                <span className="count-badge">{historyAppointments.length}</span>
              </div>
              <ul className="record-card-grid appointment-list">
                {historyAppointments.map(renderAppointmentCard)}
              </ul>
            </section>
          )}
        </div>
      ) : (
        (tab === 'upcoming' || tab === 'history') &&
        layout === 'list' &&
        !directoryFailures.value.includes('appointments') && (
          <div className="appointment-empty">
            <span className="appointment-empty-icon">
              <svg className="icon" aria-hidden="true">
                <use href="#i-calendar" />
              </svg>
            </span>
            <p>
              {normalizedQuery
                ? 'No hay turnos que coincidan con la búsqueda.'
                : tab === 'history'
                  ? 'Todavía no hay consultas anteriores.'
                  : 'Todavía no hay próximos turnos.'}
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
        )
      )}

      {tab === 'orders' &&
        !pendingOrders.length &&
        !directoryFailures.value.includes('appointments') && (
          <p className="appointment-inline-empty" role="status">
            {normalizedQuery
              ? 'No hay órdenes pendientes que coincidan con la búsqueda.'
              : 'No hay órdenes de estudio pendientes.'}
          </p>
        )}
      {tab === 'orders' && (
        <MedicalEvents query={normalizedQuery} onRetryDirectories={onRetryDirectories} />
      )}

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
