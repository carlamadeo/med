import {useEffect, useRef, useState} from 'preact/hooks';
import {driveAuth, DriveConflictError, DriveError, DriveSessionError} from '@data';
import {readVerifiedStudyAttachment, StudyAttachmentFormatError} from '@data/verified-study-attachment';
import {reportUrl, studyAttachmentName} from '@domain/library';
import type {Study} from '@domain/models';
import {markSourceUnavailable} from '../state/store';
import {useFocusTrap} from '../utils/focusTrap';
import {DocumentPreviewPane} from './DocumentPreviewPane';

interface DocumentViewerDialogProps {
    study: Study;
    onClose: () => void;
    onPrint?: (study: Study) => void;
}

export function DocumentViewerDialog({study, onClose, onPrint}: DocumentViewerDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [file, setFile] = useState<File | null>(null);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useFocusTrap(dialog);

    useEffect(() => {
        const element = dialog.current;
        const trigger = document.activeElement;
        element?.showModal();
        return () => {
            element?.close();
            if (trigger instanceof HTMLElement) trigger.focus();
        };
    }, []);

    useEffect(() => driveAuth.onAuthChange(signedIn => {
        if (!signedIn) onClose();
    }), [onClose]);

    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setFile(null);
        setError('');

        async function load() {
            if (!navigator.onLine) {
                setError('Conectate a internet para ver el documento.');
                return;
            }
            try {
                const token = await driveAuth.getAccessToken();
                signal.throwIfAborted();
                const verified = await readVerifiedStudyAttachment(study, token);
                if (signal.aborted || await driveAuth.getAccessToken() !== token) return;
                setFile(verified);
            } catch (err) {
                if (signal.aborted) return;
                if (err instanceof DriveConflictError) {
                    setError('El archivo cambió en Drive. Actualizá la biblioteca antes de abrirlo.');
                } else if (err instanceof StudyAttachmentFormatError || err instanceof DriveSessionError) {
                    setError(err.message);
                } else {
                    if (study.driveFileId && err instanceof DriveError && err.status === 404) {
                        markSourceUnavailable(study.driveFileId);
                    }
                    setError('No se pudo cargar el documento. Revisá la conexión y volvé a intentar.');
                }
            }
        }

        void load();
        return () => controller.abort();
    }, [study, attempt]);

    function download() {
        if (!file) return;
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = studyAttachmentName(study);
        document.body.append(link);
        try {
            link.click();
        } finally {
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    }

    return (
        <dialog ref={dialog} className="dialog document-viewer-dialog" aria-labelledby="document-viewer-title"
                onCancel={event => {
                    event.preventDefault();
                    onClose();
                }}>
            <div className="dialog-heading">
                <div>
                    <p className="eyebrow">Visor de documento</p>
                    <h2 id="document-viewer-title">{study.title}</h2>
                    <p>{studyAttachmentName(study)}</p>
                </div>
                <button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}>
                    <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                </button>
            </div>
            <div className="document-viewer-body">
                {error ? (
                    <div className="document-viewer-error">
                        <p className="form-error" role="alert">{error}</p>
                        <button type="button" className="button secondary"
                                onClick={() => setAttempt(value => value + 1)}>
                            Reintentar
                        </button>
                    </div>
                ) : !file ? (
                    <p className="doc-preview-loading" role="status">Cargando documento desde Drive…</p>
                ) : (
                    <DocumentPreviewPane file={file} title={study.title}/>
                )}
            </div>
            <div className="dialog-actions">
                {study.driveFileId && (
                    <a className="button quiet" href={reportUrl(study.driveFileId)} target="_blank"
                       rel="noopener noreferrer">
                        Abrir en Drive
                    </a>
                )}
                {file && (
                    <button type="button" className="button secondary" onClick={download}>
                        <svg className="icon" aria-hidden="true"><use href="#i-download"/></svg>
                        Descargar informe
                    </button>
                )}
                {onPrint && file && (
                    <button type="button" className="button secondary" onClick={() => {
                        onClose();
                        onPrint(study);
                    }}>
                        <svg className="icon" aria-hidden="true"><use href="#i-print"/></svg>
                        Imprimir
                    </button>
                )}
                <button type="button" className="button primary" onClick={onClose}>Cerrar</button>
            </div>
        </dialog>
    );
}
