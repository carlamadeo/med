import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { driveAuth, DriveConflictError, DriveSessionError } from '@data';
import {
  readVerifiedStudyAttachment,
  StudyAttachmentFormatError,
} from '@data/verified-study-attachment';
import { formatStudyDate, studyAttachmentLabel } from '@domain/library';
import type { Appointment, AppointmentAttachment, Study } from '@domain/models';
import { showStudyInLibrary } from '../state/store';
import { getAppointmentAttachment } from '../utils/appointmentEditor';
import { deduplicateFilename } from '../utils/filename';
import { trapFocus } from '../utils/focusTrap';

export type ConsultationStudyRole = 'previous' | 'consultation';

export type ConsultationSource = {
  key: string;
  title: string;
  href?: string;
} & (
  | { kind: 'attachment'; role: ConsultationStudyRole; study: Study; href: string }
  | { kind: 'viewer'; role: ConsultationStudyRole; study?: Study; href: string }
  | { kind: 'appointment-attachment'; appointment: Appointment; attachment: AppointmentAttachment }
);

interface Props {
  sources: ConsultationSource[];
  title?: string;
  returnFocus: HTMLButtonElement | null;
  onClose: () => void;
}

interface StudyGroup {
  id: string;
  title: string;
  study?: Study;
  attachment?: Extract<ConsultationSource, { kind: 'attachment' }>;
  viewer?: Extract<ConsultationSource, { kind: 'viewer' }>;
}

type CategoryId = 'previous-studies' | 'consultation-studies' | 'orders' | 'prescriptions';

interface PreparedConsultation {
  token: string;
  files: File[];
  links: string[];
}

type Action = 'zip' | 'prepare' | 'share' | 'file';

const actionErrors: Record<Action, string> = {
  zip: 'No se pudo preparar la descarga. Revisá la conexión y volvé a intentar.',
  prepare: 'No se pudieron preparar los archivos. Revisá la conexión y volvé a intentar.',
  share:
    'No se pudo abrir el menú para compartir. Podés intentar de nuevo o descargar los archivos.',
  file: 'No se pudo descargar el archivo. Volvé a intentar.',
};

function fileExtension(file: File): string {
  return file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'pdf';
}

