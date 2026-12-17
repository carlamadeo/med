import { useEffect, useRef, useState } from 'preact/hooks';
import { DriveConflictError, DriveSessionError, driveAuth, driveClient } from '@data';
import { summarizeMedicalAttachmentWithGemini } from '@data/gemini-attachments';
import { formatStudyDate } from '@domain/library';
import {
  listMedicalPrescriptions,
  pendingMedicalOrders,
  type MedicalPrescriptionStatus,
} from '@domain/medical-orders';
import type {
  Appointment,
  AppointmentAttachment,
  AppointmentAttachmentUpdate,
} from '@domain/models';
import { matchesWordPrefix, normalize } from '@domain/utils';
import { preferences } from '../state/preferencesStore';
import {
  appointments,
  directoryFailures,
  isLocalDemo,
  offline,
  setPreferencesOpen,
  visibleAppointments,
  visibleStudies,
} from '../state/store';
import { getAppointmentAttachment, updateAppointmentAttachments } from '../utils/appointmentEditor';
import { AppointmentAttachmentDownload } from './AppointmentAttachmentDownload';
import type { OrderResultRequest } from './AppointmentDetailDialog';
import { AppointmentAttachmentReminder } from './AttachmentReminder';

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
  openPreferences?: boolean;
}

interface BatchState {
  running: boolean;
  completed: number;
  total: number;
  currentName: string;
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
  return [
    attachment.name,
    attachment.summary,
    appointment.professional,
    appointment.specialty,
    appointment.date,
  ].some(value => matchesWordPrefix(normalize(value ?? ''), query));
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
  const geminiApiKey = preferences.value.geminiApiKey.trim();
  const [showPurchased, setShowPurchased] = useState(false);
  const [busyKeys, setBusyKeys] = useState<Record<string, boolean>>({});
  const [batchState, setBatchState] = useState<BatchState>({
    running: false,
    completed: 0,
    total: 0,
    currentName: '',
  });
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const ownerRef = useRef('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(
    () =>
      driveAuth.onAuthChange(signedIn => {
        if (!signedIn || (ownerRef.current && driveAuth.cachedAccountId() !== ownerRef.current)) {
          abortRef.current?.abort();
          abortRef.current = null;
        }
      }),
    []
  );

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

  const unanalyzedTargets: Array<{ appointment: Appointment; attachment: AppointmentAttachment }> =
    [...pendingOrders, ...pendingPrescriptions]
      .filter(item => !item.appointment.syncStatus && !item.attachment.summary)
      .map(item => ({ appointment: item.appointment, attachment: item.attachment }));

