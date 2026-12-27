import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { driveAuth, DriveConflictError, DriveError, DriveSessionError } from '@data';
import {
  readVerifiedStudyAttachment,
  StudyAttachmentFormatError,
} from '@data/verified-study-attachment';
import { formatStudyDate, hasStudyAttachment, studyAttachmentName } from '@domain/library';
import type { Study } from '@domain/models';
import { biomarkerSeries } from '@domain/health-tracking';
import {
  isLocalDemo,
  isSourceUnavailable,
  markSourceUnavailable,
  offline,
  operations,
  visibleAppointments,
  visibleStudies,
} from '../state/store';
import { useBackdropDismiss } from '../utils/dialogBackdrop';
import { useFocusTrap } from '../utils/focusTrap';
import { labCategory } from '../utils/labCategory';
import { DocumentViewerDialog } from './DocumentViewerDialog';
import { LabSeriesDetail, labNumber } from './LabSeriesDetail';
import './study-detail.css';

interface StudyDetailDialogProps {
  study: Study;
  returnFocus: HTMLButtonElement | null;
  onClose: () => void;
  onEdit: (study: Study) => void;
  onDelete: (study: Study) => void;
  onPrint?: (study: Study) => void;
}

export function StudyDetailDialog({
  study: initialStudy,
  returnFocus,
  onClose,
  onEdit,
  onDelete,
  onPrint,
}: StudyDetailDialogProps) {
  const [reportId, setReportId] = useState<string | null>(null);
  const records = visibleStudies.value;
  const study = records.find(item => item.id === reportId) ?? initialStudy;
  const [page, setPage] = useState<'detail' | 'results'>('detail');
  const [seriesKey, setSeriesKey] = useState<string | null>(null);
  const [focusResults, setFocusResults] = useState(false);
  const resultsTrigger = useRef<HTMLButtonElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const allSeries = useMemo(
    () =>
      seriesKey
        ? biomarkerSeries(
            records.some(item => item.id === study.id) ? records : [...records, study]
          )
        : [],
    [records, study, seriesKey]
  );
  const localSeries = useMemo(
    () => (page === 'results' ? biomarkerSeries([study]) : []),
    [page, study]
  );
  const selectedSeries = allSeries.find(item => item.key === seriesKey);
  const groups = new Map<string, typeof localSeries>();
  for (const item of localSeries) {
    const group = groups.get(labCategory(item.indicator)) ?? [];
    group.push(item);
    groups.set(labCategory(item.indicator), group);
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const activeRef = useRef(true);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [viewerOpen, setViewerOpen] = useState(false);
  const hasAttachment = hasStudyAttachment(study);
  const attachmentAvailable = Boolean(
    hasAttachment && study.driveFileId && !isSourceUnavailable(study.driveFileId)
  );
  const viewerAvailable = study.viewer && !isSourceUnavailable(study.viewer);
  const canDownload =
    attachmentAvailable &&
    !study.pendingAttachment &&
    !study.syncStatus &&
    !isLocalDemo.value &&
    !offline.value;
  const canPrint = Boolean(onPrint && canDownload);
  const copies = [
    {
      label: 'Informe',
      hasSource: hasAttachment || study.pendingAttachment,
      printed: study.printed?.report,
      status: 'Impreso',
    },
    {
      label: 'Imagen',
      hasSource: Boolean(study.viewer),
      printed: study.printed?.image,
      status: 'Impresa',
    },
  ].filter(({ hasSource, printed }) => hasSource || printed);
  const operation = operations.value.find(item => item.id === study.operationId);
  const sourceAppointment = study.sourceAppointmentId
    ? visibleAppointments.value.find(item => item.id === study.sourceAppointmentId)
    : undefined;
  const syncMessage =
    study.syncStatus === 'conflict'
      ? 'Requiere revisión'
      : study.syncStatus === 'failed'
        ? 'No se puede sincronizar'
        : 'Pendiente de sincronización';

  function close() {
    activeRef.current = false;
    dialog.current?.close();
    returnFocus?.focus();
    onClose();
  }

  async function handleDownload() {
    if (downloading || !canDownload) return;
    setDownloading(true);
    setDownloadError('');
    try {
      const token = await driveAuth.getAccessToken();
      const file = await readVerifiedStudyAttachment(study, token);
      if (!activeRef.current || (await driveAuth.getAccessToken()) !== token) return;
      const filename = studyAttachmentName(study);
      const url = URL.createObjectURL(file);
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
    } catch (err) {
      if (!activeRef.current) return;
      if (err instanceof DriveConflictError) {
        setDownloadError('El archivo cambió en Drive. Actualizá la biblioteca antes de descargar.');
      } else if (err instanceof StudyAttachmentFormatError || err instanceof DriveSessionError) {
        setDownloadError(err.message);
      } else {
        if (study.driveFileId && err instanceof DriveError && err.status === 404) {
          markSourceUnavailable(study.driveFileId);
        }
        setDownloadError('No se pudo descargar el archivo. Revisá la conexión y volvé a intentar.');
      }
    } finally {
      if (activeRef.current) setDownloading(false);
    }
  }

  useEffect(() => {
    activeRef.current = true;
    const element = dialog.current;
    element?.showModal();
    return () => {
      activeRef.current = false;
      if (element?.open) {
        element.close();
        returnFocus?.focus();
      }
    };
  }, [returnFocus]);
  useEffect(() => {
    if (page === 'results') resultsHeading.current?.focus();
    else if (focusResults) {
      resultsTrigger.current?.focus();
      setFocusResults(false);
    }
  }, [page, focusResults]);
  useFocusTrap(dialog);
  const backdropDismiss = useBackdropDismiss(close);

  return (
    <>
      <dialog
        ref={dialog}
        className="dialog study-detail-dialog"
        aria-labelledby="study-detail-title"
        {...backdropDismiss}
        onCancel={event => {
          event.preventDefault();
          close();
        }}
      >
        {page === 'results' ? (
          <>
            <div className="study-results-header">
              <div className="study-results-actions">
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => {
                    setPage('detail');
                    setFocusResults(true);
                  }}
                >
                  Volver a la ficha
                </button>
                {attachmentAvailable && (
                  <button
                    className="button secondary"
                    type="button"
                    onClick={() => setViewerOpen(true)}
                  >
                    Abrir informe
                  </button>
                )}
              </div>
              <div className="study-results-intro">
                <h2 id="study-detail-title" ref={resultsHeading} tabIndex={-1}>
                  Resultados de laboratorio
                </h2>
                <p className="study-results-subtitle">
                  {study.title} · {formatStudyDate(study.date)}
                </p>
                <p className="study-detail-note">
                  Los resultados se extraen automáticamente del informe. Consultá el original para
                  verificar los valores.
                </p>
              </div>
            </div>
            {[...groups].map(([category, items]) => (
              <section className="study-results-group" key={category}>
                <h3>{category}</h3>
                <ul>
                  {items.flatMap(item =>
                    item.points.map((point, index) => (
                      <li key={`${item.key}-${index}`}>
                        <div>
                          <strong>{point.original.indicator}</strong>
                          <span>
                            {labNumber(point.original.value)} {point.original.unit}
                          </span>
                          <small>Referencia · {point.original.reference || 'Sin referencia'}</small>
                        </div>
                        <button
                          className="button secondary button-sm"
                          type="button"
                          onClick={() => setSeriesKey(item.key)}
                        >
                          Ver evolución
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </section>
            ))}
          </>
        ) : (
          <>
            <div className="dialog-heading">
              <div>
                <p className="eyebrow">Biblioteca</p>
                <h2 id="study-detail-title">{study.title}</h2>
                {study.syncStatus && <p>{syncMessage}</p>}
              </div>
              <button className="icon-button" type="button" aria-label="Cerrar" onClick={close}>
                <svg className="icon" aria-hidden="true">
                  <use href="#i-close" />
                </svg>
              </button>
            </div>
            <dl className="study-detail-fields">
              <div>
                <dt>Fecha del estudio</dt>
                <dd>
                  <time dateTime={study.date}>{formatStudyDate(study.date)}</time>
                </dd>
              </div>
              <div>
                <dt>Tipos de estudio</dt>
                <dd>{study.types.join(', ') || 'Sin tipo'}</dd>
              </div>
              {study.specialty && (
                <div>
                  <dt>Especialidad</dt>
                  <dd>{study.specialty}</dd>
                </div>
              )}
              {study.doctor && (
                <div>
                  <dt>Profesional</dt>
                  <dd>{study.doctor}</dd>
                </div>
              )}
              {study.portal && (
                <div>
                  <dt>Institución</dt>
                  <dd>{study.portal}</dd>
                </div>
              )}
              {operation && (
                <div>
                  <dt>Operación</dt>
                  <dd>{operation.name}</dd>
                </div>
              )}
              {sourceAppointment && (
                <div>
                  <dt>Orden de origen</dt>
                  <dd>
                    {sourceAppointment.professional || 'Consulta médica'} (
                    {formatStudyDate(sourceAppointment.date)})
                  </dd>
                </div>
              )}
            </dl>
            {reportId && (
              <button className="button secondary" type="button" onClick={() => setReportId(null)}>
                Volver al estudio anterior
              </button>
            )}
            <section
              className="study-detail-section study-detail-links"
              aria-label="Archivos y enlaces"
            >
              {attachmentAvailable ? (
                <button
                  className="button primary"
                  type="button"
                  onClick={() => setViewerOpen(true)}
                >
                  Abrir informe
                </button>
              ) : study.pendingAttachment ? (
                <p>Adjunto pendiente de sincronización</p>
              ) : hasAttachment ? (
                <p>Archivo adjunto no disponible</p>
              ) : (
                <p>Sin archivo adjunto</p>
              )}
              {viewerAvailable ? (
                <a
                  className="button secondary"
                  href={study.viewer}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir imágenes
                </a>
              ) : study.viewer ? (
                <p>Visor no disponible</p>
              ) : null}
              {!!study.biomarkers?.length && (
                <button
                  ref={resultsTrigger}
                  className="button secondary"
                  type="button"
                  onClick={() => setPage('results')}
                >
                  Ver resultados de laboratorio
                </button>
              )}
            </section>
            {copies.length > 0 && (
              <section className="study-detail-section" aria-labelledby="study-detail-copies">
                <h3 id="study-detail-copies">Copias impresas</h3>
                <ul className="study-detail-copy-list">
                  {copies.map(({ label, printed, status }) => (
                    <li key={label}>
                      <span>{label}</span>
                      <span className="status-pill" data-tone={printed ? 'success' : 'neutral'}>
                        {printed && (
                          <svg className="icon" aria-hidden="true">
                            <use href="#i-check" />
                          </svg>
                        )}
                        {printed ? status : 'Sin registro'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {downloadError && (
              <p className="form-error" role="alert">
                {downloadError}
              </p>
            )}
            <div className="dialog-actions">
              <button
                className="button danger"
                type="button"
                disabled={Boolean(study.syncStatus) || downloading}
                onClick={() => {
                  close();
                  onDelete(study);
                }}
              >
                Eliminar
              </button>
              {canDownload && (
                <button
                  className="button secondary"
                  type="button"
                  disabled={downloading}
                  onClick={() => void handleDownload()}
                >
                  <svg className="icon" aria-hidden="true">
                    <use href="#i-download" />
                  </svg>
                  {downloading ? 'Descargando…' : 'Descargar informe'}
                </button>
              )}
              {canPrint && (
                <button
                  className="button secondary"
                  type="button"
                  disabled={downloading}
                  onClick={() => {
                    close();
                    onPrint?.(study);
                  }}
                >
                  <svg className="icon" aria-hidden="true">
                    <use href="#i-print" />
                  </svg>
                  Imprimir
                </button>
              )}
              <button
                className="button primary"
                type="button"
                disabled={Boolean(study.syncStatus) || downloading}
                onClick={() => {
                  close();
                  onEdit(study);
                }}
              >
                Editar
              </button>
            </div>
          </>
        )}
      </dialog>
      {selectedSeries && (
        <LabSeriesDetail
          series={selectedSeries}
          onClose={() => setSeriesKey(null)}
          onReport={id => {
            setSeriesKey(null);
            if (id !== initialStudy.id) setReportId(id);
            else setReportId(null);
            setPage('detail');
          }}
          onEdit={id => {
            const target =
              records.find(item => item.id === id) ??
              (id === initialStudy.id ? initialStudy : undefined);
            if (target) {
              close();
              onEdit(target);
            }
          }}
        />
      )}
      {viewerOpen && (
        <DocumentViewerDialog
          study={study}
          onClose={() => setViewerOpen(false)}
          onPrint={
            onPrint
              ? item => {
                  close();
                  onPrint(item);
                }
              : undefined
          }
        />
      )}
    </>
  );
}
