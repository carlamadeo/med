import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Appointment, AppointmentAttachment } from '@domain/models';
import { isLocalDemo, offline } from '../state/store';
import { AppointmentAttachmentReminder } from './AttachmentReminder';
import { getAppointmentAttachment } from '../utils/appointmentEditor';
import { DocumentPreviewPane } from './DocumentPreviewPane';
import { useFocusTrap } from '../utils/focusTrap';

function AttachmentViewer({
  file,
  onClose,
  onShare,
  error,
}: {
  file: File;
  onClose: () => void;
  onShare: () => void;
  error: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useFocusTrap(dialog);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="dialog document-viewer-dialog"
      aria-label={file.name}
      onCancel={onClose}
    >
      <div className="dialog-heading">
        <h2>{file.name}</h2>
        <button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}>
          <svg className="icon" aria-hidden="true">
            <use href="#i-close" />
          </svg>
        </button>
      </div>
      <div className="document-viewer-body">
        <DocumentPreviewPane file={file} title={file.name} />
      </div>
      <div className="dialog-actions">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="button primary" onClick={onShare}>
          Compartir
        </button>
      </div>
    </dialog>,
    document.body
  );
}

export function AppointmentAttachmentActions({
  appointment,
  attachment,
}: {
  appointment: Appointment;
  attachment: AppointmentAttachment;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<File | null>(null);
  const current = useRef<Appointment | null>(appointment);
  useLayoutEffect(() => {
    current.current = appointment;
    setPreview(null);
    setError('');
    return () => {
      current.current = null;
    };
  }, [appointment, attachment.id]);

  async function share(file: File) {
    const data = { files: [file] };
    setError('');
    try {
      if (!navigator.share || (navigator.canShare && !navigator.canShare(data))) {
        setError(
          'Este navegador no permite compartir este archivo. Probá desde el celular o desde otro navegador.'
        );
        return;
      }
      await navigator.share(data);
    } catch (cause) {
      if (
        current.current !== appointment ||
        (cause instanceof Error && cause.name === 'AbortError')
      )
        return;
      setPreview(file);
      setError('No se pudo compartir el archivo. Volvé a tocar Compartir.');
    }
  }

  async function open(action: 'Ver' | 'Compartir') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const file = await getAppointmentAttachment(appointment, attachment.id);
      if (current.current !== appointment) return;
      if (action === 'Ver') setPreview(file);
      else await share(file);
    } catch (cause) {
      if (current.current === appointment)
        setError(cause instanceof Error ? cause.message : 'No se pudo abrir el archivo.');
    } finally {
      if (current.current) setBusy(false);
    }
  }

  const unavailable = offline.value && !isLocalDemo.value;
  return (
    <div className="appointment-attachment">
      {unavailable ? (
        <p className="appointment-study-note">Conectate para ver o compartir el archivo.</p>
      ) : (
        (['Ver', 'Compartir'] as const).map(action => (
          <button
            key={action}
            type="button"
            className="button secondary button-sm"
            aria-label={`${action} ${attachment.name}`}
            disabled={busy || Boolean(appointment.syncStatus)}
            onClick={() => void open(action)}
          >
            <svg className="icon" aria-hidden="true">
              <use href={action === 'Ver' ? '#i-eye' : '#i-share'} />
            </svg>
            {action}
          </button>
        ))
      )}
      {busy && <span role="status">Preparando archivo…</span>}
      <AppointmentAttachmentReminder appointment={appointment} attachment={attachment} />
      {preview ? (
        <AttachmentViewer
          file={preview}
          error={error}
          onShare={() => void share(preview)}
          onClose={() => {
            setPreview(null);
            setError('');
          }}
        />
      ) : (
        error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )
      )}
    </div>
  );
}
