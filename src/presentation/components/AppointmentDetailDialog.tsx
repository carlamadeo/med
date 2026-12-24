import { PrescriptionFilter } from './PrescriptionFilter';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  APPOINTMENT_ATTACHMENT_CATEGORIES,
  appointmentAttachments,
  appointmentStatus,
  consultationStudyIdsForAppointment,
} from '@domain/appointments';
import { reimbursementLabels } from '@domain/health-tracking';
import { findOrderStudy } from '@domain/medical-orders';
import { formatStudyDate } from '@domain/library';
import type { Appointment } from '@domain/models';
import {
  setEditingAppointment,
  setEditingConsultation,
  showStudyInLibrary,
  studies,
  visibleStudies,
} from '../state/store';
import { preferences } from '../state/preferencesStore';
import { useBackdropDismiss } from '../utils/dialogBackdrop';
import { useFocusTrap } from '../utils/focusTrap';
import { AppointmentAttachmentActions } from './AppointmentAttachmentActions';

export const appointmentStatusLabels = {
  upcoming: 'Próximo',
  overdue: 'Vencido',
  completed: 'Realizado',
  cancelled: 'Cancelado',
  absent: 'No asistí',
};

export const appointmentCoverageLabels = {
  all: 'Total',
  partial: 'Parcial',
  none: 'Sin cobertura',
};

export interface OrderResultRequest {
  sourceAppointmentId: string;
  sourceOrderId: string;
  doctor?: string;
  specialty?: string;
  orderName?: string;
}

interface Props {
  appointment: Appointment;
  returnFocusId: string;
  message: string;
  onClose: () => void;
  onDelete?: (appointment: Appointment) => void;
  onLoadOrderResult?: (order: OrderResultRequest) => void;
}

