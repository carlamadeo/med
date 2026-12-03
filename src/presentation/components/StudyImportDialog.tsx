import {useEffect, useRef, useState} from 'preact/hooks';
import {analyzePdf, validateDocument} from '@data/pdf-analysis';
import {driveAuth, driveStudyRepo} from '@data';
import {
    clearImportHashes,
    readImportBatch,
    replaceImportBatch,
    type ImportRow,
    type ImportedPdf
} from '@data/import-batch-repository';
import {COMMON_SPECIALTIES, doctorNames, formatStudyDate, normalizeDoctorName, portalNames, specialtyNames, studyTypeNames} from '@domain/library';
import {validateStudyDraft} from '@domain/validation/study';
import {normalize} from '@domain/utils';
import type {Study, StudyDraft} from '@domain/models';
import {AutocompleteTextField} from './AutocompleteTextField';
import {ConfirmActionDialog} from './ConfirmActionDialog';
import {DocumentPreviewPane} from './DocumentPreviewPane';
import {MultiSelectCombobox} from './MultiSelectCombobox';
import {portals, visibleDoctors} from '../state/store';
import {useFocusTrap} from '../utils/focusTrap';

type Row = ImportRow;

interface Props {
    open: boolean;
    onClose: () => void;
    studies: Study[];
    availableTypes?: string[];
    onSaved: (study: Study) => void;
}

const statusLabels = {
    waiting: 'En espera',
    reading: 'Analizando archivo',
    ready: 'Listo',
    review: 'Por revisar',
    repeated: 'Archivo repetido',
    error: 'Error de lectura',
    saving: 'Guardando…',
    saved: 'Guardado',
    uncertain: 'Guardado sin confirmar',
};

