import { PrescriptionFilter } from './PrescriptionFilter';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DriveConflictError } from '@data';
import { formatStudyDate } from '@domain/library';
import {
  listMedicalPrescriptions,
  pendingMedicalOrders,
  type MedicalPrescriptionStatus,
} from '@domain/medical-orders';
import type { Appointment, AppointmentAttachment } from '@domain/models';
import { matchesWordPrefix, normalize } from '@domain/utils';
import {
  appointments,
  directoryFailures,
  visibleAppointments,
  visibleStudies,
} from '../state/store';
import { updateAppointmentAttachments } from '../utils/appointmentEditor';
import { AppointmentAttachmentActions } from './AppointmentAttachmentActions';
import type { OrderResultRequest } from './AppointmentDetailDialog';

interface OrdersAndPrescriptionsProps {
  query: string;
  onLoadOrderResult?: (order: OrderResultRequest) => void;
}

interface FeedbackState {
  text: string;
  tone: 'status' | 'error';
  undo?: {
    appointmentId: string;
    attachmentId: string;
    name: string;
  };
}

function itemKey(appointmentId: string, attachmentId: string): string {
  return `${appointmentId}:${attachmentId}`;
}

function matchesSearch(
  appointment: Appointment,
  attachment: AppointmentAttachment,
  query: string
): boolean {
  if (!query) return true;
  return [attachment.name, appointment.professional, appointment.specialty, appointment.date].some(
    value => matchesWordPrefix(normalize(value ?? ''), query)
  );
}

function urgencyDisplay(ageDays: number, urgency: 'normal' | '30-days' | '60-days') {
  const tone = urgency === '60-days' ? 'danger' : urgency === '30-days' ? 'warning' : 'primary';
  const label =
    urgency === '60-days'
      ? `60 días o más (${ageDays} d)`
      : urgency === '30-days'
        ? `30 a 59 días (${ageDays} d)`
        : `Pendiente · ${ageDays} ${ageDays === 1 ? 'día' : 'días'}`;
  return { tone, label };
}

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DriveConflictError) {
    return 'El turno cambió en Drive. Actualizá la vista y volvé a intentar.';
  }
  return error instanceof Error ? error.message : fallback;
}