export function AppointmentDetailDialog({
  appointment,
  returnFocusId,
  message,
  onClose,
  onDelete,
  onLoadOrderResult,
}: Props) {
  const { consultationMode } = preferences.value;
  const notes = consultationMode ? '' : appointment.notes?.trim();
  const dialog = useRef<HTMLDialogElement>(null);
  const status = appointmentStatus(appointment, new Date());
  const files = appointmentAttachments(appointment);
  const [showPurchased, setShowPurchased] = useState(false);
  const previousStudies = appointment.studyIds?.map(id => {
    const study = studies.value.find(item => item.id === id);
    return { id, study };
  });
  const consultationStudies = consultationStudyIdsForAppointment(appointment, studies.value).map(
    id => {
      const study = studies.value.find(item => item.id === id);
      return { id, study };
    }
  );
  const openStudy = (study: NonNullable<(typeof studies.value)[number]>) => {
    onClose();
    showStudyInLibrary(study);
    requestAnimationFrame(() => document.getElementById('library-title')?.focus());
  };
  const editable = !appointment.syncStatus;
  const hasConsultation = status === 'completed' || Boolean(notes || files.length);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      document.getElementById(returnFocusId)?.focus();
    };
  }, [returnFocusId]);
  useFocusTrap(dialog);
  const backdropDismiss = useBackdropDismiss(onClose);

  return (
    <dialog
      ref={dialog}
      className="dialog dialog-with-scroll appointment-detail-dialog"
      aria-labelledby="appointment-detail-title"
      {...backdropDismiss}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-heading">
        <div>
          <h2 id="appointment-detail-title">Detalle del turno</h2>
          <p>{appointment.professional || 'Turno médico'}</p>
        </div>
        <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}>
          <svg className="icon" aria-hidden="true">
            <use href="#i-close" />
          </svg>
        </button>
      </div>
      <div className="dialog-scroll-body" role="region" aria-label="Datos del turno" tabIndex={0}>
        {message && (
          <p className="appointment-message" role="status">
            {message}
          </p>
        )}
        <dl className="appointment-detail-fields">
          <div>
            <dt>Fecha y hora</dt>
            <dd>
              {formatStudyDate(appointment.date)} · {appointment.time}
            </dd>
          </div>
          <div>
            <dt>Estado</dt>
            <dd>{appointmentStatusLabels[status]}</dd>
          </div>
          {appointment.specialty && (
            <div>
              <dt>Especialidad</dt>
              <dd>{appointment.specialty}</dd>
            </div>
          )}
          {appointment.location && (
            <div>
              <dt>Lugar</dt>
              <dd>{appointment.location}</dd>
            </div>
          )}
          {!consultationMode && appointment.reason && (
            <div>
              <dt>Motivo</dt>
              <dd>{appointment.reason}</dd>
            </div>
          )}
          {!consultationMode && appointment.cost !== null && (
            <div>
              <dt>Importe</dt>
              <dd>${appointment.cost.toLocaleString('es-AR', { maximumFractionDigits: 2 })}</dd>
            </div>
          )}
          {appointment.coverage && (
            <div>
              <dt>Cobertura</dt>
              <dd>{appointmentCoverageLabels[appointment.coverage]}</dd>
            </div>
          )}
          {!consultationMode && appointment.reimbursementStatus && (
            <div>
              <dt>Reintegro</dt>
              <dd>
                {reimbursementLabels[appointment.reimbursementStatus]}
                {appointment.reimbursementStatus === 'paid' &&
                appointment.reimbursedAmount !== undefined
                  ? ` · $${appointment.reimbursedAmount.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`
                  : ''}
              </dd>
            </div>
          )}
        </dl>
        {Boolean(previousStudies?.length) && (
          <section
            className="appointment-detail-section"
            aria-labelledby="appointment-detail-studies"
          >
            <h3 id="appointment-detail-studies">Estudios previos</h3>
            <ul>
              {previousStudies?.map(({ id, study }) => (
                <li key={id}>
                  {study ? (
                    <button
                      type="button"
                      className="appointment-detail-study-link"
                      onClick={() => openStudy(study)}
                    >
                      {formatStudyDate(study.date)} · {study.title}
                    </button>
                  ) : (
                    'Estudio no disponible'
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {consultationStudies.length > 0 && (
          <section
            className="appointment-detail-section"
            aria-labelledby="appointment-detail-consultation-studies"
          >
            <h3 id="appointment-detail-consultation-studies">Estudios de la consulta</h3>
            <ul>
              {consultationStudies.map(({ id, study }) => (
                <li key={id}>
                  {study ? (
                    <button
                      type="button"
                      className="appointment-detail-study-link"
                      onClick={() => openStudy(study)}
                    >
                      {formatStudyDate(study.date)} · {study.title}
                    </button>
                  ) : (
                    'Estudio no disponible'
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {hasConsultation && (
          <section
            className="appointment-detail-section appointment-detail-consultation"
            aria-labelledby="appointment-detail-consultation"
          >
            <h3 id="appointment-detail-consultation">Consulta</h3>
            {notes && <p className="appointment-detail-notes">{appointment.notes}</p>}
            {(['prescription', 'order'] as const).map(category => {
              const group = files.filter(file => file.category === category);
              if (!group.length) return null;
              const purchased =
                category === 'prescription' ? group.filter(file => file.purchased).length : 0;
              const mixed = purchased > 0 && purchased < group.length;
              const label = APPOINTMENT_ATTACHMENT_CATEGORIES[category];
              return (
                <section key={category} aria-label={label} className="appointment-attachment-group">
                  <h4>{label}</h4>
                  {mixed && (
                    <PrescriptionFilter
                      pending={group.length - purchased}
                      purchased={purchased}
                      showPurchased={showPurchased}
                      onChange={setShowPurchased}
                    />
                  )}
                  <ul className="appointment-attachment-list" role="list">
                    {group
                      .filter(file => !mixed || Boolean(file.purchased) === showPurchased)
                      .map(file => {
                        const fulfilledStudy =
                          category === 'order'
                            ? findOrderStudy(visibleStudies.value, appointment.id, file.id)
                            : undefined;
                        return (
                          <li key={file.id} className="appointment-attachment-row">
                            <div className="appointment-attachment-info">
                              <span className="appointment-attachment-name">
                                {file.name}
                                {category === 'prescription' && file.purchased && (
                                  <span className="status-pill" data-tone="success">
                                    Comprada
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="appointment-attachment-controls">
                              <AppointmentAttachmentActions
                                appointment={appointment}
                                attachment={file}
                              />
                              {fulfilledStudy ? (
                                <button
                                  type="button"
                                  className="button secondary button-sm button-multiline"
                                  onClick={() => {
                                    onClose();
                                    showStudyInLibrary(fulfilledStudy);
                                    requestAnimationFrame(() =>
                                      document.getElementById('library-title')?.focus()
                                    );
                                  }}
                                >
                                  Ver resultado: {fulfilledStudy.title}
                                </button>
                              ) : category === 'order' && editable && onLoadOrderResult ? (
                                <button
                                  type="button"
                                  className="button secondary button-sm"
                                  aria-label={`Cargar resultado de ${file.name}`}
                                  onClick={() => {
                                    onClose();
                                    onLoadOrderResult({
                                      sourceAppointmentId: appointment.id,
                                      sourceOrderId: file.id,
                                      doctor: appointment.professional,
                                      specialty: appointment.specialty,
                                      orderName: file.name,
                                    });
                                  }}
                                >
                                  Cargar resultado
                                </button>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                  </ul>
                </section>
              );
            })}
            {!notes && !files.length && (
              <p>
                {consultationMode ? 'Sin archivos adjuntos.' : 'Sin notas ni archivos adjuntos.'}
              </p>
            )}
          </section>
        )}
      </div>
      {editable && onDelete && (
        <div className="dialog-actions">
          <button
            type="button"
            className="button ghost appointment-delete"
            onClick={() => onDelete(appointment)}
          >
            Eliminar
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => setEditingAppointment(appointment)}
          >
            Editar datos del turno
          </button>
          {status !== 'upcoming' && (
            <button
              type="button"
              className={status === 'overdue' ? 'button primary' : 'button secondary'}
              onClick={() => setEditingConsultation(appointment)}
            >
              {status === 'overdue' ? 'Registrar consulta' : 'Editar consulta'}
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}