export function StudyImportDialog({open, onClose, studies, availableTypes = [], onSaved}: Props) {
    const [confirmation, setConfirmation] = useState<'close' | 'discard' | null>(null);
    const [rows, setRows] = useState<Row[]>([]);
    const [expandedKey, setExpandedKey] = useState<string | null>(null);
    const [splitKey, setSplitKey] = useState<string | null>(null);
    const [institution, setInstitution] = useState('');
    const [bulkOpen, setBulkOpen] = useState(false);
    const [processing, setProcessing] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [saving, setSaving] = useState(false);
    const [sessionVisible, setSessionVisible] = useState(true);
    const [restoring, setRestoring] = useState(false);
    const [storing, setStoring] = useState(false);
    const [retained, setRetained] = useState(false);
    const [storageError, setStorageError] = useState('');
    const [storageNotice, setStorageNotice] = useState('');
    const [hashes, setHashes] = useState<ImportedPdf[]>([]);
    const rowsRef = useRef<Row[]>([]);
    const owner = useRef<string | null>(null);
    const retainedRef = useRef(false);
    const savedRevision = useRef<string | null>(null);
    const loadingDraft = useRef<Promise<void> | null>(null);
    const generation = useRef(0);
    const controller = useRef<AbortController | null>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const bulkButton = useRef<HTMLButtonElement>(null);
    const busy = useRef(false);
    const reading = useRef(false);
    const previewUrls = useRef<string[]>([]);
    const registeredDoctors = visibleDoctors.value;
    const doctorOptions = doctorNames(studies, registeredDoctors.map(item => item.name));
    const institutionOptions = portalNames(studies, portals.value);
    const specialtyOptions = specialtyNames([...studies, ...registeredDoctors], COMMON_SPECIALTIES);
    useFocusTrap(dialog, open);
    const update = (fn: (current: Row[]) => Row[]) => {
        const next = fn(rowsRef.current);
        rowsRef.current = next;
        setRows(next);
        if (retainedRef.current) setStorageNotice('');
    };
    const patch = (key: string, changes: Partial<Row>) => update(current => current.map(row => row.key === key ? {...row, ...changes} : row));
    const clear = () => {
        generation.current++;
        controller.current?.abort();
        previewUrls.current.forEach(url => URL.revokeObjectURL(url));
        previewUrls.current = [];
        owner.current = null;
        retainedRef.current = false;
        savedRevision.current = null;
        setRetained(false);
        setHashes([]);
        setStorageNotice('');
        setStorageError('');
        update(() => []);
        setExpandedKey(null);
        setSplitKey(null);
        setInstitution('');
        setBulkOpen(false);
        setDragging(false);
        setConfirmation(null);
    };
    const currentAccount = (account: string, version: number) =>
        generation.current === version && driveAuth.cachedAccountId() === account;

    const restore = (account: string) => {
        const version = generation.current;
        setRestoring(true);
        const operation = readImportBatch(account)
            .then(stored => {
                if (!currentAccount(account, version) || !dialog.current?.open) return;
                owner.current = account;
                savedRevision.current = stored.revision;
                retainedRef.current = Boolean(stored.revision);
                setRetained(Boolean(stored.revision));
                setHashes(stored.hashes);
                if (stored.rows.length && !rowsRef.current.length) {
                    update(() => stored.rows);
                    setStorageNotice('Restauramos el borrador conservado en este dispositivo.');
                }
            }).catch(() => {
                if (currentAccount(account, version)) setStorageError('No se pudo consultar el borrador de este dispositivo.');
            }).finally(() => {
                if (loadingDraft.current === operation) {
                    loadingDraft.current = null;
                    setRestoring(false);
                }
            });
        loadingDraft.current = operation;
    };

    const checkpoint = async (account: string, rows: Row[], imported?: ImportedPdf) => {
        const version = generation.current;
        if (!currentAccount(account, version)) throw new Error('Volvé a conectar la misma cuenta.');
        const stored = await replaceImportBatch(account, savedRevision.current, rows, imported);
        if (!currentAccount(account, version)) return;
        savedRevision.current = stored.revision;
        retainedRef.current = true;
        setRetained(true);
        setHashes(stored.hashes);
    };
    useEffect(() => {
        if (open) {
            dialog.current?.showModal();
            const account = driveAuth.cachedAccountId();
            if (account && !rowsRef.current.length) restore(account);
        } else dialog.current?.close();
    }, [open]);
    useEffect(() => driveAuth.onAuthChange(signedIn => {
        if (!signedIn) {
            generation.current++;
            controller.current?.abort();
            previewUrls.current.forEach(url => URL.revokeObjectURL(url));
            previewUrls.current = [];
            update(current => current.map(row => row.status === 'reading' || row.status === 'waiting' ? {
                ...row,
                status: 'error',
                message: 'Se interrumpió la lectura. Volvé a agregar el archivo.'
            } : row));
            setDragging(false);
            setSessionVisible(false);
            setConfirmation(null);
        } else {
            const version = generation.current;
            void driveAuth.getAccountId().then(account => {
                if (!currentAccount(account, version)) return;
                if (owner.current && owner.current !== account) clear();
                setSessionVisible(true);
                if (dialog.current?.open && !rowsRef.current.length) restore(account);
            }).catch(() => setSessionVisible(false));
        }
    }), []);
    useEffect(() => () => {
        generation.current++;
        controller.current?.abort();
        previewUrls.current.forEach(url => URL.revokeObjectURL(url));
    }, []);

    const add = async (files: File[]) => {
        if (!files.length || reading.current || busy.current || !sessionVisible) return;
        reading.current = true;
        setProcessing(true);
        const startVersion = generation.current;
        try {
            await loadingDraft.current;
            const account = driveAuth.cachedAccountId() ?? await driveAuth.getAccountId();
            if (!currentAccount(account, startVersion)) return;
            if (owner.current && owner.current !== account) clear();
            owner.current = account;
            const version = generation.current;
            const added = files.map(file => ({
                key: crypto.randomUUID(),
                file,
                selected: true,
                status: 'waiting' as const,
                message: '',
                duplicateConfirmed: '',
                draft: {
                    title: file.name.replace(/\.(?:pdf|jpe?g|png)$/i, ''),
                    date: '',
                    types: [],
                    doctor: '',
                    portal: '',
                    viewer: '',
                    reportName: file.name,
                    file
                },
            }));
            update(current => [...current, ...added]);
            for (const item of added) {
                if (version !== generation.current) return;
                patch(item.key, {status: 'reading'});
                const abort = new AbortController();
                controller.current = abort;
                const timeout = window.setTimeout(() => abort.abort(), 45000);
                let validated = false;
                try {
                    const mimeType = await validateDocument(item.file);
                    validated = true;
                    const verifiedFile = item.file.type === mimeType ? item.file : new File([item.file], item.file.name, {
                        type: mimeType,
                        lastModified: item.file.lastModified,
                    });
                    const bytes = await verifiedFile.arrayBuffer();
                    const digest = await crypto.subtle.digest('SHA-256', bytes);
                    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
                    const found = await analyzePdf(verifiedFile, abort.signal, () => {
                    }, progress => {
                        if (version === generation.current) patch(item.key, {message: `Página ${progress.page} de ${progress.total}`});
                    }, institutionOptions).catch(err => {
                        if (mimeType === 'application/pdf') throw err;
                        return null;
                    });
                    if (version !== generation.current) return;
                    update(current => current.map(row => row.key === item.key ? {
                        ...row, file: verifiedFile, hash, status: 'ready',
                        message: found ? '' : 'No pudimos leer el texto de la imagen. Completá los datos manualmente.',
                        draft: {
                            ...row.draft,
                            file: verifiedFile,
                            date: row.draft.date || found?.date || '',
                            types: row.draft.types.length ? row.draft.types : found?.types || [],
                            doctor: row.draft.doctor || found?.doctor || '',
                            portal: row.draft.portal || found?.portal || '',
                        }
                    } : row));
                } catch (err) {
                    if (version !== generation.current) return;
                    patch(item.key, {
                        status: 'error',
                        message: abort.signal.aborted
                            ? 'La lectura tardó demasiado. Volvé a agregar el archivo.'
                            : !validated && err instanceof Error ? err.message : 'No se pudo abrir el archivo.'
                    });
                } finally {
                    window.clearTimeout(timeout);
                    if (controller.current === abort) controller.current = null;
                }
            }
        } catch {
            if (startVersion === generation.current) setSessionVisible(false);
        } finally {
            reading.current = false;
            setProcessing(false);
        }
    };
    const edit = (row: Row, changes: Partial<StudyDraft>) => patch(row.key, {
        draft: {...row.draft, ...changes},
        duplicateConfirmed: ''
    });
    const exactMatches = new Map<string, Study>();
    if (hashes.length && driveAuth.cachedAccountId() === owner.current) {
        const byId = new Map(studies.map(study => [study.id, study]));
        for (const item of hashes) {
            const study = byId.get(item.studyId);
            if (study?.revision === item.revision) exactMatches.set(item.hash, study);
        }
    }
    const exactMatch = (row: Row) => row.hash ? exactMatches.get(row.hash) : undefined;
    const duplicate = (row: Row) => {
        const exact = exactMatch(row);
        if (exact) return exact;
        if (!row.draft.date) return;
        const title = normalize(row.draft.title);
        const filename = normalize(row.file.name);
        return studies.find(study => study.date === row.draft.date && (
            (title && normalize(study.title) === title) || (filename && normalize(study.reportName) === filename)
        ));
    };
    const identical = (row: Row) => Boolean(row.hash && rows.find(other => other.hash === row.hash)?.key !== row.key);
    const editable = (row: Row) => row.status === 'ready' && !identical(row);
    const ready = (row: Row) => {
        if (!editable(row) || validateStudyDraft(row.draft).length) return false;
        const match = duplicate(row);
        return !match || row.duplicateConfirmed === match.id;
    };
    const canSave = (row: Row) => row.selected && (ready(row) || row.status === 'uncertain');
    const save = async () => {
        if (busy.current || !owner.current) return;
        busy.current = true;
        setSaving(true);
        const account = owner.current;
        const version = generation.current;
        try {
            const token = await driveAuth.getAccessToken();
            setStorageError('');
            for (const row of rowsRef.current.filter(canSave)) {
                if (generation.current !== version || driveAuth.cachedAccountId() !== account) break;
                try {
                    const draft = row.submitted ?? {...row.draft, id: await driveStudyRepo.reserveId(token)};
                    if (!currentAccount(account, version)) break;
                    const uploading = {
                        ...row,
                        submitted: draft,
                        status: 'uncertain' as const,
                        message: 'No se pudo confirmar el guardado. Reintentá con la misma cuenta.'
                    };
                    if (retainedRef.current) {
                        try {
                            await checkpoint(account, rowsRef.current.map(item => item.key === row.key ? uploading : item));
                        } catch {
                            if (currentAccount(account, version)) {
                                setStorageError('No se pudo conservar el identificador del reintento. Cerrá y volvé a abrir el borrador antes de guardar.');
                            }
                            break;
                        }
                    }
                    if (!currentAccount(account, version) || await driveAuth.getAccessToken() !== token) break;
                    patch(row.key, uploading);
                    const saved = await driveStudyRepo.save(draft, token);
                    if (generation.current !== version || driveAuth.cachedAccountId() !== account || await driveAuth.getAccessToken() !== token) break;
                    patch(row.key, {status: 'saved', selected: false, message: 'Guardado'});
                    onSaved(saved);
                    if (retainedRef.current) {
                        try {
                            const imported = row.hash && saved.revision ? {
                                hash: row.hash,
                                studyId: saved.id,
                                revision: saved.revision
                            } : undefined;
                            await checkpoint(account, rowsRef.current, imported);
                        } catch {
                            if (currentAccount(account, version)) {
                                setStorageError('El estudio se guardó en Drive. No se pudo actualizar el borrador de este dispositivo.');
                            }
                            break;
                        }
                    }
                } catch {
                    if (generation.current !== version || driveAuth.cachedAccountId() !== account) break;
                    patch(row.key, {
                        status: 'uncertain',
                        message: 'No se pudo confirmar el guardado. Reintentá con la misma cuenta.'
                    });
                    break;
                }
            }
        } catch {
            if (generation.current === version) setSessionVisible(false);
        } finally {
            busy.current = false;
            setSaving(false);
        }
    };
    const finish = () => {
        clear();
        onClose();
    };
    const storeLocally = async (action: 'retain' | 'discard' | 'forget-hashes') => {
        const account = owner.current;
        if (!account || busy.current || reading.current || loadingDraft.current) return false;
        const version = generation.current;
        busy.current = true;
        setStoring(true);
        setStorageError('');
        setStorageNotice('');
        try {
            if (!currentAccount(account, version)) return false;
            if (action === 'forget-hashes') {
                await clearImportHashes(account);
                if (currentAccount(account, version)) setHashes([]);
                return currentAccount(account, version);
            }
            if (action === 'discard' && rowsRef.current.some(row => row.status === 'uncertain' && row.submitted)) return false;
            await checkpoint(account, action === 'discard' ? [] : rowsRef.current);
            if (!currentAccount(account, version)) return false;
            if (action === 'retain') setStorageNotice('Borrador conservado en este dispositivo.');
            return true;
        } catch {
            if (currentAccount(account, version)) {
                setStorageError('No se pudo actualizar el borrador local. Si está abierto en otra pestaña, cerrá este diálogo y volvé a abrirlo.');
            }
            return false;
        } finally {
            busy.current = false;
            setStoring(false);
        }
    };
    const close = () => {
        if (busy.current) return;
        if (retainedRef.current && sessionVisible) {
            if (reading.current) return;
            void storeLocally('retain').then(stored => {
                if (stored) finish();
            });
            return;
        }
        if (rowsRef.current.some(row => row.status !== 'saved')) {
            setConfirmation('close');
            return;
        }
        finish();
    };
    const preview = (file: File) => {
        const url = URL.createObjectURL(file.type ? file : new Blob([file], {type: 'application/pdf'}));
        previewUrls.current.push(url);
        window.open(url, '_blank', 'noopener,noreferrer');
    };
    const canApplyInstitution = (row: Row) => row.selected && editable(row);
    const hasEditableRows = rows.some(editable);
    const canSelectReady = rows.some(ready) && rows.some(row => editable(row) && row.selected !== ready(row));
    const readyCount = rows.filter(row => row.selected && ready(row)).length;
    const retryCount = rows.filter(row => row.selected && row.status === 'uncertain').length;
    const savedCount = rows.filter(row => row.status === 'saved').length;
    const pendingCount = rows.length - savedCount;
    const editingBlocked = saving || storing;
    const hasUnconfirmedUpload = rows.some(row => row.status === 'uncertain' && row.submitted);
    const summary = savedCount && !saving
        ? pendingCount
            ? `${savedCount} ${savedCount === 1 ? 'estudio guardado' : 'estudios guardados'}. ${pendingCount} ${pendingCount === 1 ? 'estudio pendiente' : 'estudios pendientes'}.`
            : savedCount === 1 ? 'Se guardó el estudio correctamente.' : `Se guardaron los ${savedCount} estudios correctamente.`
        : '';

    return <>
        <dialog ref={dialog} className="dialog study-import-dialog" aria-labelledby="import-title"
                data-split={Boolean(splitKey && rows.some(row => row.key === splitKey && row.key === expandedKey))}
                onCancel={event => {
                    event.preventDefault();
                    close();
                }}
                onDragOver={event => {
                    if (!event.dataTransfer?.types.includes('Files')) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = editingBlocked || restoring || processing || !sessionVisible ? 'none' : 'copy';
                    setDragging(event.dataTransfer.dropEffect === 'copy');
                }}
                onDragLeave={event => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
                }}
                onDrop={event => {
                    event.preventDefault();
                    setDragging(false);
                    void add(Array.from(event.dataTransfer?.files ?? []));
                }}
        >
            <div className="dialog-heading study-import-header">
                <div>
                    <p className="eyebrow">Biblioteca</p>
                    <h2 id="import-title">Importar estudios</h2>
                    <p>Cada archivo se agrega como un estudio.</p>
                </div>
                <button className="icon-button" type="button" aria-label="Cerrar" disabled={editingBlocked}
                        onClick={close}>
                    <svg className="icon" aria-hidden="true">
                        <use href="#i-close"/>
                    </svg>
                </button>
            </div>
            <div className="study-import-body">
                {sessionVisible ? <>
                    <input ref={fileInput} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" multiple hidden
                           disabled={editingBlocked || restoring || processing} onChange={event => {
                        const input = event.currentTarget;
                        void add(Array.from(input.files ?? []));
                        input.value = '';
                    }}/>
                    <div className="study-import-drop" data-empty={!rows.length} data-dragging={dragging}>
                        <div className="study-import-drop-label">
                            <span className="study-import-drop-icon"><svg className="icon" aria-hidden="true"><use
                                href="#i-upload"/></svg></span>
                            <strong>{processing ? 'Analizando los archivos…' : rows.length ? 'Arrastrá más archivos acá' : 'Arrastrá tus PDF o imágenes acá'}</strong>
                        </div>
                        <button className={`button ${rows.length ? 'secondary' : 'primary'}`} type="button"
                                disabled={editingBlocked || restoring || processing}
                                onClick={() => fileInput.current?.click()}>{rows.length ? 'Agregar archivos' : 'Elegir archivos'}</button>
                    </div>

                    {(pendingCount > 0 || hashes.length > 0 || storageNotice || storageError) && (
                        <section aria-label="Borrador en este dispositivo">
                            {pendingCount > 0 && <>
                                <p>Podés conservar los archivos, sus datos y las huellas de los informes que guardes. Para
                                    retomar la tanda, volvé a conectar la misma cuenta en este navegador.</p>
                                {retained &&
                                    <p>Actualizá el borrador antes de recargar la página. Al cerrar este diálogo, se
                                        guarda la última versión.</p>}
                                <div className="study-import-tools">
                                    <button className="button secondary" type="button"
                                            disabled={editingBlocked || processing || restoring}
                                            onClick={() => void storeLocally('retain')}>
                                        {retained ? 'Actualizar borrador' : 'Conservar borrador'}
                                    </button>
                                    {retained && <button className="button ghost" type="button"
                                                         disabled={editingBlocked || processing || hasUnconfirmedUpload}
                                                         onClick={() => setConfirmation('discard')}>
                                        Descartar borrador local
                                    </button>}
                                </div>
                                {retained && hasUnconfirmedUpload &&
                                    <p>Confirmá los guardados pendientes antes de descartar el borrador.</p>}
                            </>}
                            {hashes.length > 0 && <button className="button ghost" type="button"
                                                          disabled={editingBlocked || processing || restoring}
                                                          onClick={() => void storeLocally('forget-hashes')}>Borrar
                                huellas de importación</button>}
                            {storageNotice && <p role="status">{storageNotice}</p>}
                            {storageError && <p role="alert">{storageError}</p>}
                            {storageError && retained && <button className="button ghost" type="button"
                                                                 disabled={editingBlocked} onClick={finish}>Cerrar sin
                                actualizar el borrador</button>}
                        </section>
                    )}

                    {rows.length > 0 && <div className="study-import-files">
                        <div className="study-import-toolbar">
                            <h3>{rows.length} {rows.length === 1 ? 'archivo' : 'archivos'}</h3>
                            <div className="study-import-tools">
                                {canSelectReady &&
                                    <button className="button ghost" type="button" disabled={editingBlocked}
                                            onClick={() => {
                                                update(current => current.map(row => row.status === 'uncertain' ? row : {
                                                    ...row,
                                                    selected: ready(row)
                                                }));
                                            }}>Seleccionar estudios listos</button>}
                                {hasEditableRows && <button ref={bulkButton} className="button ghost" type="button"
                                                            disabled={editingBlocked}
                                                            aria-expanded={bulkOpen}
                                                            aria-controls={bulkOpen ? 'import-institution' : undefined}
                                                            onClick={() => setBulkOpen(!bulkOpen)}>Institución en
                                    lote</button>}
                            </div>
                        </div>
                        {bulkOpen && hasEditableRows && <div className="study-import-bulk" id="import-institution">
                            <label>Institución común <input value={institution} disabled={editingBlocked}
                                                            onInput={event => setInstitution(event.currentTarget.value)}/></label>
                            <button className="button secondary" type="button"
                                    disabled={editingBlocked || !rows.some(canApplyInstitution)} onClick={() => {
                                update(current => current.map(row => canApplyInstitution(row) ? {
                                    ...row,
                                    draft: {...row.draft, portal: institution}
                                } : row));
                                setBulkOpen(false);
                                bulkButton.current?.focus();
                            }}>Aplicar a seleccionados
                            </button>
                        </div>}

                        {rows.map(row => {
                            const repeated = identical(row);
                            const canEdit = row.status === 'ready' && !repeated;
                            const expanded = canEdit && expandedKey === row.key;
                            const match = canEdit ? duplicate(row) : undefined;
                            const needsConfirmation = match && row.duplicateConfirmed !== match.id;
                            const validationError = canEdit ? validateStudyDraft(row.draft)[0] : undefined;
                            const removable = row.status !== 'reading' && row.status !== 'waiting' &&
                                !(row.status === 'uncertain' && row.submitted);
                            let status: keyof typeof statusLabels = row.status;
                            if (repeated) status = 'repeated';
                            else if (validationError || needsConfirmation) status = 'review';
                            else if (row.status === 'uncertain' && saving) status = 'saving';
                            let message = status === 'saved' || status === 'saving' ? '' : row.message;
                            if (repeated) message = 'Archivo idéntico a otro de esta tanda.';
                            else if (needsConfirmation) message = exactMatch(row)
                                ? `El archivo coincide con un informe importado: ${match.title}.`
                                : `Posible duplicado de ${match.title}.`;
                            else if (validationError) message = validationError;
                            const icon = row.status === 'saved' ? 'check' : repeated || row.status === 'error' ? 'alert' : 'file';
                            return <section key={row.key} className="study-import-row" aria-label={row.file.name}
                                            data-expanded={expanded}>
                                <div className="study-import-row-summary">
                                    {canEdit || row.status === 'uncertain' ?
                                        <label className="study-import-checkbox">
                                            <input type="checkbox" checked={row.selected} disabled={editingBlocked}
                                                   aria-label={`Seleccionar ${row.file.name}`}
                                                   onChange={event => patch(row.key, {selected: event.currentTarget.checked})}/>
                                        </label> :
                                        <svg className="icon study-import-row-icon" aria-hidden="true">
                                            <use href={`#i-${icon}`}/>
                                        </svg>}
                                    <div className="study-import-file">
                                        <h4>{row.file.name}</h4>
                                        <div className="study-import-meta">
                                            <span className="study-import-status"
                                                  data-status={status}>{statusLabels[status]}</span>
                                            {(status === 'ready' || status === 'saved') && <time
                                                dateTime={row.draft.date}>{formatStudyDate(row.draft.date)}</time>}
                                        </div>
                                        {message && <p className="study-import-message">{message}</p>}
                                    </div>
                                    <div className="study-import-row-actions">
                                        {canEdit &&
                                            <button className={`button ${status === 'review' ? 'secondary' : 'ghost'}`}
                                                    type="button"
                                                    disabled={editingBlocked} aria-expanded={expanded}
                                                    aria-controls={expanded ? `import-fields-${row.key}` : undefined}
                                                    aria-label={`${expanded ? 'Ocultar datos de' : 'Revisar'} ${row.file.name}`}
                                                    onClick={() => setExpandedKey(expanded ? null : row.key)}>
                                                {expanded ? 'Ocultar' : 'Revisar'}
                                            </button>}
                                        {removable &&
                                            <button className="button ghost" type="button" disabled={editingBlocked}
                                                    aria-label={`Quitar ${row.file.name}`}
                                                    onClick={() => {
                                                        update(current => current.filter(item => item.key !== row.key));
                                                        if (expandedKey === row.key) setExpandedKey(null);
                                                    }}>Quitar</button>}
                                        {(row.status === 'saved' || row.status === 'uncertain') &&
                                            <button className="button ghost" type="button"
                                                    aria-label={`Abrir archivo ${row.file.name}`}
                                                    onClick={() => preview(row.file)}>Abrir archivo</button>}
                                    </div>
                                </div>
                                {expanded && <div className="study-import-review" id={`import-fields-${row.key}`}
                                                  data-split={splitKey === row.key}>
                                    <div className="study-import-review-main">
                                    <fieldset className="form-grid-2" disabled={editingBlocked}>
                                        <legend className="sr-only">Datos de {row.file.name}</legend>
                                        <label>Nombre <input required value={row.draft.title}
                                                             onInput={event => edit(row, {title: event.currentTarget.value})}/></label>
                                        <label>Fecha <input required type="date" value={row.draft.date}
                                                            onInput={event => edit(row, {date: event.currentTarget.value})}/></label>
                                        <MultiSelectCombobox
                                            label="Tipos de estudio"
                                            options={studyTypeNames([...availableTypes, ...row.draft.types], studies)}
                                            value={row.draft.types}
                                            onChange={types => edit(row, {types})}
                                            required
                                            allowCreate
                                        />
                                        <AutocompleteTextField
                                            name="specialty" label="Especialidad"
                                            value={row.draft.specialty ?? ''}
                                            onChange={specialty => edit(row, {specialty})}
                                            options={specialtyOptions}
                                            placeholder="Elegí o escribí una especialidad"
                                            listId={`import-specialty-${row.key}`}
                                        />
                                        <AutocompleteTextField
                                            name="doctor" label="Profesional" value={row.draft.doctor}
                                            onChange={doctor => edit(row, {doctor})}
                                            onSelect={({value}) => {
                                                const key = normalizeDoctorName(value);
                                                const registered = registeredDoctors.find(item => normalizeDoctorName(item.name) === key);
                                                if (!row.draft.specialty && registered?.specialty) {
                                                    edit(row, {doctor: value, specialty: registered.specialty});
                                                }
                                            }}
                                            options={doctorOptions} placeholder="Elegí o escribí un profesional"
                                            listId={`import-doctor-${row.key}`}
                                        />
                                        <AutocompleteTextField
                                            name="portal" label="Institución" value={row.draft.portal}
                                            onChange={portal => edit(row, {portal})}
                                            options={institutionOptions} placeholder="Elegí o escribí una institución"
                                            listId={`import-institution-${row.key}`}
                                        />
                                    </fieldset>
                                    {match && <label className="study-import-confirm">
                                        <input type="checkbox" disabled={editingBlocked}
                                               checked={row.duplicateConfirmed === match.id}
                                               onChange={event => patch(row.key, {duplicateConfirmed: event.currentTarget.checked ? match.id : ''})}/>
                                        Es otro estudio, distinto de {match.title}.
                                    </label>}
                                    <div className="study-import-tools">
                                        <button type="button" className="button secondary"
                                                onClick={() => preview(row.file)}>
                                            <svg className="icon" aria-hidden="true">
                                                <use href="#i-external"/>
                                            </svg>
                                            Abrir archivo
                                        </button>
                                        <button type="button" className="button ghost import-split-toggle"
                                                aria-pressed={splitKey === row.key}
                                                onClick={() => setSplitKey(current => current === row.key ? null : row.key)}>
                                            {splitKey === row.key ? 'Ocultar vista dividida' : 'Vista dividida'}
                                        </button>
                                    </div>
                                    </div>
                                    {splitKey === row.key && (
                                        <aside className="study-import-split-preview" aria-label={`Vista previa de ${row.file.name}`}>
                                            <DocumentPreviewPane file={row.file} title={row.file.name}/>
                                        </aside>
                                    )}
                                </div>}
                            </section>;
                        })}
                    </div>}
                </> : <p>Volvé a conectar la misma cuenta para continuar.</p>}
            </div>
            {sessionVisible && rows.length > 0 && <div className="study-import-footer">
                <div role="status">
                    {saving && <p>Guardando estudios…</p>}
                    {summary && <p>{summary}</p>}
                    {pendingCount > 0 && !saving && <>
                        <p>{readyCount === 1 ? '1 estudio listo para guardar' : `${readyCount} estudios listos para guardar`}</p>
                        {retryCount > 0 &&
                            <p>{retryCount === 1 ? '1 guardado por confirmar' : `${retryCount} guardados por confirmar`}</p>}
                    </>}
                </div>
                {pendingCount > 0 || saving ?
                    <button className="button primary" type="button"
                            disabled={editingBlocked || !(readyCount + retryCount)} onClick={() => void save()}>
                        {saving ? 'Guardando…' : !readyCount && retryCount ? 'Reintentar guardado' : 'Guardar selección'}
                    </button> :
                    <button className="button primary" type="button" onClick={close}>Listo</button>}
            </div>}
        </dialog>
        <ConfirmActionDialog
            open={confirmation !== null}
            title={confirmation === 'close' ? 'Descartar estudios pendientes' : 'Descartar borrador local'}
            message="Los estudios guardados en Drive se conservan."
            confirmLabel="Descartar"
            busy={storing}
            onCancel={() => setConfirmation(null)}
            onConfirm={async () => {
                if (confirmation === 'close' || confirmation === 'discard' && await storeLocally('discard')) finish();
                else setConfirmation(null);
            }}
        />
    </>;
}
