import {useEffect, useRef, useState} from 'preact/hooks';
import {formatStudyDate, hasStudyAttachment, studyAttachmentName} from '@domain/library';
import type {Study} from '@domain/models';
import {
    sharingStudyId,
    sharingStudyIds,
    shareSelection,
    studies,
    setSharingStudyId,
    setSharingStudyIds,
    setShareSelection,
    markSourceUnavailable,
    isSourceUnavailable,
} from '../state/store';
import {deduplicateFilename} from '../utils/filename';
import {useFocusTrap} from '../utils/focusTrap';
import {driveAuth, DriveConflictError, DriveError, DriveSessionError} from '@data';
import {readVerifiedStudyAttachment, StudyAttachmentFormatError} from '@data/verified-study-attachment';

interface ShareDialogProps {
    onReconnect: () => void;
    onPrint?: (study: Study) => void;
    error: string | null;
    busy: boolean;
    sessionLost: boolean;
}

interface ViewerLink {
    title: string;
    url: string;
}

type AttachmentPreparation = {key: string; files: File[]} | {key: string; error: string};

function sanitizeFilename(name: string): string {
    // Remove invalid filename characters
    let result = name.replace(/[<>:"\\|?*]/g, '_');
    result = result.replace(/\//g, '_');
    // Remove control characters (0x00-0x1F)
    result = result.split('').filter((ch) => ch.charCodeAt(0) > 0x1F).join('');
    return result.trim();
}

function defaultShareFilename(study: Study, fallback: string): string {
    return sanitizeFilename(studyAttachmentName(study)) || fallback;
}

function renameStudyAttachment(file: File, basename: string, usedLowerNames: Set<string>): File {
    const extension = file.type === 'image/jpeg' ? '.jpg' : file.type === 'image/png' ? '.png' : '.pdf';
    const normalized = basename.toLowerCase();
    const hasExtension = normalized.endsWith(extension) || (extension === '.jpg' && normalized.endsWith('.jpeg'));
    const targetName = hasExtension ? basename : `${basename}${extension}`;
    const finalName = deduplicateFilename(targetName, usedLowerNames);
    return new File([file], finalName, {type: file.type});
}

function formatViewerLinksText(links: readonly ViewerLink[]): string {
    if (links.length === 0) return '';
    if (links.length === 1) return links[0]!.url;
    return links.map((link) => `${link.title}: ${link.url}`).join('\n');
}

function buildShareData(files: File[], links: ViewerLink[]): ShareData {
    const data: ShareData = files.length ? {files} : {};
    if (links.length === 1) data.url = links[0]!.url;
    else if (links.length > 1) data.text = formatViewerLinksText(links);
    return data;
}

function canShareData(data: ShareData): boolean {
    if (typeof navigator.share !== 'function') return false;
    if (typeof navigator.canShare !== 'function') return !data.files?.length;
    return navigator.canShare(data);
}

function prefersCombinedShare(): boolean {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

export function ShareDialog({onReconnect, onPrint, error, busy, sessionLost}: ShareDialogProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const warningRef = useRef<HTMLParagraphElement>(null);
    const activeIds = sharingStudyIds.value.length > 0
        ? sharingStudyIds.value
        : (sharingStudyId.value ? [sharingStudyId.value] : []);
    const activeKey = activeIds.join(',');
    const isMulti = activeIds.length > 1;
    const isOpen = activeIds.length > 0;
    const selection = shareSelection.value;

    const [previewItems, setPreviewItems] = useState<Study[]>([]);
    const [includeAttachment, setIncludeAttachment] = useState(false);
    const [includeViewer, setIncludeViewer] = useState(false);
    const [multiAttachments, setMultiAttachments] = useState<string[]>([]);
    const [multiViewers, setMultiViewers] = useState<string[]>([]);
    const [filename, setFilename] = useState('');
    const [filenameError, setFilenameError] = useState('');
    const [prepared, setPrepared] = useState<AttachmentPreparation | null>(null);
    const [retry, setRetry] = useState(0);
    const [sharing, setSharing] = useState(false);
    const [copyFailed, setCopyFailed] = useState(false);
    const [resumeFilesShare, setResumeFilesShare] = useState(false);
    const generation = useRef(0);
    const sharingGeneration = useRef<number | null>(null);

    const study = !isMulti ? previewItems[0] : undefined;

    useFocusTrap(dialogRef, isOpen);

    useEffect(() => driveAuth.onAuthChange((signedIn: boolean) => {
        if (!signedIn) {
            generation.current += 1;
            setPrepared(null);
            setSharing(false);
            setSharingStudyId(null);
            setSharingStudyIds([]);
            setShareSelection(null);
        }
    }), []);

    useEffect(() => {
        const element = dialogRef.current;
        if (!element) return;
        generation.current += 1;
        setPrepared(null);
        setSharing(false);
        if (activeIds.length > 0) {
            const archive = studies.peek();
            const items = activeIds
                .map((studyId) => archive.find((item) => item.id === studyId))
                .filter((item): item is Study => item !== undefined);
            setPreviewItems(items);
            setFilenameError('');

            if (activeIds.length === 1) {
                setMultiAttachments([]);
                setMultiViewers([]);
                const s = items[0];
                if (s) {
                    const attachmentAvailable = hasStudyAttachment(s) && !s.pendingAttachment;
                    const viewerAvailable = Boolean(s.viewer);
                    setIncludeAttachment(attachmentAvailable);
                    setIncludeViewer(viewerAvailable && !attachmentAvailable);
                    const baseName = defaultShareFilename(s, 'estudio');
                    setFilename(baseName);
                    setShareSelection({
                        includeAttachment: attachmentAvailable,
                        includeViewer: viewerAvailable && !attachmentAvailable,
                        filename: baseName,
                    });
                }
            } else {
                setIncludeAttachment(false);
                setIncludeViewer(false);
                setFilename('');
                const defaultAttachments: string[] = [];
                const defaultViewers: string[] = [];
                for (const item of items) {
                    const attachmentAvailable = hasStudyAttachment(item) && !item.pendingAttachment;
                    const viewerAvailable = Boolean(item.viewer);
                    if (attachmentAvailable) {
                        defaultAttachments.push(item.id);
                    } else if (viewerAvailable) {
                        defaultViewers.push(item.id);
                    }
                }
                setMultiAttachments(defaultAttachments);
                setMultiViewers(defaultViewers);
            }

            if (!element.open) element.showModal();
            if (bodyRef.current) bodyRef.current.scrollTop = 0;
            titleRef.current?.focus();
        } else {
            setPreviewItems([]);
            if (element.open) element.close();
        }
    }, [activeKey]);

    useEffect(() => {
        if (selection && !isMulti) {
            setIncludeAttachment(selection.includeAttachment);
            setIncludeViewer(selection.includeViewer);
            setFilename(selection.filename);
        }
    }, [selection, isMulti]);

    const attachmentAvailable = Boolean(study && hasStudyAttachment(study) && !study.pendingAttachment);
    const viewerAvailable = Boolean(study?.viewer);
    const selectionReady = previewItems.map(item => item.id).join(',') === activeKey;
    const selectedAttachments = selectionReady
        ? previewItems.filter(item => hasStudyAttachment(item) && !item.pendingAttachment &&
            (isMulti ? multiAttachments.includes(item.id) : includeAttachment))
        : [];
    const viewerLinks: ViewerLink[] = selectionReady
        ? previewItems.filter(item => Boolean(item.viewer) &&
            (isMulti ? multiViewers.includes(item.id) : includeViewer))
            .map(item => ({title: item.title, url: item.viewer}))
        : [];
    const viewerText = formatViewerLinksText(viewerLinks);
    const attachmentKey = JSON.stringify(selectedAttachments.map(item => [item.id, item.driveFileId, item.revision]));
    const currentStudies = studies.value;
    const hasChangedAttachments = (archive: readonly Study[]) => selectedAttachments.some(item => {
        const current = archive.find(entry => entry.id === item.id);
        return !current || current.revision !== item.revision || current.driveFileId !== item.driveFileId;
    });
    const selectionChanged = hasChangedAttachments(currentStudies);
    const canPrepareFiles = typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
    const attachmentResult = prepared?.key === attachmentKey ? prepared : null;
    const preparationError = attachmentResult && 'error' in attachmentResult ? attachmentResult.error : '';
    const preparedFiles = attachmentResult && 'files' in attachmentResult ? attachmentResult.files : null;
    const preparing = selectedAttachments.length > 0 && canPrepareFiles && !preparedFiles &&
        !preparationError && !selectionChanged && !sessionLost;
    const hasSelectedContent = selectedAttachments.length > 0 || viewerLinks.length > 0;
    const canShareSelected = selectedAttachments.length
        ? Boolean(preparedFiles && canShareData({files: preparedFiles}))
        : hasSelectedContent && canShareData(buildShareData([], viewerLinks));
    const combinedSharePreferred = prefersCombinedShare();
    const shareLinksTogether = Boolean(combinedSharePreferred && preparedFiles?.length &&
        viewerLinks.length && canShareData(buildShareData(preparedFiles, viewerLinks)));
    const copyLinksWithFiles = Boolean(selectedAttachments.length && viewerText &&
        (!combinedSharePreferred || (preparedFiles && !shareLinksTogether)));
    const unsupported = hasSelectedContent && !preparing && !preparationError && !selectionChanged &&
        !sessionLost && !canShareSelected;
    const hasShareableContent = previewItems.some(item =>
        (hasStudyAttachment(item) && !item.pendingAttachment) || Boolean(item.viewer));

    // Fetch and verify selected reports before the user taps Share, so the native
    // share API can be invoked from that gesture even for slow Drive downloads.
    useEffect(() => {
        if (!isOpen || !selectedAttachments.length || !canPrepareFiles || sessionLost || selectionChanged) return;
        const controller = new AbortController();
        const currentGeneration = generation.current;
        setPrepared(null);
        const isCurrent = () => !controller.signal.aborted && currentGeneration === generation.current;
        void (async () => {
            let currentTarget: Study | undefined;
            try {
                const token = await driveAuth.getAccessToken();
                if (!isCurrent()) return;
                const files: File[] = [];
                for (const item of selectedAttachments) {
                    currentTarget = item;
                    files.push(await readVerifiedStudyAttachment(item, token, controller.signal));
                    if (!isCurrent()) return;
                }
                if (await driveAuth.getAccessToken() !== token || !isCurrent()) return;
                setPrepared({key: attachmentKey, files});
            } catch (err) {
                if (!isCurrent()) return;
                let errorMessage: string;
                if (err instanceof DriveConflictError) {
                    errorMessage = 'Un archivo seleccionado cambió en Drive. Cerrá el diálogo y actualizá la lista.';
                } else if (err instanceof StudyAttachmentFormatError || err instanceof DriveSessionError) {
                    errorMessage = err.message;
                } else {
                    if (currentTarget?.driveFileId && err instanceof DriveError && err.status === 404) {
                        markSourceUnavailable(currentTarget.driveFileId);
                    }
                    errorMessage = 'No se pudo descargar el archivo. Revisá la conexión y la sesión.';
                }
                setPrepared({key: attachmentKey, error: errorMessage});
            }
        })();
        return () => controller.abort();
    }, [activeKey, attachmentKey, retry, canPrepareFiles, sessionLost, selectionChanged]);

    const handleClose = () => {
        generation.current += 1;
        setPrepared(null);
        setSharing(false);
        dialogRef.current?.close();
        setSharingStudyId(null);
        setSharingStudyIds([]);
        setShareSelection(null);
    };

    const handleCancel = () => {
        handleClose();
    };

    const handleConfirm = async () => {
        const currentGeneration = generation.current;
        if (!isOpen || !hasSelectedContent || selectionChanged || preparing ||
            sharingGeneration.current === currentGeneration) return;
        setFilenameError('');
        if (preparationError) {
            setPrepared(null);
            setRetry(value => value + 1);
            return;
        }
        if (!canShareSelected) return;
        const safeFilename = sanitizeFilename(filename);
        if (!isMulti && selectedAttachments.length && !safeFilename) {
            setFilenameError('Ingresá un nombre para el archivo');
            return;
        }
        const usedLowerNames = new Set<string>();
        const files = (preparedFiles ?? []).map((file, index) =>
            renameStudyAttachment(file, isMulti
                ? defaultShareFilename(selectedAttachments[index]!, 'estudio')
                : safeFilename, usedLowerNames));
        const shareData = buildShareData(files, copyLinksWithFiles ? [] : viewerLinks);
        sharingGeneration.current = currentGeneration;
        setSharing(true);
        try {
            if (copyLinksWithFiles) {
                await shareFilesWithViewerLink(shareData);
            } else {
                await sendShare(shareData);
            }
        } finally {
            if (sharingGeneration.current === currentGeneration) sharingGeneration.current = null;
            if (generation.current === currentGeneration) setSharing(false);
        }
    };

    const sendShare = async (shareData: ShareData, withCopiedLink = false) => {
        const currentGeneration = generation.current;
        if (hasChangedAttachments(studies.peek())) {
            setFilenameError('Un archivo seleccionado cambió en Drive. Cerrá el diálogo y actualizá la lista.');
            return;
        }
        try {
            if (!canShareData(shareData)) {
                throw new Error('El navegador no soporta compartir nativo');
            }
            await navigator.share(shareData);
        } catch (err) {
            if (currentGeneration !== generation.current) return;
            if ((err as Error).name === 'AbortError') {
                // User cancelled the share dialog
            } else if ((err as Error).message.includes('soporta compartir')) {
                setFilenameError('El navegador no permite compartir este contenido.');
            } else if (withCopiedLink && (err as Error).name === 'NotAllowedError') {
                setResumeFilesShare(true);
                setFilenameError('No se pudo abrir el menú. Volvé a tocar Compartir para continuar.');
            } else {
                setFilenameError('No se pudo completar el envío. Probá de nuevo o usá otro método.');
            }
            return;
        }

        if (currentGeneration !== generation.current) return;
        setFilenameError('');
        handleClose();
    };

    const message = error || (selectionChanged
        ? 'Un archivo seleccionado cambió en Drive. Cerrá el diálogo y actualizá la lista.'
        : preparationError || filenameError);

    useEffect(() => {
        setCopyFailed(false);
        setResumeFilesShare(false);
    }, [activeKey, attachmentKey, viewerText]);

    async function copyViewerLink() {
        const currentGeneration = generation.current;
        try {
            await navigator.clipboard.writeText(viewerText);
            if (currentGeneration !== generation.current) return false;
            setFilenameError('');
            setCopyFailed(false);
            return true;
        } catch {
            if (currentGeneration === generation.current) {
                setCopyFailed(true);
                setFilenameError('No se pudo copiar automáticamente. Podés hacerlo manualmente.');
            }
            return false;
        }
    }

    async function shareFilesWithViewerLink(shareData: ShareData) {
        const currentGeneration = generation.current;
        if (!resumeFilesShare) {
            const copied = await copyViewerLink();
            if (currentGeneration !== generation.current) return;
            if (!copied) {
                setResumeFilesShare(true);
                setFilenameError('No se pudo copiar automáticamente. Copiá el enlace manualmente y volvé a tocar Compartir.');
                return;
            }
            if (navigator.userActivation?.isActive === false) {
                setResumeFilesShare(true);
                setFilenameError('El enlace quedó copiado. Volvé a tocar Compartir para continuar.');
                return;
            }
        }
        setResumeFilesShare(false);
        await sendShare(shareData, true);
    }

    useEffect(() => {
        if (isOpen && message) warningRef.current?.focus();
    }, [isOpen, message]);

    return (
        <dialog id="share" ref={dialogRef} className="dialog dialog-with-scroll"
                aria-labelledby="share-title" aria-describedby="share-copy"
                data-busy={String(busy || preparing || sharing)}
                onCancel={(event) => {
                    if (busy) event.preventDefault(); else handleCancel();
                }}>
            <form id="share-form" className="dialog-scroll-layout" onSubmit={(event) => {
                event.preventDefault();
                if (isOpen && !busy && !sessionLost) void handleConfirm();
            }}>
                <div className="dialog-heading">
                    <div>
                        <p className="eyebrow">Biblioteca</p>
                        <h2 id="share-title" tabIndex={-1} ref={titleRef}>{isMulti ? 'Compartir estudios' : 'Compartir estudio'}</h2>
                    </div>
                    <button type="button" className="icon-button" aria-label="Cerrar" disabled={busy}
                            onClick={handleCancel}>
                        <svg className="icon">
                            <use href="#i-close"/>
                        </svg>
                    </button>
                </div>
                <div className="dialog-scroll-body archive-dialog-body" ref={bodyRef}>
                    <p id="share-copy">
                        {isMulti ? `${previewItems.length} estudios seleccionados` : (study ? `«${study.title}»` : '')}
                    </p>
                    <p className="form-error" id="share-error" role="alert" tabIndex={-1} ref={warningRef}
                       hidden={!message}>{message}</p>
                    <button type="button" className="button secondary reconnect" hidden={!sessionLost}
                            onClick={onReconnect}>Reconectar Google Drive
                    </button>
                    <fieldset disabled={busy || sessionLost || sharing}>
                        <legend>Qué compartir</legend>
                        {isMulti ? (
                            <div className="share-options">
                                {previewItems.map((item) => {
                                    const itemAttachmentAvailable = hasStudyAttachment(item) && !item.pendingAttachment;
                                    const itemViewerAvailable = Boolean(item.viewer);
                                    const itemHasContent = itemAttachmentAvailable || itemViewerAvailable;
                                    return (
                                        <div key={item.id} className="share-study-group">
                                            <div className="share-study-heading">
                                                <strong>{item.title}</strong>
                                                <span className="share-study-date">{formatStudyDate(item.date)}</span>
                                            </div>
                                            {itemAttachmentAvailable && (
                                                <label className="share-option-row">
                                                    <input
                                                        type="checkbox"
                                                        data-share-study={item.id}
                                                        data-share-kind="attachment"
                                                        checked={multiAttachments.includes(item.id)}
                                                        onChange={(e) => {
                                                            const checked = e.currentTarget.checked;
                                                            setMultiAttachments((prev) => checked
                                                                ? (prev.includes(item.id) ? prev : [...prev, item.id])
                                                                : prev.filter((value) => value !== item.id));
                                                            setFilenameError('');
                                                        }}
                                                    />
                                                    <svg className="icon" aria-hidden="true">
                                                        <use href="#i-file"/>
                                                    </svg>
                                                    <span>{item.attachmentMime ? 'Imagen del informe' : 'Informe PDF'} ({studyAttachmentName(item)})</span>
                                                </label>
                                            )}
                                            {!itemAttachmentAvailable && item.pendingAttachment && (
                                                <label className="share-option-row share-option-disabled">
                                                    <input type="checkbox" disabled/>
                                                    <svg className="icon" aria-hidden="true">
                                                        <use href="#i-file"/>
                                                    </svg>
                                                    <span>Informe pendiente de sincronización</span>
                                                </label>
                                            )}
                                            {itemViewerAvailable && (
                                                <label className="share-option-row">
                                                    <input
                                                        type="checkbox"
                                                        data-share-study={item.id}
                                                        data-share-kind="viewer"
                                                        checked={multiViewers.includes(item.id)}
                                                        onChange={(e) => {
                                                            const checked = e.currentTarget.checked;
                                                            setMultiViewers((prev) => checked
                                                                ? (prev.includes(item.id) ? prev : [...prev, item.id])
                                                                : prev.filter((value) => value !== item.id));
                                                            setFilenameError('');
                                                        }}
                                                    />
                                                    <svg className="icon" aria-hidden="true">
                                                        <use href="#i-external"/>
                                                    </svg>
                                                    <span>Enlace al visor</span>
                                                </label>
                                            )}
                                            {!itemHasContent && (
                                                <span className="share-doc-hint">Este estudio no tiene archivos ni enlaces para compartir</span>
                                            )}
                                        </div>
                                    );
                                })}
                                {!hasShareableContent && (
                                    <span className="share-doc-hint">Los estudios seleccionados no tienen archivos ni enlaces para compartir</span>
                                )}
                            </div>
                        ) : (
                            <div className="share-options">
                                {study && attachmentAvailable && (
                                    <label className="share-option-row">
                                        <input
                                            type="checkbox"
                                            checked={includeAttachment}
                                            onChange={(e) => {
                                                setIncludeAttachment(e.currentTarget.checked);
                                                setFilenameError('');
                                            }}
                                            disabled={!attachmentAvailable}
                                        />
                                        <svg className="icon" aria-hidden="true">
                                            <use href="#i-file"/>
                                        </svg>
                                        <span>{study.attachmentMime ? 'Imagen del informe' : 'Informe PDF'} ({studyAttachmentName(study)})</span>
                                    </label>
                                )}
                                {!attachmentAvailable && study?.pendingAttachment && (
                                    <label className="share-option-row share-option-disabled">
                                        <input type="checkbox" disabled/>
                                        <svg className="icon" aria-hidden="true">
                                            <use href="#i-file"/>
                                        </svg>
                                        <span>Informe pendiente de sincronización</span>
                                    </label>
                                )}
                                {viewerAvailable && (
                                    <label className="share-option-row">
                                        <input
                                            type="checkbox"
                                            checked={includeViewer}
                                            onChange={(e) => {
                                                setIncludeViewer(e.currentTarget.checked);
                                                setFilenameError('');
                                            }}
                                        />
                                        <svg className="icon" aria-hidden="true">
                                            <use href="#i-external"/>
                                        </svg>
                                        <span>Enlace al visor</span>
                                    </label>
                                )}
                                {!hasShareableContent && (
                                    <span className="share-doc-hint">Este estudio no tiene archivos ni enlaces para compartir</span>
                                )}
                            </div>
                        )}
                    </fieldset>
                    {!isMulti && includeAttachment && <label className="share-filename-field">
                        Nombre del archivo
                        <input
                            type="text"
                            value={filename}
                            onInput={(e) => {
                                setFilename(e.currentTarget.value);
                                setFilenameError('');
                            }}
                            placeholder="ej. 2024-01-15 Ecografía abdominal.pdf"
                            maxLength={120}
                            disabled={busy || sessionLost || sharing}
                        />
                        <p className="hint">El nombre se usará para la copia que compartís.</p>
                    </label>}
                    {preparing && (
                        <p role="status" className="share-prepared-note">
                            {selectedAttachments.length === 1 ? 'Cargando informe…' : 'Cargando informes…'}
                        </p>
                    )}
                    {copyLinksWithFiles && !unsupported && (
                        <p className="share-doc-hint">
                            {viewerLinks.length === 1
                                ? 'Al compartir, el enlace se copia automáticamente. Pegalo en el mensaje de WhatsApp o correo.'
                                : 'Al compartir, los enlaces se copian automáticamente. Pegalos en el mensaje de WhatsApp o correo.'}
                        </p>
                    )}
                    {copyFailed && (
                        <label>
                            {viewerLinks.length === 1 ? 'Enlace al visor' : 'Enlaces a los visores'}
                            <textarea rows={3} readOnly value={viewerText}
                                      onFocus={event => event.currentTarget.select()} />
                        </label>
                    )}
                    {unsupported && (
                        <p className="share-doc-hint">
                            {selectedAttachments.length
                                ? 'Este navegador no permite compartir los informes seleccionados.'
                                : 'Este navegador no permite compartir enlaces desde el menú del sistema.'}
                        </p>
                    )}
                    {!selectedAttachments.length && viewerText && unsupported && (
                        <div className="share-links">
                            <a className="button secondary button-sm button-multiline"
                               href={`https://wa.me/?text=${encodeURIComponent(viewerText)}`} target="_blank"
                               rel="noopener noreferrer">Abrir WhatsApp con enlace</a>
                            <a className="button secondary button-sm button-multiline"
                               href={`mailto:?body=${encodeURIComponent(viewerText)}`}>Abrir correo con enlace</a>
                        </div>
                    )}
                </div>
                <div className="dialog-actions">
                    <button type="button" className="button secondary" disabled={busy}
                            onClick={handleCancel}>Cancelar
                    </button>
                    {onPrint && study && attachmentAvailable && study.driveFileId && !isSourceUnavailable(study.driveFileId) && (
                        <button type="button" className="button secondary"
                                disabled={busy || sessionLost || sharing}
                                onClick={() => {
                                    handleClose();
                                    onPrint(study);
                                }}>
                            <svg className="icon" aria-hidden="true">
                                <use href="#i-print"/>
                            </svg>
                            Imprimir archivo</button>
                    )}
                    <button type="submit" className="button primary" id="share-confirm"
                            disabled={busy || preparing || sharing || sessionLost || selectionChanged || !hasSelectedContent ||
                                (!canShareSelected && !preparationError)}>
                        {preparationError ? 'Reintentar' : 'Compartir'}
                    </button>
                </div>
            </form>
        </dialog>
    );
}