export function OrdersAndPrescriptions({ query, onLoadOrderResult }: OrdersAndPrescriptionsProps) {
  const [showPurchased, setShowPurchased] = useState(false);
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const now = new Date();
  const allPendingOrders = pendingMedicalOrders(
    visibleAppointments.value,
    visibleStudies.value,
    now
  );
  const pendingOrders = allPendingOrders.filter(order =>
    matchesSearch(order.appointment, order.attachment, query)
  );
  const allPrescriptions = listMedicalPrescriptions(visibleAppointments.value, now).filter(item =>
    matchesSearch(item.appointment, item.attachment, query)
  );
  const pendingPrescriptions = allPrescriptions.filter(item => !item.purchased);
  const purchasedPrescriptions = allPrescriptions.filter(item => item.purchased);

  const displayed = showPurchased ? purchasedPrescriptions : pendingPrescriptions;
  async function togglePurchased(
    appointmentId: string,
    attachmentId: string,
    attachmentName: string,
    nextPurchased: boolean
  ) {
    const key = itemKey(appointmentId, attachmentId);
    if (busyKeys[key]) return;
    const latest = appointments.value.find(item => item.id === appointmentId);
    if (!latest || latest.syncStatus) return;

    setBusyKeys(prev => ({ ...prev, [key]: true }));
    setFeedback(null);
    try {
      const result = await updateAppointmentAttachments(latest, [
        { id: attachmentId, purchased: nextPurchased },
      ]);
      if (!mountedRef.current) return;
      if (result.error) {
        setFeedback({ text: result.error, tone: 'error' });
        return;
      }
      if (result.message) {
        setFeedback({ text: result.message, tone: 'status' });
        return;
      }
      if (nextPurchased) {
        setFeedback({
          text: `Receta marcada como comprada: ${attachmentName}.`,
          tone: 'status',
          undo: { appointmentId, attachmentId, name: attachmentName },
        });
      } else {
        setFeedback({
          text: `Receta marcada como pendiente: ${attachmentName}.`,
          tone: 'status',
        });
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setFeedback({
        text: formatError(error, 'No se pudo actualizar el estado de la receta.'),
        tone: 'error',
      });
    } finally {
      if (mountedRef.current) {
        setBusyKeys(prev => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    }
  }

  function renderPrescriptionRow(item: MedicalPrescriptionStatus, purchasedRow: boolean) {
    const { appointment, attachment } = item;
    const key = itemKey(appointment.id, attachment.id);
    const itemBusy = Boolean(busyKeys[key]);
    const { tone, label: urgencyLabel } = urgencyDisplay(item.ageDays, item.urgency);
    const purchaseLabel = purchasedRow
      ? `Marcar ${attachment.name} como pendiente`
      : `Marcar ${attachment.name} como comprada`;

    return (
      <li key={`${appointment.id}-${attachment.id}`} className="pending-order-item">
        <div className="pending-order-body">
          <strong>{attachment.name}</strong>
          <p className="pending-order-meta">
            {appointment.professional || 'Profesional sin registrar'}
            {appointment.specialty && ' · ' + appointment.specialty}
            {' · Emisión: '}
            <time dateTime={appointment.date}>{formatStudyDate(appointment.date)}</time>
          </p>
        </div>
        <div className="pending-order-actions">
          <span className="status-pill" data-tone={purchasedRow ? 'success' : tone}>
            {purchasedRow ? 'Comprada' : urgencyLabel}
          </span>

          <button
            type="button"
            className="button secondary button-sm"
            disabled={itemBusy || Boolean(appointment.syncStatus)}
            aria-label={purchaseLabel}
            onClick={() =>
              void togglePurchased(appointment.id, attachment.id, attachment.name, !purchasedRow)
            }
          >
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              {purchasedRow ? (
                <path d="M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2" />
              ) : (
                <>
                  <path d="M3 3h3l3 13h10l3-9H7" />
                  <circle cx="10" cy="20" r="1" />
                  <circle cx="18" cy="20" r="1" />
                </>
              )}
            </svg>
            {purchasedRow ? 'Volver a pendientes' : 'Marcar como comprada'}
          </button>
          <AppointmentAttachmentActions appointment={appointment} attachment={attachment} />
        </div>
      </li>
    );
  }

  return (
    <>
      {feedback && (
        <p
          className={
            feedback.tone === 'error'
              ? 'form-error orders-feedback'
              : 'appointment-message orders-feedback'
          }
          role={feedback.tone === 'error' ? 'alert' : 'status'}
        >
          <span>{feedback.text}</span>
          {feedback.undo && (
            <button
              type="button"
              className="button ghost button-sm"
              onClick={() =>
                void togglePurchased(
                  feedback.undo!.appointmentId,
                  feedback.undo!.attachmentId,
                  feedback.undo!.name,
                  false
                )
              }
            >
              Deshacer
            </button>
          )}
        </p>
      )}

      {pendingOrders.length > 0 ? (
        <section className="pending-orders" aria-labelledby="pending-orders-title">
          <div className="appointments-group-head">
            <h3 id="pending-orders-title">Órdenes de estudio pendientes</h3>
            <span className="count-badge">{pendingOrders.length}</span>
          </div>
          <ul className="pending-orders-list">
            {pendingOrders.map(order => {
              const { tone, label: urgencyLabel } = urgencyDisplay(order.ageDays, order.urgency);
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

                    <AppointmentAttachmentActions
                      appointment={order.appointment}
                      attachment={order.attachment}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        !directoryFailures.value.includes('appointments') && (
          <p className="appointment-inline-empty" role="status">
            {query
              ? 'No hay órdenes pendientes que coincidan con la búsqueda.'
              : 'No hay órdenes de estudio pendientes.'}
          </p>
        )
      )}

      {allPrescriptions.length > 0 ? (
        <section className="pending-prescriptions" aria-labelledby="pending-prescriptions-title">
          <div className="appointments-group-head">
            <h3 id="pending-prescriptions-title">Recetas</h3>
            <PrescriptionFilter
              pending={pendingPrescriptions.length}
              purchased={purchasedPrescriptions.length}
              showPurchased={showPurchased}
              onChange={setShowPurchased}
            />
          </div>
          {displayed.length ? (
            <ul className="pending-orders-list">
              {displayed.map(item => renderPrescriptionRow(item, showPurchased))}
            </ul>
          ) : (
            <p className="appointment-inline-empty" role="status">
              {showPurchased
                ? 'No hay recetas compradas.'
                : query
                  ? 'No hay recetas pendientes que coincidan con la búsqueda.'
                  : 'No tenés recetas pendientes de compra.'}
            </p>
          )}
        </section>
      ) : (
        !directoryFailures.value.includes('appointments') && (
          <p className="appointment-inline-empty" role="status">
            {query ? 'No hay recetas que coincidan con la búsqueda.' : 'No hay recetas pendientes.'}
          </p>
        )
      )}
    </>
  );
}
