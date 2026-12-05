import {useEffect, useRef, useState} from 'preact/hooks';
import {driveAuth, DriveConflictError, DriveError, DriveSessionError} from '@data';
import {readVerifiedStudyAttachment, StudyAttachmentFormatError} from '@data/verified-study-attachment';
import {formatStudyDate, hasStudyAttachment, reportUrl, studyAttachmentName} from '@domain/library';
import type {Study} from '@domain/models';
import {isLocalDemo, isSourceUnavailable, markSourceUnavailable, offline, operations, studies, visibleAppointments} from '../state/store';
import {useBackdropDismiss} from '../utils/dialogBackdrop';
import {useFocusTrap} from '../utils/focusTrap';
import {DocumentViewerDialog} from './DocumentViewerDialog';

interface StudyDetailDialogProps {
    study: Study;
    returnFocus: HTMLButtonElement | null;
    onClose: () => void;
    onEdit: (study: Study) => void;
    onDelete: (study: Study) => void;
    onPrint?: (study: Study) => void;
}

export function StudyDetailDialog({study, returnFocus, onClose, onEdit, onDelete, onPrint}: StudyDetailDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const activeRef = useRef(true);
    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState('');
    const [viewerOpen, setViewerOpen] = useState(false);
    const hasAttachment = hasStudyAttachment(study);
    const attachmentAvailable = Boolean(hasAttachment && study.driveFileId && !isSourceUnavailable(study.driveFileId));
    const viewerAvailable = study.viewer && !isSourceUnavailable(study.viewer);
    const canDownload = attachmentAvailable && !study.pendingAttachment && !study.syncStatus && !isLocalDemo.value && !offline.value;
    const canPrint = Boolean(onPrint && canDownload);
    const copies = [
        {
            label: 'Informe',
            hasSource: hasAttachment || study.pendingAttachment,
            printed: study.printed?.report,
            status: 'Impreso',
        },
        {label: 'Imagen', hasSource: Boolean(study.viewer), printed: study.printed?.image, status: 'Impresa'},
    ].filter(({hasSource, printed}) => hasSource || printed);
    const operation = operations.value.find(item => item.id === study.operationId);
    const sourceAppointment = study.sourceAppointmentId
        ? visibleAppointments.value.find(item => item.id === study.sourceAppointmentId)
        : undefined;
    const archive = studies.value;
    const documentIds = study.documentIds ?? [];
    const syncMessage = study.syncStatus === 'conflict' ? 'Requiere revisión'
        : study.syncStatus === 'failed' ? 'No se puede sincronizar' : 'Pendiente de sincronización';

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
            if (!activeRef.current || await driveAuth.getAccessToken() !== token) return;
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
    useFocusTrap(dialog);
    const backdropDismiss = useBackdropDismiss(close);

    return (
        <>
        <dialog ref={dialog} className="dialog study-detail-dialog" aria-labelledby="study-detail-title"
                {...backdropDismiss}
                onCancel={event => {
                    event.preventDefault();
                    close();
                }}>
            <div className="dialog-heading">
                <div>
                    <p className="eyebrow">Biblioteca</p>
                    <h2 id="study-detail-title">{study.title}</h2>
                    {study.syncStatus && <p>{syncMessage}</p>}
                </div>
                <button className="icon-button" type="button" aria-label="Cerrar" onClick={close}>
                    <svg className="icon" aria-hidden="true">
                        <use href="#i-close"/>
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
                {study.specialty && <div>
                    <dt>Especialidad</dt>
                    <dd>{study.specialty}</dd>
                </div>}
                {study.doctor && <div>
                    <dt>Profesional</dt>
                    <dd>{study.doctor}</dd>
                </div>}
                {study.portal && <div>
                    <dt>Institución</dt>
                    <dd>{study.portal}</dd>
                </div>}
                {operation && <div>
                    <dt>Operación</dt>
                    <dd>{operation.name}</dd>
                </div>}
                {sourceAppointment && <div>
                    <dt>Orden de origen</dt>
                    <dd>
                        {sourceAppointment.professional || 'Consulta médica'} ({formatStudyDate(sourceAppointment.date)})
                    </dd>
                </div>}
            </dl>
            <section className="study-detail-section" aria-labelledby="study-detail-sources">
                <h3 id="study-detail-sources">Archivos y enlaces</h3>
                <ul>
                    <li>{attachmentAvailable ? (
                        <a href={reportUrl(study.driveFileId)} target="_blank" rel="noopener noreferrer">
                            {studyAttachmentName(study)}
                        </a>
                    ) : study.pendingAttachment ? 'Adjunto pendiente de sincronización'
                        : hasAttachment ? 'Archivo adjunto no disponible' : 'Sin archivo adjunto'}</li>
                    <li>{viewerAvailable ?
                        <a href={study.viewer} target="_blank" rel="noopener noreferrer">Abrir visor</a>
                        : study.viewer ? 'Visor no disponible' : 'Sin enlace al visor'}</li>
                </ul>
            </section>
            {study.biomarkers && study.biomarkers.length > 0 && (
                <section className="study-detail-section" aria-labelledby="study-detail-biomarkers">
                    <h3 id="study-detail-biomarkers">Resultados de laboratorio</h3>
                    <ul className="study-detail-biomarkers">
                        {study.biomarkers.map((item, index) => (
                            <li key={`${item.indicator}-${index}`}>
                                <strong>{item.indicator}:</strong> {item.value.toLocaleString('es-AR', {maximumFractionDigits: 4})}{item.unit ? ` ${item.unit}` : ''}
                                {item.reference ? ` (Ref: ${item.reference})` : ''}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {documentIds.length > 0 && (
                <section className="study-detail-section" aria-labelledby="study-detail-related">
                    <h3 id="study-detail-related">Estudios relacionados</h3>
                    <ul>
                        {documentIds.map(id => {
                            const document = archive.find(item => item.id === id);
                            return <li key={id}>{document && hasStudyAttachment(document) && document.driveFileId &&
                            !isSourceUnavailable(document.driveFileId) ? (
                                <a href={reportUrl(document.driveFileId)} target="_blank"
                                   rel="noopener noreferrer">{document.title}</a>
                            ) : document?.title ?? 'Documento asociado no disponible'}</li>;
                        })}
                    </ul>
                </section>
            )}
            {copies.length > 0 && (
                <section className="study-detail-section" aria-labelledby="study-detail-copies">
                    <h3 id="study-detail-copies">Copias impresas</h3>
                    <ul className="study-detail-copy-list">
                        {copies.map(({label, printed, status}) => (
                            <li key={label}>
                                <span>{label}</span>
                                <span className="status-pill" data-tone={printed ? 'success' : 'neutral'}>
                                    {printed && <svg className="icon" aria-hidden="true">
                                        <use href="#i-check"/>
                                    </svg>}
                                    {printed ? status : 'Sin registro'}
                                </span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {downloadError && <p className="form-error" role="alert">{downloadError}</p>}
            <div className="dialog-actions">
                <button className="button danger" type="button" disabled={Boolean(study.syncStatus) || downloading}
                        onClick={() => {
                            close();
                            onDelete(study);
                        }}>Eliminar
                </button>
                {canDownload && (
                    <button className="button secondary" type="button" disabled={downloading}
                            onClick={() => setViewerOpen(true)}>
                        <svg className="icon" aria-hidden="true">
                            <use href="#i-eye"/>
                        </svg>
                        Ver documento
                    </button>
                )}
                {canDownload && (
                    <button className="button secondary" type="button" disabled={downloading}
                            onClick={() => void handleDownload()}>
                        <svg className="icon" aria-hidden="true">
                            <use href="#i-download"/>
                        </svg>
                        {downloading ? 'Descargando…' : 'Descargar copia'}
                    </button>
                )}
                {canPrint && (
                    <button className="button secondary" type="button" disabled={downloading}
                            onClick={() => {
                                close();
                                onPrint?.(study);
                            }}>
                        <svg className="icon" aria-hidden="true">
                            <use href="#i-print"/>
                        </svg>
                        Imprimir
                    </button>
                )}
                <button className="button primary" type="button" disabled={Boolean(study.syncStatus) || downloading}
                        onClick={() => {
                            close();
                            onEdit(study);
                        }}>Editar
                </button>
            </div>
        </dialog>
        {viewerOpen && <DocumentViewerDialog study={study} onClose={() => setViewerOpen(false)} onPrint={onPrint ? item => {
            close();
            onPrint(item);
        } : undefined}/>}
        </>
    );
}
