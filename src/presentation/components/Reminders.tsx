import { useEffect, useRef, useState } from 'preact/hooks';
import { driveAuth } from '@data';
import { scheduledInstant } from '@domain/appointments';
import { formatStudyDate } from '@domain/library';
import { reminderLabel, type Reminder } from '@domain/reminders';
import {
  documentReminderState,
  isLocalDemo,
  offline,
  openReminderEditor,
  queuedReminderChanges,
  reminderEditor,
  reminders,
  setEditingAppointment,
  pendingChanges,
} from '../state/store';
import { preferences } from '../state/preferencesStore';
import { useBackdropDismiss } from '../utils/dialogBackdrop';
import { useFocusTrap } from '../utils/focusTrap';
import { saveReminder, syncReminderNotifications } from '../utils/reminderEditor';
import { DirectoryRecovery } from './DirectoryRecovery';

export function ReminderDialog() {
  const editor = reminderEditor.value;
  return editor && <ReminderForm key={editor.reminder?.id ?? 'new'} editor={editor} />;
}

function ReminderForm({ editor }: { editor: NonNullable<typeof reminderEditor.value> }) {
  const { initial, staged } = editor;
  const documentState =
    !staged && initial.source.kind !== 'booking'
      ? documentReminderState(initial.source)
      : undefined;
  const reminder = documentState ? documentState.saved : editor.reminder;
  const queued = documentState?.queued;
  const schedule = staged?.schedule ?? queued?.reminderDraft ?? reminder;
  const canEdit = !queued && !reminder?.completed;
  const timeZone = schedule?.timeZone ?? preferences.value.timeZone;
  const demo = isLocalDemo.value;
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => {
    if (!busy) reminderEditor.value = null;
  };
  const backdrop = useBackdropDismiss(close);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
      else document.getElementById('reminders-title')?.focus();
    };
  }, []);
  useFocusTrap(dialog);

  async function submit(form: HTMLFormElement) {
    if (busy || !canEdit) return;
    setError('');
    const data = new FormData(form);
    const fields = {
      ...initial,
      professional:
        initial.source.kind === 'booking'
          ? String(data.get('professional') ?? '')
          : initial.professional,
      specialty:
        initial.source.kind === 'booking' ? String(data.get('specialty') ?? '') : initial.specialty,
      date: String(data.get('date') ?? ''),
      time: String(data.get('time') ?? ''),
      timeZone,
      completed: false,
    };
    const instant = scheduledInstant(fields);
    if (!instant || instant.getTime() <= Date.now()) {
      setError('Elegí una fecha y una hora futuras para el aviso.');
      return;
    }
    if (staged) {
      staged.onSave({ date: fields.date, time: fields.time, timeZone });
      reminderEditor.value = null;
      return;
    }
    await run(() => saveReminder(fields, reminder), true);
  }

  async function run(action: () => Promise<void>, closeAfter = false) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await action();
      if (closeAfter && reminderEditor.value === editor) reminderEditor.value = null;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el recordatorio.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="dialog appointment-dialog"
      aria-labelledby="reminder-dialog-title"
      {...backdrop}
      onCancel={event => {
        event.preventDefault();
        close();
      }}
    >
      <form
        id="reminder-form"
        onSubmit={event => {
          event.preventDefault();
          void submit(event.currentTarget);
        }}
      >
        <div className="dialog-heading">
          <h2 id="reminder-dialog-title">
            {schedule
              ? 'Editar aviso'
              : initial.source.kind === 'booking'
                ? 'Recordarme pedir un turno'
                : 'Agregar recordatorio'}
          </h2>
        </div>
        <div className="form-grid">
          {initial.source.kind === 'booking' ? (
            <>
              <label className="field">
                <span>Profesional</span>
                <input name="professional" maxLength={160} defaultValue={initial.professional} />
              </label>
              <label className="field">
                <span>Especialidad</span>
                <input name="specialty" maxLength={100} defaultValue={initial.specialty} />
              </label>
            </>
          ) : (
            <p className="field wide">
              {preferences.value.consultationMode ? reminderLabel(initial.source) : initial.title}
            </p>
          )}
          <label className="field">
            <span>Fecha del aviso</span>
            <input
              name="date"
              type="date"
              required
              defaultValue={schedule?.date}
              disabled={!canEdit || busy}
              aria-describedby="reminder-timezone"
            />
          </label>
          <label className="field">
            <span>Hora del aviso</span>
            <input
              name="time"
              type="time"
              required
              defaultValue={schedule?.time}
              disabled={!canEdit || busy}
              aria-describedby="reminder-timezone"
            />
          </label>
          <p id="reminder-timezone" className="hint field wide">
            Zona horaria: {timeZone}
          </p>
        </div>
        <p className="hint">
          {staged
            ? 'El aviso se guardará al guardar la consulta.'
            : demo
              ? 'En la demo, el aviso queda en Mis estudios.'
              : driveAuth.hasCalendarAccess()
                ? 'Recibirás el aviso por Google Calendar cuando se sincronice.'
                : 'Para recibir el aviso, volvé a conectar tu cuenta autorizando Google Calendar.'}
        </p>
        {queued && (
          <p role="status" className="hint">
            Revisá la sincronización del aviso en Cambios pendientes.
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          {staged?.schedule && (
            <button
              className="button ghost"
              type="button"
              onClick={() => {
                staged.onSave(undefined);
                close();
              }}
            >
              Quitar aviso
            </button>
          )}
          {documentState && reminder && !reminder.completed && canEdit && (
            <button
              className="button ghost"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => saveReminder({ ...reminder, completed: true }, reminder), true)
              }
            >
              Quitar aviso
            </button>
          )}
          {documentState &&
            reminder?.calendarStatus === 'pending' &&
            !queued &&
            driveAuth.hasCalendarAccess() && (
              <button
                className="button secondary"
                type="button"
                disabled={busy || offline.value}
                onClick={() =>
                  void run(() => syncReminderNotifications([reminder]), reminder.completed)
                }
              >
                Reintentar aviso
              </button>
            )}
          <button className="button secondary" type="button" onClick={close} disabled={busy}>
            {canEdit ? 'Cancelar' : 'Cerrar'}
          </button>
          {canEdit && (
            <button className="button primary" type="submit" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar aviso'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}

export function Reminders({
  onRetryDirectories,
  compact = false,
}: {
  onRetryDirectories: () => Promise<void>;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const demo = isLocalDemo.value;
  const queued = queuedReminderChanges.value.filter(
    entry => entry.reminderDraft?.source.kind === 'booking'
  );
  const queuedIds = new Set(
    queued.flatMap(entry => (entry.reminderDraft?.id ? [entry.reminderDraft.id] : []))
  );
  const saved = reminders.value.filter(item => item.source.kind === 'booking');
  const awaitingCalendar = saved.filter(item => item.calendarStatus === 'pending');
  const active = saved.filter(
    item => !queuedIds.has(item.id) && (!item.completed || item.calendarStatus === 'pending')
  );
  const ordered: Array<{ item: Reminder; key: string; pending: boolean; conflict: boolean }> = [
    ...active.map(item => ({ item, key: item.id, pending: false, conflict: false })),
    ...queued.flatMap(entry =>
      entry.reminderDraft
        ? [
            {
              item: {
                ...entry.reminderDraft,
                id: entry.reminderDraft.changeId,
                revision: '',
                calendarStatus: 'pending' as const,
              },
              key: entry.reminderDraft.changeId,
              pending: true,
              conflict: entry.status === 'conflict',
            },
          ]
        : []
    ),
  ].sort(
    (a, b) =>
      (scheduledInstant(a.item)?.getTime() ?? 0) - (scheduledInstant(b.item)?.getTime() ?? 0)
  );

  async function run(action: () => Promise<void>, focusAfter = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      if (focusAfter) document.getElementById('reminders-title')?.focus();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el recordatorio.');
    } finally {
      setBusy(false);
    }
  }

  if (compact && !ordered.length && !expanded) {
    return (
      <div id="reminders">
        <button
          className="button secondary button-sm"
          type="button"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
        >
          Ver recordatorios
        </button>
      </div>
    );
  }

  return (
    <section id="reminders" className="reminders" aria-labelledby="reminders-title">
      <div className="reminders-head">
        <div className="appointments-group-head">
          <h3 id="reminders-title" tabIndex={-1}>
            Por agendar
          </h3>
          {ordered.length > 0 && <span className="count-badge">{ordered.length}</span>}
          {compact && expanded && (
            <button
              className="button ghost button-sm"
              type="button"
              onClick={() => setExpanded(false)}
            >
              Cerrar recordatorios
            </button>
          )}
        </div>
        <button
          id="new-booking-reminder"
          className="button secondary button-sm"
          type="button"
          onClick={() =>
            openReminderEditor({
              source: { kind: 'booking' },
              title: 'Pedir turno',
              professional: '',
              specialty: '',
            })
          }
        >
          Recordarme pedir un turno
        </button>
      </div>
      <DirectoryRecovery
        resources={['reminders']}
        onRetry={onRetryDirectories}
        focusTargetId="reminders-title"
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {ordered.length ? (
        <ul className="pending-orders-list">
          {ordered.map(({ item, key, pending, conflict }) => {
            const queuedBooking = pendingChanges.value.some(
              entry => entry.bookingReminder?.id === item.id
            );
            const label = reminderLabel(item.source);
            const name = [item.professional, item.specialty].filter(Boolean).join(' · ');
            const isOverdue = (scheduledInstant(item)?.getTime() ?? 0) <= Date.now();
            const status = conflict
              ? 'Requiere revisión en Cambios pendientes'
              : pending
                ? item.completed
                  ? 'Hecho en este dispositivo · aviso por retirar'
                  : 'Guardado en este dispositivo · por sincronizar'
                : item.completed
                  ? 'Hecho · por retirar el aviso de Google Calendar'
                  : item.calendarStatus === 'missed'
                    ? 'Venció antes de sincronizarse'
                    : item.calendarStatus === 'pending'
                      ? 'Por sincronizar con Google Calendar'
                      : isOverdue
                        ? 'Vencido'
                        : demo
                          ? ''
                          : 'Aviso sincronizado';
            return (
              <li className="pending-order-item" key={key}>
                <div className="pending-order-body">
                  <strong>{name ? label + ' · ' + name : label}</strong>
                  <p className="pending-order-meta">
                    <time dateTime={scheduledInstant(item)?.toISOString()}>
                      {formatStudyDate(item.date)} · {item.time}
                    </time>
                  </p>
                  {status && (
                    <span
                      className="status-pill"
                      data-tone={
                        isOverdue || item.calendarStatus === 'pending' ? 'warning' : 'neutral'
                      }
                    >
                      {status}
                    </span>
                  )}
                  {queuedBooking && (
                    <p className="hint">Turno guardado en este dispositivo · por sincronizar</p>
                  )}
                </div>
                {!item.completed && (
                  <div className="pending-order-actions">
                    {!pending && (
                      <>
                        {!queuedBooking && (
                          <button
                            type="button"
                            className="button secondary button-sm"
                            data-action="book"
                            onClick={() => setEditingAppointment(null, item)}
                            disabled={busy}
                          >
                            Agendar turno
                          </button>
                        )}
                        <button
                          type="button"
                          className="button secondary button-sm"
                          data-action="reschedule"
                          disabled={busy || queuedBooking}
                          onClick={() => (reminderEditor.value = { initial: item, reminder: item })}
                        >
                          Reprogramar
                        </button>
                        <button
                          type="button"
                          className="button ghost button-sm"
                          disabled={busy || queuedBooking}
                          onClick={() =>
                            void run(() => saveReminder({ ...item, completed: true }, item), true)
                          }
                        >
                          Marcar como hecho
                        </button>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="hint">Acá aparecen los avisos para pedir turnos.</p>
      )}
      {!demo &&
        awaitingCalendar.length > 0 &&
        (driveAuth.hasCalendarAccess() ? (
          <button
            type="button"
            className="button secondary button-sm reminder-new"
            disabled={busy || offline.value}
            onClick={() => void run(() => syncReminderNotifications(awaitingCalendar), true)}
          >
            Reintentar avisos de Google Calendar
          </button>
        ) : (
          <p className="hint">
            Volvé a conectar tu cuenta autorizando Google Calendar para activar los avisos.
          </p>
        ))}
    </section>
  );
}