function sanitizePackageFilename(name: string): string {
  return name
    .replace(/[<>:"\\|?*/]/g, '-')
    .split('')
    .filter(ch => ch.charCodeAt(0) > 0x1f)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildPackageFilename(
  date: string,
  title: string,
  file: File,
  usedLowerNames: Set<string>
): string {
  const prefix = /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date} - ` : '';
  const cleanTitle =
    sanitizePackageFilename(title).replace(/\.(?:pdf|jpe?g|png)$/i, '') || 'archivo';
  return deduplicateFilename(`${prefix}${cleanTitle}.${fileExtension(file)}`, usedLowerNames);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function ConsultationPackageDialog({
  sources,
  title = 'Documentos',
  returnFocus,
  onClose,
}: Props) {
  const [preview] = useState(sources);
  const [category, setCategory] = useState<CategoryId | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [action, setAction] = useState<Action | null>(null);
  const [prepared, setPrepared] = useState<PreparedConsultation | null>(null);
  const [error, setError] = useState('');
  const owner = useRef(driveAuth.cachedAccountId());
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const cancelled = useRef(false);
  const busy = useRef(false);
  const currentSources = new Map(sources.map(source => [source.key, source]));
  const latestSources = useRef(currentSources);
  latestSources.current = currentSources;
  const shareData: ShareData | null = prepared && {
    files: prepared.files.length ? prepared.files : undefined,
    text: prepared.links.join('\n') || undefined,
  };
  const canShare =
    shareData &&
    typeof navigator.share === 'function' &&
    (typeof navigator.canShare !== 'function' ||
      navigator.canShare(shareData.files ? { files: shareData.files } : shareData));

  function close() {
    cancelled.current = true;
    dialog.current?.close();
    onClose();
  }

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    const releaseFocus = trapFocus(element);
    heading.current?.focus();
    const unsubscribe = driveAuth.onAuthChange(signedIn => {
      if (!signedIn) close();
    });
    return () => {
      cancelled.current = true;
      unsubscribe();
      element.close();
      releaseFocus();
      returnFocus?.focus();
      returnFocus?.scrollIntoView?.({ block: 'nearest' });
    };
  }, []);

  useLayoutEffect(() => {
    if (!dialog.current?.open) return;
    if (body.current) body.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [category]);

  function assertSelection() {
    if (owner.current === null || driveAuth.cachedAccountId() !== owner.current)
      throw new DriveSessionError();
    if (
      preview.some(source => {
        if (!selected.has(source.key)) return false;
        const current = latestSources.current.get(source.key);
        if (!current || current.href !== source.href) return true;
        if (source.kind === 'attachment') {
          return current.kind !== 'attachment' || current.study.revision !== source.study.revision;
        }
        if (source.kind === 'appointment-attachment') {
          return (
            current.kind !== 'appointment-attachment' ||
            current.appointment.revision !== source.appointment.revision
          );
        }
        return false;
      })
    )
      throw new DriveConflictError();
  }

  async function run(nextAction: Action, work: () => Promise<void>) {
    if (busy.current || cancelled.current || selected.size === 0) return;
    busy.current = true;
    status.current?.focus({ preventScroll: true });
    setAction(nextAction);
    setError('');
    try {
      await work();
    } catch (err) {
      if (
        cancelled.current ||
        (nextAction === 'share' && err instanceof DOMException && err.name === 'AbortError')
      )
        return;
      if (err instanceof DriveConflictError) {
        setPrepared(null);
        setError(
          'Una fuente seleccionada cambió. Cerrá esta vista y revisá los estudios del turno.'
        );
      } else if (err instanceof DriveSessionError || err instanceof StudyAttachmentFormatError) {
        setPrepared(null);
        setError(err.message);
      } else {
        setError(actionErrors[nextAction]);
      }
    } finally {
      busy.current = false;
      if (!cancelled.current) setAction(null);
    }
  }

  async function verifyReady(token: string) {
    if ((await driveAuth.getAccessToken()) !== token) throw new DriveSessionError();
    if (cancelled.current) return false;
    assertSelection();
    return true;
  }

  function prepare(nextAction: 'zip' | 'prepare') {
    return run(nextAction, async () => {
      const token = await driveAuth.getAccessToken();
      if (cancelled.current) return;
      assertSelection();
      const files: File[] = [];
      const links: string[] = [];
      const usedLowerNames = new Set<string>();
      for (const source of preview.filter(source => selected.has(source.key))) {
        if (cancelled.current) return;
        if (source.kind === 'viewer') {
          links.push(source.href);
        } else if (source.kind === 'appointment-attachment') {
          const file = await getAppointmentAttachment(source.appointment, source.attachment.id);
          const name = buildPackageFilename(
            source.appointment.date,
            source.attachment.name,
            file,
            usedLowerNames
          );
          files.push(new File([file], name, { type: file.type }));
        } else {
          const file = await readVerifiedStudyAttachment(source.study, token);
          const name = buildPackageFilename(
            source.study.date,
            source.study.title || source.study.reportName,
            file,
            usedLowerNames
          );
          files.push(new File([file], name, { type: file.type }));
        }
      }
      if (cancelled.current) return;
      if (nextAction === 'prepare') {
        if (await verifyReady(token)) setPrepared({ files, links, token });
        return;
      }

      const { default: JSZip } = await import('jszip');
      const archive = new JSZip();
      for (const file of files) {
        if (cancelled.current) return;
        archive.file(file.name, await file.arrayBuffer());
      }
      if (links.length) archive.file('enlaces.txt', `${links.join('\n')}\n`);
      const zip = await archive.generateAsync({ type: 'blob' });
      if (await verifyReady(token)) downloadBlob(zip, 'consulta.zip');
    });
  }

  function share() {
    if (!prepared || !shareData || !canShare) return;
    return run('share', async () => {
      // Only check the local session here so the click still authorizes the native share menu.
      if (await verifyReady(prepared.token)) await navigator.share(shareData);
    });
  }

  function toggleSource(key: string, checked: boolean) {
    setPrepared(null);
    setError('');
    setSelected(previous => {
      const next = new Set(previous);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  const turnSources: Extract<ConsultationSource, { kind: 'appointment-attachment' }>[] = [];
  for (const source of preview) {
    if (source.kind === 'appointment-attachment') {
      turnSources.push(source);
    }
  }

  function studyGroupsByRole(role: ConsultationStudyRole): StudyGroup[] {
    const groups: StudyGroup[] = [];
    const groupsById = new Map<string, StudyGroup>();
    for (const source of preview) {
      if (source.kind === 'appointment-attachment' || source.role !== role) continue;
      const id = source.study?.id ?? source.key;
      const displayTitle = source.study
        ? `${formatStudyDate(source.study.date)} · ${source.study.title}`
        : source.title;
      let group = groupsById.get(id);
      if (!group) {
        group = { id, title: displayTitle, study: source.study };
        groupsById.set(id, group);
        groups.push(group);
      } else {
        group.study ??= source.study;
      }
      if (source.kind === 'attachment') group.attachment = source;
      else group.viewer = source;
    }
    return groups;
  }

  const previousStudySources = preview.filter(
    source => source.kind !== 'appointment-attachment' && source.role === 'previous'
  );
  const consultationStudySources = preview.filter(
    source => source.kind !== 'appointment-attachment' && source.role === 'consultation'
  );

  const categories = [
    {
      id: 'previous-studies' as const,
      label: 'Estudios previos',
      hint: 'Para llevar',
      icon: 'i-file',
      items: previousStudySources,
    },
    {
      id: 'consultation-studies' as const,
      label: 'Estudios de la consulta',
      hint: 'Pedidos por el médico',
      icon: 'i-file',
      items: consultationStudySources,
    },
    {
      id: 'orders' as const,
      label: 'Órdenes',
      hint: '',
      icon: 'i-clipboard',
      items: turnSources.filter(source => source.attachment.category === 'order'),
    },
    {
      id: 'prescriptions' as const,
      label: 'Recetas',
      hint: '',
      icon: 'i-file',
      items: turnSources.filter(source => source.attachment.category === 'prescription'),
    },
  ];
  const activeCategory = categories.find(item => item.id === category);
  const activeStudyGroups =
    category === 'previous-studies'
      ? studyGroupsByRole('previous')
      : category === 'consultation-studies'
        ? studyGroupsByRole('consultation')
        : [];

  function selectCategory(id: CategoryId) {
    const choice = categories.find(item => item.id === id)!;
    setSelected(new Set(choice.items.map(item => item.key)));
    setPrepared(null);
    setError('');
    setCategory(id);
  }

  function backToCategories() {
    setCategory(null);
    setSelected(new Set());
    setPrepared(null);
    setError('');
  }

  function renderSourceControl(source: ConsultationSource, label: string) {
    const actionLabel =
      source.kind === 'attachment' ? studyAttachmentLabel(source.study) : 'Abrir visor';
    const href =
      source.href && currentSources.get(source.key)?.href === source.href ? source.href : undefined;
    return (
      <span key={source.key} className="consultation-source-option">
        <label>
          <input
            type="checkbox"
            data-source={source.kind}
            checked={selected.has(source.key)}
            onChange={event => toggleSource(source.key, event.currentTarget.checked)}
          />
          <span>{label}</span>
        </label>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${actionLabel} de ${source.title}`}
          >
            {actionLabel}
          </a>
        )}
      </span>
    );
  }

  return (
    <dialog
      ref={dialog}
      className="dialog dialog-with-scroll consultation-package-dialog"
      aria-label={title}
      onCancel={event => {
        event.preventDefault();
        close();
      }}
    >
      <form
        className="dialog-scroll-layout"
        onSubmit={event => {
          event.preventDefault();
          void prepare('zip');
        }}
      >
        <div className="dialog-heading">
          <div>
            <h2 ref={heading} tabIndex={-1}>
              {category
                ? `Compartir ${activeCategory?.label.toLowerCase()}`
                : 'Compartir documentos'}
            </h2>
            <p>
              {category
                ? 'Revisá los archivos seleccionados antes de compartir.'
                : 'Elegí qué tipo de documentos querés compartir.'}
            </p>
          </div>
          <button
            type="button"
            className="button ghost button-sm"
            disabled={action !== null}
            onClick={category ? backToCategories : close}
          >
            {category ? '‹ Volver' : 'Cerrar'}
          </button>
        </div>
        <div className="dialog-scroll-body" ref={body}>
          {!category && (
            <div className="consultation-categories">
              {categories.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="button secondary consultation-category"
                  disabled={!item.items.length}
                  onClick={() => selectCategory(item.id)}
                >
                  <span className="consultation-category-icon" aria-hidden="true">
                    <svg className="icon">
                      <use href={`#${item.icon}`} />
                    </svg>
                  </span>
                  <span className="consultation-category-label">
                    <strong>{item.label}</strong>
                    {item.hint && <span className="consultation-category-hint">{item.hint}</span>}
                    <small>
                      {item.items.length
                        ? `${item.items.length} ${item.items.length === 1 ? 'archivo o enlace' : 'archivos o enlaces'}`
                        : 'Sin archivos'}
                    </small>
                  </span>
                  <svg className="icon consultation-category-arrow" aria-hidden="true">
                    <use href="#i-chevron-right" />
                  </svg>
                </button>
              ))}
            </div>
          )}
          {(category === 'previous-studies' || category === 'consultation-studies') &&
            activeStudyGroups.length > 0 && (
              <fieldset className="appointment-study-picker" disabled={action !== null}>
                <legend>{activeCategory?.label}</legend>
                <div className="appointment-study-options consultation-study-list">
                  {activeStudyGroups.map(group => (
                    <div key={group.id} className="consultation-study-item">
                      <div className="consultation-study-head">
                        <p className="consultation-study-title">{group.title}</p>
                        {group.study && (
                          <button
                            type="button"
                            className="button ghost button-sm consultation-study-open"
                            disabled={action !== null}
                            onClick={() => {
                              const target = group.study!;
                              close();
                              showStudyInLibrary(target);
                              requestAnimationFrame(() =>
                                document.getElementById('library-title')?.focus()
                              );
                            }}
                          >
                            Ver en biblioteca
                          </button>
                        )}
                      </div>
                      <div className="consultation-study-controls">
                        {group.attachment &&
                          renderSourceControl(
                            group.attachment,
                            group.attachment.study.attachmentMime ? 'Imagen' : 'PDF'
                          )}
                        {group.viewer && renderSourceControl(group.viewer, 'Enlace al visor')}
                      </div>
                    </div>
                  ))}
                </div>
              </fieldset>
            )}
          {(category === 'orders' || category === 'prescriptions') && (
            <fieldset className="appointment-study-picker" disabled={action !== null}>
              <legend>{activeCategory?.label}</legend>
              <div className="appointment-study-options">
                {turnSources
                  .filter(source =>
                    category === 'orders'
                      ? source.attachment.category === 'order'
                      : source.attachment.category === 'prescription'
                  )
                  .map(source => (
                    <div key={source.key} className="consultation-source">
                      <label>
                        <input
                          type="checkbox"
                          data-source={source.kind}
                          checked={selected.has(source.key)}
                          onChange={event => toggleSource(source.key, event.currentTarget.checked)}
                        />
                        <span>{source.title}</span>
                      </label>
                    </div>
                  ))}
              </div>
            </fieldset>
          )}
          {prepared && (
            <div>
              <p className="appointment-note">
                {canShare
                  ? 'Elegí WhatsApp o tu app de correo en el menú para compartir.'
                  : prepared.files.length
                    ? 'Este navegador no permite compartir estos archivos. Descargalos por separado para adjuntarlos en WhatsApp o en un correo.'
                    : 'Este navegador no permite compartir los enlaces desde acá. Podés descargarlos en el ZIP.'}
              </p>
              {prepared.files.length > 0 && (
                <div
                  className="share-links"
                  role="group"
                  aria-label="Descargar archivos individuales"
                >
                  {prepared.files.map(file => (
                    <button
                      key={file.name}
                      type="button"
                      className="button secondary button-sm button-multiline"
                      disabled={action !== null}
                      onClick={() =>
                        void run('file', async () => {
                          if (await verifyReady(prepared.token)) downloadBlob(file, file.name);
                        })
                      }
                    >
                      Descargar {file.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        {category && (
          <footer className="dialog-actions">
            <p ref={status} className="appointment-note" role="status" tabIndex={-1}>
              {action === 'zip'
                ? 'Verificando los archivos y preparando el ZIP…'
                : action === 'prepare'
                  ? 'Verificando los archivos para compartir…'
                  : prepared
                    ? 'Preparación lista.'
                    : `${selected.size} ${selected.size === 1 ? 'fuente seleccionada' : 'fuentes seleccionadas'}`}
            </p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="button secondary" onClick={close}>
              Cerrar
            </button>
            <button
              type="submit"
              className="button secondary"
              disabled={action !== null || !selected.size}
            >
              Descargar ZIP
            </button>
            {prepared ? (
              canShare && (
                <button
                  type="button"
                  className="button primary"
                  disabled={action !== null}
                  onClick={() => void share()}
                >
                  {prepared.files.length ? 'Compartir archivos' : 'Compartir enlaces'}
                </button>
              )
            ) : (
              <button
                type="button"
                className="button primary"
                disabled={action !== null || !selected.size}
                onClick={() => void prepare('prepare')}
              >
                Preparar para compartir
              </button>
            )}
          </footer>
        )}
      </form>
    </dialog>
  );
}