  async function togglePurchased(
    appointmentId: string,
    attachmentId: string,
    attachmentName: string,
    nextPurchased: boolean
  ) {
    const key = itemKey(appointmentId, attachmentId);
    if (busyKeys[key] || batchState.running) return;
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

  async function analyzeItems(
    targets: Array<{ appointment: Appointment; attachment: AppointmentAttachment }>,
    isBatch: boolean
  ) {
    if (!targets.length || abortRef.current) return;
    if (!geminiApiKey) {
      setFeedback({
        text: 'Configurá tu clave API de Gemini en Preferencias para analizar órdenes y recetas con IA.',
        tone: 'status',
        openPreferences: true,
      });
      return;
    }
    if (!navigator.onLine) {
      setFeedback({
        text: 'Conectate a internet para analizar archivos con IA.',
        tone: 'error',
      });
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setFeedback(null);

    const activeKeys = targets.map(item => itemKey(item.appointment.id, item.attachment.id));
    setBusyKeys(prev => {
      const next = { ...prev };
      for (const key of activeKeys) next[key] = true;
      return next;
    });
    if (isBatch) {
      setBatchState({
        running: true,
        completed: 0,
        total: targets.length,
        currentName: targets[0]?.attachment.name ?? '',
      });
    }

    let identified = 0;
    let emptyCount = 0;
    let errorCount = 0;
    let lastError = '';
    let completed = 0;

    try {
      let token = '';
      let account = '';
      if (!isLocalDemo.value) {
        token = await driveAuth.getAccessToken();
        if (!token) throw new Error('Conectate primero para analizar archivos con IA.');
        account = driveAuth.cachedAccountId() ?? (await driveAuth.getAccountId());
        await driveClient.assertSession(token);
        ownerRef.current = account;
      }

      const grouped = new Map<
        string,
        { appointment: Appointment; attachments: AppointmentAttachment[] }
      >();
      for (const target of targets) {
        const entry = grouped.get(target.appointment.id);
        if (entry) entry.attachments.push(target.attachment);
        else
          grouped.set(target.appointment.id, {
            appointment: target.appointment,
            attachments: [target.attachment],
          });
      }

      for (const group of grouped.values()) {
        const updates: AppointmentAttachmentUpdate[] = [];
        for (const attachment of group.attachments) {
          controller.signal.throwIfAborted();
          if (!isLocalDemo.value) {
            await driveClient.assertSession(token);
            if (account && driveAuth.cachedAccountId() !== account) {
              throw new DriveSessionError();
            }
          }
          if (isBatch && mountedRef.current) {
            setBatchState({
              running: true,
              completed,
              total: targets.length,
              currentName: attachment.name,
            });
          }

          const latestAppointment =
            appointments.value.find(item => item.id === group.appointment.id) ?? group.appointment;
          try {
            const file = await getAppointmentAttachment(latestAppointment, attachment.id);
            controller.signal.throwIfAborted();
            const summary = await summarizeMedicalAttachmentWithGemini(file, {
              apiKey: geminiApiKey,
              category: attachment.category,
              signal: controller.signal,
            });
            controller.signal.throwIfAborted();
            if (summary) {
              updates.push({ id: attachment.id, summary });
              identified += 1;
            } else {
              emptyCount += 1;
            }
          } catch (error) {
            if (controller.signal.aborted) throw error;
            if (error instanceof DriveSessionError) throw error;
            errorCount += 1;
            lastError = formatError(error, 'No se pudo analizar el archivo.');
          }
          completed += 1;
        }

        if (updates.length > 0) {
          controller.signal.throwIfAborted();
          if (!isLocalDemo.value) {
            await driveClient.assertSession(token);
            if (account && driveAuth.cachedAccountId() !== account) {
              throw new DriveSessionError();
            }
          }
          const latestToSave =
            appointments.value.find(item => item.id === group.appointment.id) ?? group.appointment;
          const result = await updateAppointmentAttachments(latestToSave, updates);
          if (result.error) {
            errorCount += updates.length;
            identified -= updates.length;
            lastError = result.error;
          }
        }
      }

      if (!mountedRef.current || controller.signal.aborted) return;
      if (identified > 0) {
        const suffix = errorCount > 0 ? ` (${errorCount} con error).` : '.';
        setFeedback({
          text:
            identified === 1
              ? `Se identificó 1 archivo con IA${suffix}`
              : `Se identificaron ${identified} archivos con IA${suffix}`,
          tone: 'status',
        });
      } else if (errorCount > 0) {
        setFeedback({
          text: lastError || 'No se pudo analizar el archivo con IA.',
          tone: 'error',
        });
      } else if (emptyCount > 0) {
        setFeedback({
          text:
            emptyCount === 1
              ? 'No se pudo identificar contenido legible en este archivo.'
              : `No se pudo identificar contenido legible en ${emptyCount} archivos.`,
          tone: 'status',
        });
      }
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setFeedback({
        text: formatError(error, 'No se pudo completar el análisis con IA.'),
        tone: 'error',
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) {
        setBusyKeys(prev => {
          const next = { ...prev };
          for (const key of activeKeys) delete next[key];
          return next;
        });
        setBatchState({ running: false, completed: 0, total: 0, currentName: '' });
      }
    }
  }

  function renderAiButton(appointment: Appointment, attachment: AppointmentAttachment) {
    if (appointment.syncStatus) return null;
    const key = itemKey(appointment.id, attachment.id);
    const analyzing = Boolean(busyKeys[key]);
    const label = analyzing
      ? 'Analizando…'
      : attachment.summary
        ? 'Reanalizar con IA'
        : 'Analizar con IA';
    return (
      <button
        type="button"
        className="button ghost button-sm"
        aria-label={`Analizar ${attachment.name} con IA`}
        disabled={analyzing || batchState.running || offline.value}
        onClick={() => void analyzeItems([{ appointment, attachment }], false)}
      >
        <svg className="icon" aria-hidden="true">
          <use href="#i-sparkles" />
        </svg>
        {label}
      </button>
    );
  }

  function renderPrescriptionRow(item: MedicalPrescriptionStatus, purchasedRow: boolean) {
    const { appointment, attachment } = item;
    const key = itemKey(appointment.id, attachment.id);
    const itemBusy = Boolean(busyKeys[key]);
    const { tone, label: urgencyLabel } = urgencyDisplay(item.ageDays, item.urgency);
    const checkboxLabel = purchasedRow
      ? `Marcar ${attachment.name} como pendiente`
      : `Marcar ${attachment.name} como comprada`;

    return (
      <li
        key={`${appointment.id}-${attachment.id}`}
        className="pending-order-item pending-order-item--prescription"
      >
        <input
          type="checkbox"
          className="prescription-check"
          checked={purchasedRow}
          disabled={itemBusy || batchState.running || Boolean(appointment.syncStatus)}
          aria-label={checkboxLabel}
          onChange={() =>
            void togglePurchased(appointment.id, attachment.id, attachment.name, !purchasedRow)
          }
        />
        <div className={purchasedRow ? 'pending-order-body is-purchased' : 'pending-order-body'}>
          <strong>{attachment.name}</strong>
          {attachment.summary && (
            <p className="pending-order-summary">
              <span className="ai-summary-badge">IA</span> {attachment.summary}
            </p>
          )}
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
          <AppointmentAttachmentDownload appointment={appointment} attachment={attachment} />
          {renderAiButton(appointment, attachment)}
        </div>
      </li>
    );
  }

  const hasAnyOrdersOrPrescriptions =
    pendingOrders.length > 0 || allPrescriptions.length > 0 || batchState.running;

  return (
    <>
      {hasAnyOrdersOrPrescriptions && (
        <div className="orders-ai-bar" aria-live="polite">
          <div className="orders-ai-bar-text">
            <svg className="icon" aria-hidden="true">
              <use href="#i-sparkles" />
            </svg>
            <span>
              {batchState.running
                ? `Analizando con IA · ${batchState.completed} de ${batchState.total}${batchState.currentName ? ` · ${batchState.currentName}` : ''}`
                : !geminiApiKey
                  ? 'Activá la IA para ver de qué tratan tus órdenes y recetas.'
                  : unanalyzedTargets.length > 0
                    ? 'Identificá con IA de qué tratan tus órdenes y recetas pendientes.'
                    : 'Todas las órdenes y recetas pendientes ya tienen descripción.'}
            </span>
          </div>
          <div className="orders-ai-bar-actions">
            {batchState.running ? (
              <button
                type="button"
                className="button secondary button-sm"
                onClick={() => abortRef.current?.abort()}
              >
                Detener
              </button>
            ) : !geminiApiKey ? (
              <button
                type="button"
                className="button secondary button-sm"
                onClick={() => setPreferencesOpen(true)}
              >
                Configurar Gemini
              </button>
            ) : unanalyzedTargets.length > 0 ? (
              <button
                type="button"
                className="button secondary button-sm"
                disabled={offline.value || Object.keys(busyKeys).length > 0}
                onClick={() => void analyzeItems(unanalyzedTargets, true)}
              >
                Identificar con IA ({unanalyzedTargets.length})
              </button>
            ) : null}
          </div>
        </div>
      )}

      {feedback && (
        <p
          className={
            feedback.tone === 'error'
              ? 'form-error orders-ai-feedback'
              : 'appointment-message orders-ai-feedback'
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
          {feedback.openPreferences && (
            <button
              type="button"
              className="button ghost button-sm"
              onClick={() => setPreferencesOpen(true)}
            >
              Abrir Preferencias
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
                    {order.attachment.summary && (
                      <p className="pending-order-summary">
                        <span className="ai-summary-badge">IA</span> {order.attachment.summary}
                      </p>
                    )}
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
                    {renderAiButton(order.appointment, order.attachment)}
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
            <h3 id="pending-prescriptions-title">Recetas pendientes</h3>
            <span className="count-badge">{pendingPrescriptions.length}</span>
            {purchasedPrescriptions.length > 0 && (
              <button
                type="button"
                className="button ghost button-sm prescriptions-purchased-toggle"
                aria-pressed={showPurchased}
                onClick={() => setShowPurchased(current => !current)}
              >
                {showPurchased
                  ? 'Ocultar compradas'
                  : `Ver compradas (${purchasedPrescriptions.length})`}
              </button>
            )}
          </div>
          {pendingPrescriptions.length > 0 ? (
            <ul className="pending-orders-list">
              {pendingPrescriptions.map(item => renderPrescriptionRow(item, false))}
            </ul>
          ) : (
            <p className="appointment-inline-empty" role="status">
              {query
                ? 'No hay recetas pendientes que coincidan con la búsqueda.'
                : 'No tenés recetas pendientes de compra.'}
            </p>
          )}
          {showPurchased && purchasedPrescriptions.length > 0 && (
            <>
              <h4 className="prescriptions-subhead">Compradas</h4>
              <ul className="pending-orders-list prescriptions-purchased-list">
                {purchasedPrescriptions.map(item => renderPrescriptionRow(item, true))}
              </ul>
            </>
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
