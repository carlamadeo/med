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

async function downloadStudyAttachment(
    study: Study,
    basename: string,
    token: string,
    usedLowerNames?: Set<string>,
): Promise<File> {
    const file = await readVerifiedStudyAttachment(study, token);
    const extension = file.type === 'image/jpeg' ? '.jpg' : file.type === 'image/png' ? '.png' : '.pdf';
    const normalized = basename.toLowerCase();
    const hasExtension = normalized.endsWith(extension) || (extension === '.jpg' && normalized.endsWith('.jpeg'));
    const targetName = hasExtension ? basename : `${basename}${extension}`;
    const finalName = usedLowerNames ? deduplicateFilename(targetName, usedLowerNames) : targetName;
    return new File([file], finalName, {type: file.type});
}

function formatViewerLinksText(links: readonly ViewerLink[]): string {
    if (links.length === 0) return '';
    if (links.length === 1) return links[0]!.url;
    return links.map((link) => `${link.title}: ${link.url}`).join('\n');
}

function buildShareData(files: File[], links: ViewerLink[]): ShareData {
    const data: ShareData = {};
    if (files.length) data.files = files;
    if (links.length === 1 && !files.length) {
        data.url = links[0]!.url;
    } else if (links.length) {
        // With attachments, send links as message text to avoid a separate URL share item.
        data.text = formatViewerLinksText(links);
    }
    return data;
}

function canShareData(data: ShareData): boolean {
    if (typeof navigator.share !== 'function') return false;
    if (typeof navigator.canShare !== 'function') return !data.files?.length;
    // Some implementations ignore unsupported dictionary members when validating mixed content.
    if (data.files?.length && !navigator.canShare({files: data.files})) return false;
    return navigator.canShare(data);
}

export function ShareDialog({onReconnect, onPrint, error, busy, sessionLost}: ShareDialogProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const warningRef = useRef<HTMLParagraphElement>(null);
    const readyRef = useRef<HTMLParagraphElement>(null);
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
    const [prepared, setPrepared] = useState<ShareData | null>(null);
    const [preparedViewerLinks, setPreparedViewerLinks] = useState<ViewerLink[]>([]);
    const [preparing, setPreparing] = useState(false);
    const [linkCopied, setLinkCopied] = useState(false);
    const [copyFailed, setCopyFailed] = useState(false);
    const [resumeFilesShare, setResumeFilesShare] = useState(false);
    const generation = useRef(0);
    const sharingFilesGeneration = useRef<number | null>(null);

    const study = !isMulti ? previewItems[0] : undefined;

    useFocusTrap(dialogRef, isOpen);

    useEffect(() => driveAuth.onAuthChange((signedIn: boolean) => {
        if (!signedIn) {
            generation.current += 1;
            setPrepared(null);
            setPreparedViewerLinks([]);
            setPreparing(false);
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
        setPreparedViewerLinks([]);
        setPreparing(false);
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
    const hasShareableContent = isMulti
        ? previewItems.some((item) => (hasStudyAttachment(item) && !item.pendingAttachment) || Boolean(item.viewer))
        : Boolean(attachmentAvailable || study?.viewer);

    const handleClose = () => {
        generation.current += 1;
        setPrepared(null);
        setPreparedViewerLinks([]);
        setPreparing(false);
        dialogRef.current?.close();
        setSharingStudyId(null);
        setSharingStudyIds([]);
        setShareSelection(null);
    };

    const handleCancel = () => {
        handleClose();
    };

    const handleConfirm = async () => {
        if (!isOpen) return;
        setFilenameError('');
        if (isMulti) {
            await handleConfirmMultiple();
            return;
        }
        const id = activeIds[0];
        if (!id || !study) return;
        if (!includeAttachment && !includeViewer) {
            setFilenameError('Seleccioná al menos una fuente para compartir');
            return;
        }
        const safeFilename = sanitizeFilename(filename);
        if (includeAttachment && !safeFilename) {
            setFilenameError('Ingresá un nombre para el archivo');
            return;
        }
        const currentSelection = {includeAttachment, includeViewer, filename: safeFilename};

        const files: File[] = [];
        if (currentSelection.includeAttachment && attachmentAvailable) {
            const currentGeneration = ++generation.current;
            setPreparing(true);
            let currentFileId: string | undefined;
            try {
                const token = await driveAuth.getAccessToken();
                if (currentGeneration !== generation.current) return;
                const usedLowerNames = new Set<string>();
                currentFileId = study.driveFileId;
                files.push(await downloadStudyAttachment(study, currentSelection.filename, token, usedLowerNames));
                if (await driveAuth.getAccessToken() !== token || currentGeneration !== generation.current) return;
            } catch (err) {
                if (currentGeneration !== generation.current) return;
                if (err instanceof DriveConflictError) {
                    setFilenameError('Un archivo seleccionado cambió en Drive. Cerrá el diálogo y actualizá la lista.');
                } else if (err instanceof StudyAttachmentFormatError || err instanceof DriveSessionError) {
                    setFilenameError(err.message);
                } else {
                    if (currentFileId && err instanceof DriveError && err.status === 404) {
                        markSourceUnavailable(currentFileId);
                    }
                    setFilenameError('No se pudo descargar el archivo. Revisá la conexión y la sesión.');
                }
                return;
            } finally {
                if (currentGeneration === generation.current) setPreparing(false);
            }
        }

        const viewerLinks: ViewerLink[] = [];
        if (currentSelection.includeViewer && study.viewer) {
            viewerLinks.push({title: study.title, url: study.viewer});
        }
        const shareData = buildShareData(files, viewerLinks);
        if (files.length) {
            setPreparedViewerLinks(viewerLinks);
            setPrepared(shareData);
            return;
        }
        await sendShare(shareData);
    };

    const handleConfirmMultiple = async () => {
        if (!previewItems.length) return;
        if (!multiAttachments.length && !multiViewers.length) {
            setFilenameError('Seleccioná al menos una fuente para compartir');
            return;
        }

        const downloadQueue: Array<{ study: Study; baseName: string }> = [];
        const queuedTargetIds = new Set<string>();
        for (const item of previewItems) {
            const canAttach = hasStudyAttachment(item) && !item.pendingAttachment;
            if (canAttach && multiAttachments.includes(item.id) && !queuedTargetIds.has(item.id)) {
                queuedTargetIds.add(item.id);
                downloadQueue.push({
                    study: item,
                    baseName: defaultShareFilename(item, 'estudio'),
                });
            }
        }

        const selectedViewerLinks: ViewerLink[] = previewItems
            .filter((item) => multiViewers.includes(item.id) && Boolean(item.viewer))
            .map((item) => ({title: item.title, url: item.viewer}));

        const files: File[] = [];
        if (downloadQueue.length > 0) {
            const currentGeneration = ++generation.current;
            setPreparing(true);
            let currentTarget: Study | null = null;
            try {
                const token = await driveAuth.getAccessToken();
                if (currentGeneration !== generation.current) return;
                const usedLowerNames = new Set<string>();
                for (const target of downloadQueue) {
                    if (currentGeneration !== generation.current) return;
                    currentTarget = target.study;
                    const downloaded = await downloadStudyAttachment(target.study, target.baseName, token, usedLowerNames);
                    files.push(downloaded);
                }
                if (await driveAuth.getAccessToken() !== token || currentGeneration !== generation.current) return;
            } catch (err) {
                if (currentGeneration !== generation.current) return;
                if (err instanceof DriveConflictError) {
                    setFilenameError('Un archivo seleccionado cambió en Drive. Cerrá el diálogo y actualizá la lista.');
                } else if (err instanceof StudyAttachmentFormatError || err instanceof DriveSessionError) {
                    setFilenameError(err.message);
                } else {
                    if (currentTarget?.driveFileId && err instanceof DriveError && err.status === 404) {
                        markSourceUnavailable(currentTarget.driveFileId);
                    }
                    setFilenameError('No se pudo descargar el archivo. Revisá la conexión y la sesión.');
                }
                return;
            } finally {
                if (currentGeneration === generation.current) setPreparing(false);
            }
        }

        const shareData = buildShareData(files, selectedViewerLinks);

        if (files.length) {
            setPreparedViewerLinks(selectedViewerLinks);
            setPrepared(shareData);
            return;
        }
        await sendShare(shareData);
    };

    const sendShare = async (shareData: ShareData, closeOnSuccess = true) => {
        const currentGeneration = generation.current;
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
            } else if (!closeOnSuccess && (err as Error).name === 'NotAllowedError') {
                setResumeFilesShare(true);
                setFilenameError('No se pudo abrir el menú. Volvé a tocar Compartir informe para continuar.');
            } else {
                setFilenameError('No se pudo completar el envío. Probá de nuevo o usá otro método.');
            }
            return;
        }

        if (currentGeneration !== generation.current) return;
        setFilenameError('');
        if (closeOnSuccess) handleClose();
    };

    const downloadPrepared = (file: File) => {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    };

    const viewerAvailable = Boolean(study?.viewer);
    const currentMultiViewerLinks: ViewerLink[] = isMulti
        ? previewItems
            .filter((item) => multiViewers.includes(item.id) && Boolean(item.viewer))
            .map((item) => ({title: item.title, url: item.viewer}))
        : [];
    const directViewerText = isMulti
        ? (!prepared && !multiAttachments.length ? formatViewerLinksText(currentMultiViewerLinks) : '')
        : (!prepared && !includeAttachment && includeViewer && study?.viewer ? study.viewer : '');
    const viewerText = prepared ? formatViewerLinksText(preparedViewerLinks) : directViewerText;
    const canSharePrepared = Boolean(prepared && canShareData(prepared));
    const filesOnly = prepared?.files?.length && viewerText ? {files: prepared.files} : null;
    const canShareFilesOnly = Boolean(filesOnly && canShareData(filesOnly));
    const message = error || filenameError;

    useEffect(() => {
        if (isOpen && preparing) titleRef.current?.focus({preventScroll: true});
    }, [isOpen, preparing]);

    useEffect(() => {
        setLinkCopied(false);
        setCopyFailed(false);
        setResumeFilesShare(false);
        if (prepared) readyRef.current?.focus();
    }, [prepared]);

    async function copyViewerLink() {
        const currentGeneration = generation.current;
        try {
            await navigator.clipboard.writeText(viewerText);
            if (currentGeneration !== generation.current) return false;
            setFilenameError('');
            setLinkCopied(true);
            setCopyFailed(false);
            return true;
        } catch {
            if (currentGeneration === generation.current) {
                setLinkCopied(false);
                setCopyFailed(true);
                setFilenameError('No se pudo copiar automáticamente. Podés hacerlo manualmente.');
            }
            return false;
        }
    }

    async function shareFilesWithViewerLink(shareData: ShareData) {
        const currentGeneration = generation.current;
        if (sharingFilesGeneration.current === currentGeneration) return;
        sharingFilesGeneration.current = currentGeneration;
        try {
            if (!resumeFilesShare) {
                const copied = await copyViewerLink();
                if (currentGeneration !== generation.current) return;
                if (!copied) {
                    setResumeFilesShare(true);
                    setFilenameError('No se pudo copiar automáticamente. Copiá el enlace manualmente y volvé a tocar Compartir informe.');
                    return;
                }
                if (navigator.userActivation?.isActive === false) {
                    setResumeFilesShare(true);
                    setFilenameError('El enlace quedó copiado. Volvé a tocar Compartir informe para continuar.');
                    return;
                }
            }
            setResumeFilesShare(false);
            await sendShare(shareData, false);
        } finally {
            if (sharingFilesGeneration.current === currentGeneration) sharingFilesGeneration.current = null;
        }
    }

    useEffect(() => {
        if (isOpen && message) warningRef.current?.focus();
    }, [isOpen, message]);

    function backToSelection() {
        generation.current += 1;
        setPrepared(null);
        setPreparedViewerLinks([]);
        if (bodyRef.current) bodyRef.current.scrollTop = 0;
        titleRef.current?.focus();
    }
    const multiFileCount = multiAttachments.length;
    const confirmLabel = preparing
        ? 'Preparando…'
        : isMulti
            ? (multiFileCount > 1 ? 'Preparar archivos' : multiFileCount === 1 ? 'Preparar archivo' : 'Compartir')
            : (includeAttachment ? 'Preparar archivo' : 'Compartir');

    return (
        <dialog id="share" ref={dialogRef} className="dialog dialog-with-scroll"
                aria-labelledby="share-title" aria-describedby="share-copy"
                data-busy={String(busy || preparing)}
                onCancel={(event) => {
                    if (busy) event.preventDefault(); else handleCancel();
                }}>
            <form id="share-form" className="dialog-scroll-layout" onSubmit={(event) => {
                event.preventDefault();
                if (isOpen && !busy && !preparing) void handleConfirm();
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
                    <fieldset hidden={Boolean(prepared)} disabled={busy || sessionLost || preparing || Boolean(prepared)}>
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
                    {!prepared && !isMulti && includeAttachment && <label className="share-filename-field">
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
                            disabled={busy || sessionLost || preparing || Boolean(prepared)}
                        />
                        <p className="hint">El nombre se usará para la copia que compartís.</p>
                    </label>}
                    {prepared && (
                        <>
                            <p role="status" className="share-prepared-note" tabIndex={-1} ref={readyRef}>Listo para compartir</p>
                            {Boolean(prepared.files?.length) && (
                                <div className="share-links" role="group" aria-label="Descargas individuales">
                                    {prepared.files?.map(file => (
                                        <button type="button" className="button secondary button-multiline" key={file.name}
                                                onClick={() => downloadPrepared(file)}>Descargar {file.name}</button>
                                    ))}
                                </div>
                            )}
                            {viewerText ? (
                                <>
                                    <div className="share-links">
                                        <button type="button" className="button secondary"
                                                onClick={() => void copyViewerLink()}>
                                            {preparedViewerLinks.length === 1
                                                ? (linkCopied ? 'Enlace copiado' : 'Copiar enlace al visor')
                                                : (linkCopied ? 'Enlaces copiados' : 'Copiar enlaces a los visores')}
                                        </button>
                                        {filesOnly && canShareFilesOnly && (
                                            <button type="button" className="button secondary" id="share-files-only"
                                                    onClick={() => void shareFilesWithViewerLink(filesOnly)}>
                                                {filesOnly.files.length === 1 ? 'Compartir informe' : 'Compartir informes'}
                                            </button>
                                        )}
                                    </div>
                                    {copyFailed && (
                                        <label>
                                            {preparedViewerLinks.length === 1 ? 'Enlace al visor' : 'Enlaces a los visores'}
                                            <textarea rows={3} readOnly value={viewerText}
                                                      onFocus={event => event.currentTarget.select()} />
                                        </label>
                                    )}
                                    <p className="share-doc-hint">
                                        {canShareFilesOnly
                                            ? <>Al compartir {filesOnly?.files.length === 1 ? 'el informe' : 'los informes'}, se copia automáticamente {preparedViewerLinks.length === 1 ? 'el enlace' : 'el listado de enlaces'}. Pegalo en el mensaje de WhatsApp o correo.</>
                                            : <>Descargá y adjuntá los archivos, y pegá {preparedViewerLinks.length === 1 ? 'el enlace' : 'los enlaces'} en WhatsApp o en un correo.</>}
                                    </p>
                                </>
                            ) : !canSharePrepared && (
                                <p className="share-doc-hint">Descargá el archivo para adjuntarlo en WhatsApp o en un correo.</p>
                            )}
                        </>
                    )}
                    {!prepared && viewerText && (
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
                    {onPrint && study && attachmentAvailable && study.driveFileId && !isSourceUnavailable(study.driveFileId) && !prepared && (
                        <button type="button" className="button secondary"
                                disabled={busy || sessionLost || preparing}
                                onClick={() => {
                                    handleClose();
                                    onPrint(study);
                                }}>
                            <svg className="icon" aria-hidden="true">
                                <use href="#i-print"/>
                            </svg>
                            Imprimir archivo</button>
                    )}
                    {prepared ? <>
                        <button type="button" className="button secondary" onClick={backToSelection}>Volver</button>
                        {canSharePrepared && (
                            <button type="button" className="button primary" id="share-send"
                                    onClick={() => void sendShare(prepared)}>{viewerText ? 'Compartir todo' : 'Compartir'}
                            </button>
                        )}
                    </> : <button type="submit" className="button primary" id="share-confirm"
                                  disabled={busy || preparing || sessionLost || !hasShareableContent}>
                        {confirmLabel}
                    </button>}
                </div>
            </form>
        </dialog>
    );
}
