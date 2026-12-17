/**
 * **useEditor** – Hook que encapsula toda la lógica del editor de estudios.
 *
 * Responsabilidades:
 * - Estado del formulario (signal reactivo `draft` + setters individuales).
 * - Lectura de informes: `handleReportChange` orquesta `validateDocument` + `analyzePdf`
 *   (pdf.js + OCR) con `AbortController` + timeout 45s + progreso.
 * - Sugerencias: propone fecha, tipos y médico; usuario acepta/descarta (`applySuggestion`/`discardSuggestion`).
 * - Operación nueva: `createOperation` valida, guarda en Drive, actualiza signal `operations`.
 * - Limpieza: `resetForm` cancela análisis, limpia archivo y sugerencias.
 * - Ciclo de vida: sincroniza con `isEditorOpen` + `editingStudy` signals; aborta workers al cerrar/cambiar estudio.
 * - Guardado: `handleSubmit` arma `StudyDraft` y delega a `onSave` (Drive/Outbox).
 *
 * Invariantes:
 * - `editorGeneration` evita aplicar resultados de análisis/stale a borrador incorrecto.
 * - Verifica token antes y después de mutaciones Drive (`verifyOwner` + `driveAuth.getAccessToken()`).
 * - `suggested` Map rastrea qué campos vinieron de sugerencias para no sobrescribir edición manual.
 *
 * @param study - `Study | null` desde signal `editingStudy` (null = creación).
 * @param onSave - Callback que persiste `StudyDraft` (online → Drive, offline → Outbox).
 * @param verifyOwner - Confirma que la cuenta actual coincide con la del borrador.
 * @param onSessionLost - Solicita reconexión si falla una operación en Drive.
 * @param onClose - Limpia estado y cierra diálogo.
 *
 * @returns Objeto con refs, estado, setters y handlers para conectar en JSX.
 */
import {useEffect, useRef, useState, useCallback} from 'preact/hooks';
import {useSignal} from '@preact/signals';
import {analyzePdf, extractLabFromDocument, validateDocument} from '@data/pdf-analysis';
import {readVerifiedStudyAttachment} from '@data/verified-study-attachment';
import {createPhotoPagesPdf} from '@data/photo-pages-pdf';
import type {PhotoPage} from '@data/photo-pages-pdf';
import {driveAuth, driveOperationRepo, DriveConflictError, DriveSessionError} from '@data';
import {cleanBiomarkers} from '@domain/health-tracking';
import {addLabSuggestions, type LabSuggestion} from '@domain/lab-extraction';
import {portalNames} from '@domain/library';
import type {ExtractedFields} from '@domain/extract';
import {isValidDate, normalize} from '@domain/utils';
import type {Biomarker, Operation, Study, StudyDraft} from '@domain/models';
import {isSignedIn, isLocalDemo, operations, isEditorOpen, setEditorOpen, editingStudy, studies, portals} from '../state/store';
import {preferences} from '../state/preferencesStore';

type SuggestionField = keyof ExtractedFields;
type LabRead =
    | {status: 'idle'}
    | {status: 'reading' | 'error'; message: string}
    | {status: 'review'; file: File; suggestions: LabSuggestion[]};

const ANALYSIS_TIMEOUT_MS = 45_000;

const titleList = new Intl.ListFormat('es');

function titleFromTypes(types: string[]): string {
    const namedTypes = types.filter((type) => normalize(type) !== 'otro');
    return titleList.format(namedTypes.map((type, index) =>
        index && type !== type.toUpperCase() ? type.charAt(0).toLowerCase() + type.slice(1) : type
    ));
}

/**
 * Opciones de configuración para useEditor.
 * @property study - Estudio en edición (null = nuevo).
 * @property onSave - Persiste el borrador (Drive o Outbox).
 * @property verifyOwner - Verifica que la cuenta actual es la dueña.
 * @property onSessionLost - Solicita reconexión si falla una operación en Drive.
 * @property onClose - Limpieza al cerrar diálogo.
 */
interface UseEditorOptions {
    study: Study | null;
    onSave: (draft: StudyDraft) => Promise<void>;
    verifyOwner: () => Promise<boolean>;
    onSessionLost?: () => void;
    onClose: () => void;
}

export function useEditor({
                              study,
                              onSave,
                              verifyOwner,
                              onSessionLost,
                              onClose,
                          }: UseEditorOptions) {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const formRef = useRef<HTMLFormElement | null>(null);
    const reportInputRef = useRef<HTMLInputElement | null>(null);
    const analysisCtrl = useRef<AbortController | null>(null);
    const analysisTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
    const labCtrl = useRef<AbortController | null>(null);
    const reportFileRef = useRef<File | null>(null);
    const suggested = useRef<Map<SuggestionField, string>>(new Map());
    const editorGeneration = useRef(0);

    const draft = useSignal({
        title: study?.title ?? '', date: study?.date ?? '', doctor: study?.doctor ?? '',
        specialty: study?.specialty ?? '',
        portal: study?.portal ?? '', viewer: study?.viewer ?? '', types: study?.types ?? [],
        removeReport: false, operationId: study?.operationId ?? '',
        biomarkers: study?.biomarkers ?? [],
        printed: study?.printed ?? {report: false, image: false},
    });
    type Fields = typeof draft.value;
    type Snapshot = {fields: Fields; candidates: ExtractedFields; suggested: Map<SuggestionField, string>};
    const history = useRef<Snapshot[]>([]);
    const candidatesRef = useRef<ExtractedFields>({});
    const transaction = useRef(false);
    const scopeRef = useRef('');
    const [, refreshHistory] = useState(0);
    const scope = () => JSON.stringify([isSignedIn.value, isLocalDemo.value,
        isLocalDemo.value ? 'demo' : driveAuth.cachedAccountId(), editorGeneration.current,
        editingStudy.peek()?.id, editingStudy.peek()?.driveFileId]);
    const clearHistory = () => {
        history.current = [];
        scopeRef.current = scope();
        refreshHistory(n => n + 1);
    };
    const remember = () => {
        if (!isEditorOpen.value || transaction.current) return;
        if (scopeRef.current !== scope()) clearHistory();
        history.current.push({fields: structuredClone(draft.value),
            candidates: structuredClone(candidatesRef.current), suggested: new Map(suggested.current)});
        if (history.current.length > 50) history.current.shift();
        refreshHistory(n => n + 1);
    };
    const {
        title,
        date,
        doctor,
        specialty,
        portal,
        viewer,
        types,
        removeReport,
        operationId,
        biomarkers,
        printed
    } = draft.value;
    const setField = <K extends keyof typeof draft.value>(key: K) => (value: (typeof draft.value)[K]) => {
        remember();
        draft.value = {...draft.value, [key]: value};
    };
    const setPrinted = (kind: keyof typeof printed, checked: boolean) => {
        remember();
        draft.value = {...draft.value, printed: {...draft.value.printed, [kind]: checked}};
    };
    const setTitle = setField('title');
    const setDate = setField('date');
    const setDoctor = setField('doctor');
    const setSpecialty = setField('specialty');
    const setPortal = setField('portal');
    const setViewer = setField('viewer');
    const setTypes = setField('types');
    const setOperationId = setField('operationId');
    const setBiomarkers = (value: Biomarker[] | ((current: Biomarker[]) => Biomarker[])) => {
        remember();
        draft.value = {
            ...draft.value,
            biomarkers: typeof value === 'function' ? value(draft.value.biomarkers) : value
        };
    };
    const [reading, setReading] = useState(false);
    const [progress, setProgress] = useState<number | null>(null);
    const [selectedReport, setSelectedReport] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [checkingReport, setCheckingReport] = useState(false);
    const [candidates, updateCandidates] = useState<ExtractedFields>({});
    const setCandidates = (value: ExtractedFields) => {
        candidatesRef.current = value;
        updateCandidates(value);
    };
    const [labRead, setLabRead] = useState<LabRead>({status: 'idle'});
    const [selectedLabSuggestions, setSelectedLabSuggestions] = useState<LabSuggestion[]>([]);
    const [creatingOperation, setCreatingOperation] = useState(false);
    const [operationBusy, setOperationBusy] = useState(false);
    const [operationError, setOperationError] = useState('');

    const clearLabRead = () => {
        labCtrl.current?.abort();
        labCtrl.current = null;
        setLabRead({status: 'idle'});
        setSelectedLabSuggestions([]);
    };
    const setRemoveReport = (remove: boolean) => {
        clearLabRead();
        draft.value = {...draft.value, removeReport: remove};
        clearHistory();
    };

    const extractLab = async () => {
        if (labCtrl.current || checkingReport) return;
        const generation = editorGeneration.current;
        const controller = new AbortController();
        labCtrl.current = controller;
        const {signal} = controller;
        const active = () => isEditorOpen.value && editorGeneration.current === generation &&
            labCtrl.current === controller && !signal.aborted;
        setSelectedLabSuggestions([]);
        setLabRead({status: 'reading', message: 'Abriendo el informe…'});
        const timeout = setTimeout(() => {
            if (!active()) return;
            controller.abort();
            labCtrl.current = null;
            setLabRead({status: 'error', message: 'La lectura tardó demasiado. Podés volver a intentarlo.'});
        }, ANALYSIS_TIMEOUT_MS);

        try {
            let file = reportFileRef.current;
            const remote = file ? null : study;
            let token: string | undefined;
            if (!file && remote?.driveFileId && !draft.value.removeReport && !remote.pendingAttachment) {
                if (!navigator.onLine) throw new Error('Conectate a internet para leer el informe guardado en Drive.');
                if (!await verifyOwner()) throw new DriveSessionError();
                if (!active()) return;
                token = await driveAuth.getAccessToken();
                signal.throwIfAborted();
                file = await readVerifiedStudyAttachment(remote, token, signal);
            }
            if (!active()) return;
            if (!file) throw new Error('Adjuntá un informe PDF para leer sus resultados.');
            const geminiKey = preferences.value.geminiApiKey;
            const usingGemini = Boolean(geminiKey && navigator.onLine);
            const knownIndicators = usingGemini
                ? studies.value.flatMap(item => (item.biomarkers ?? []).map(row => row.indicator))
                : undefined;
            if (usingGemini) setLabRead({status: 'reading', message: 'Analizando resultados con Gemini…'});
            const suggestions = await extractLabFromDocument(file, signal, (page, total) => {
                if (active() && !usingGemini) setLabRead({status: 'reading', message: `Leyendo página ${page} de ${total}…`});
            }, false, geminiKey, knownIndicators);
            if (token !== undefined && await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            if (active()) {
                clearHistory();
                setLabRead({status: 'review', file, suggestions});
            }
        } catch (err) {
            if (!active()) return;
            if (err instanceof DriveSessionError) onSessionLost?.();
            let message = err instanceof DriveConflictError
                ? 'El archivo cambió en Drive. Actualizá la biblioteca antes de extraer resultados.'
                : 'No pudimos leer los resultados del informe. Podés volver a intentarlo.';
            if (err instanceof Error && (err instanceof DriveSessionError || !navigator.onLine)) message = err.message;
            setLabRead({status: 'error', message});
        } finally {
            clearTimeout(timeout);
            if (labCtrl.current === controller) labCtrl.current = null;
        }
    };

    const acceptLabSuggestions = (suggestions: LabSuggestion[]) => {
        setBiomarkers(current => addLabSuggestions(current, suggestions));
        setSelectedLabSuggestions([]);
    };

    const setStatus = (value: string) => {
        const el = formRef.current?.querySelector<HTMLElement>('#detection');
        if (el) el.textContent = value;
    };
    const setStatusState = (value: string) => {
        const el = formRef.current?.querySelector<HTMLElement>('#detection');
        if (el) el.dataset.state = value;
    };

    useEffect(() => {
        if (!selectedReport) {
            if (previewUrl) {
                URL.revokeObjectURL(previewUrl);
                setPreviewUrl(null);
            }
            return;
        }
        if (selectedReport.type.startsWith('image/')) {
            try {
                if (typeof URL.createObjectURL === 'function') {
                    const url = URL.createObjectURL(selectedReport);
                    setPreviewUrl(url);
                    return () => {
                        try {
                            URL.revokeObjectURL(url);
                        } catch {
                            // Silencioso en entornos de prueba
                        }
                    };
                }
            } catch {
                setPreviewUrl(null);
            }
        } else {
            if (previewUrl) {
                try {
                    URL.revokeObjectURL(previewUrl);
                } catch {
                    // Silencioso en entornos de prueba
                }
                setPreviewUrl(null);
            }
        }
    }, [selectedReport]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        const handleOpenChange = () => {
            if (isEditorOpen.value) {
                if (!dialog.open) dialog.showModal();
                const current = editingStudy.value;
                if (!current) formRef.current?.reset();
                editorGeneration.current += 1;
                clearLabRead();
                analysisCtrl.current?.abort();
                if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
                setCreatingOperation(false);
                setOperationError('');
                setOperationId(current?.operationId ?? '');
                setBiomarkers(current?.biomarkers ?? []);
                draft.value = {...draft.value, printed: current?.printed ?? {report: false, image: false}};
                setTitle(current?.title ?? '');
                setDate(current?.date ?? '');
                setDoctor(current?.doctor ?? '');
                setSpecialty(current?.specialty ?? '');
                setPortal(current?.portal ?? '');
                setViewer(current?.viewer ?? '');
                setTypes(current?.types ?? []);
                const candidateFile = (current as (Study & { file?: File }) | null)?.file ?? null;
                reportFileRef.current = candidateFile;
                setSelectedReport(candidateFile);
                setCheckingReport(false);
                setReading(false);
                setProgress(null);
                setCandidates({});
                if (reportInputRef.current) reportInputRef.current.value = '';
                formRef.current?.querySelector<HTMLInputElement>('[name=types]')?.setCustomValidity('');
                setRemoveReport(false);
                setStatus('Buscamos fecha, tipos, profesional e institución en el informe.');
                setStatusState('');
                suggested.current = new Map();
                clearHistory();
                const firstField = !current ? 'input[name=report]'
                    : current.types.length ? '[name=title]' : '#study-types [role="combobox"]';
                formRef.current?.querySelector<HTMLElement>(firstField)?.focus();
                // Sync checkboxes
                for (const input of formRef.current?.querySelectorAll<HTMLInputElement>('[name=types]') ?? []) {
                    input.checked = current?.types.includes(input.value) ?? false;
                }
                const operation = formRef.current?.querySelector<HTMLSelectElement>('#operation-id');
                if (operation) operation.value = current?.operationId ?? '';
                if (candidateFile && !current?.date) void processFile(candidateFile);
            } else {
                dialog.close();
            }
        };

        const closed = () => {
            editorGeneration.current += 1;
            clearHistory();
            clearLabRead();
            analysisCtrl.current?.abort();
            if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
            setEditorOpen(false);
            onClose();
        };
        const markTouched = (event: Event) => {
            const name = (event.target as HTMLInputElement).name;
            if (name === 'date' || name === 'types' || name === 'doctor' || name === 'portal') {
                suggested.current.delete(name);
            }
        };
        formRef.current?.addEventListener('input', markTouched, true);
        dialog.addEventListener('close', closed);
        const unsubscribe = isEditorOpen.subscribe(handleOpenChange);

        return () => {
            editorGeneration.current += 1;
            labCtrl.current?.abort();
            analysisCtrl.current?.abort();
            if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
            unsubscribe();
            formRef.current?.removeEventListener('input', markTouched, true);
            dialog.removeEventListener('close', closed);
            dialog.close();
        };
    }, []);

    const fieldValue = useCallback((name: SuggestionField): string | string[] => {
        return draft.value[name];
    }, [draft]);

    const setFieldValue = useCallback((name: SuggestionField, value: string | string[]): void => {
        if (name === 'types') {
            for (const input of formRef.current?.querySelectorAll<HTMLInputElement>('[name="types"]') ?? []) input.checked = value.includes(input.value);
            setTypes(value as string[]);
        } else {
            const input = formRef.current?.querySelector<HTMLInputElement>(`[name="${name}"]`);
            if (input) input.value = String(value);
            if (name === 'date') setDate(String(value));
            else if (name === 'doctor') setDoctor(String(value));
            else setPortal(String(value));
        }
    }, []);

    /**
     * Procesa un archivo adjunto (desde input, cámara o dropzone).
     * 1. Aborta análisis previo + limpia sugerencias ya aplicadas.
     * 2. Valida formato y tamaño del adjunto (límite 20 MB).
     * 3. Lanza `analyzePdf` con AbortSignal + timeout 45s + callbacks de progreso.
     * 4. Extrae candidatos (fecha, tipos y doctor) y expone en `candidates`.
     */
    const processFile = useCallback(async (file: File) => {
        clearHistory();
        clearLabRead();
        analysisCtrl.current?.abort();
        if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
        setReading(false);
        setProgress(null);
        for (const [name, value] of suggested.current) {
            if (JSON.stringify(fieldValue(name)) === value) {
                setFieldValue(name, name === 'types' ? [] : '');
            }
        }
        suggested.current = new Map();
        setCandidates({});
        clearHistory();

        if (file.size > 20 * 1024 * 1024) {
            reportFileRef.current = null;
            if (reportInputRef.current) reportInputRef.current.value = '';
            setSelectedReport(null);
            setCheckingReport(false);
            setStatus('El archivo supera el límite de 20 MB.');
            setStatusState('error');
            return;
        }

        reportFileRef.current = null;
        setSelectedReport(file);
        setCheckingReport(true);

        const controller = new AbortController();
        analysisCtrl.current = controller;
        setReading(true);
        const {signal} = controller;
        const active = () => isEditorOpen.value && analysisCtrl.current === controller && !signal.aborted;

        const timeout = setTimeout(() => {
            if (active()) {
                controller.abort();
                setReading(false);
                setCheckingReport(false);
                if (!reportFileRef.current) setSelectedReport(null);
                setStatus('La lectura tardó demasiado. Completá los datos y revisá el archivo antes de guardar.');
            }
        }, ANALYSIS_TIMEOUT_MS);
        analysisTimeout.current = timeout;

        setStatusState('');
        const detection = formRef.current?.querySelector<HTMLElement>('#detection');
        if (detection) detection.dataset.state = '';
        setStatus('Leyendo el informe…');

        try {
            await validateDocument(file);
            if (!active()) return;
            reportFileRef.current = file;
            setCheckingReport(false);
        } catch (err) {
            clearTimeout(timeout);
            if (active()) {
                setSelectedReport(null);
                setCheckingReport(false);
                setStatus(err instanceof Error ? err.message : 'Elegí un PDF, JPEG o PNG válido.');
                setStatusState('error');
                setReading(false);
            }
            return;
        }

        try {
            const found = await analyzePdf(file, signal, () => {
                if (active()) {
                    setStatus('Leyendo el texto de una imagen. Puede demorar unos segundos…');
                }
            }, (event) => {
                if (!active()) return;
                setStatus(`${event.stage === 'ocr' ? 'Analizando imagen' : 'Leyendo página'} ${event.page} de ${event.total}…`);
                setProgress(Math.round(event.progress * 100));
            }, portalNames(studies.value, portals.value));
            if (!active()) return;

            const current = editingStudy.peek();
            const suggestions = {...found};
            if (current?.sourceOrderId && !current.id && current.doctor.trim()) {
                // The report may name its signatory instead of the professional who ordered it.
                delete suggestions.doctor;
            }
            clearHistory();
            setCandidates(suggestions);
            setStatus(Object.keys(suggestions).length ? 'Revisá las sugerencias y aceptá las que correspondan.' : 'No encontramos sugerencias. Podés completar los datos manualmente.');
            setStatusState('review');
        } catch {
            if (active()) {
                setStatus('No pudimos leer el informe. Podés completar los campos y guardar el archivo.');
            }
        } finally {
            if (analysisCtrl.current === controller) {
                clearTimeout(timeout);
                setReading(false);
            }
        }
    }, [fieldValue, setFieldValue]);

    const handleReportChange = useCallback(async (event: Event) => {
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;
        input.value = '';
        await processFile(file);
    }, [processFile]);

    const handleFileDrop = useCallback(async (file: File) => {
        await processFile(file);
    }, [processFile]);

    const handlePhotoPages = async (photos: readonly PhotoPage[]): Promise<boolean> => {
        clearHistory();
        clearLabRead();
        analysisCtrl.current?.abort();
        if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
        const controller = new AbortController();
        analysisCtrl.current = controller;
        const {signal} = controller;
        const generation = editorGeneration.current;
        const active = () => isEditorOpen.value && generation === editorGeneration.current &&
            analysisCtrl.current === controller && !signal.aborted;
        setCheckingReport(true);
        setReading(false);
        setProgress(null);
        setStatusState('');
        setStatus('Creando el PDF con tus fotos…');
        try {
            const file = await createPhotoPagesPdf(photos, signal);
            if (!active()) return false;
            void processFile(file);
            return true;
        } catch (err) {
            if (active()) {
                setStatus(err instanceof Error ? err.message : 'No se pudo crear el PDF.');
                setStatusState('error');
            }
            return false;
        } finally {
            if (active()) setCheckingReport(false);
        }
    };

    const handleTypeChange = useCallback(() => {
        const selected = [...(formRef.current?.querySelectorAll<HTMLInputElement>('[name="types"]:checked') ?? [])].map(input => input.value);
        const first = formRef.current?.querySelector<HTMLInputElement>('[name=types]');
        first?.setCustomValidity(selected.length ? '' : 'Elegí al menos un tipo de estudio.');
        setTypes(selected);
        suggested.current.delete('types');
    }, []);

    /**
     * Crea operación nueva sin perder datos del estudio actual.
     * Solo online; valida fecha, tipo; guarda en Drive; actualiza signal `operations`
     * y setea `operationId` en el borrador. Verifica token antes/después.
     */
    const createOperation = useCallback(async () => {
        const form = formRef.current;
        if (!form || operationBusy) return;
        if (!isLocalDemo.value && !navigator.onLine) {
            setOperationError('Sin conexión, creá la operación desde la vista Operaciones y vinculala después de sincronizar.');
            return;
        }
        const data = new FormData(form);
        if (!isValidDate(data.get('newOperationDate'))) {
            setOperationError('Ingresá una fecha válida para la cirugía.');
            return;
        }
        if (!String(data.get('newOperationType') ?? '').trim()) {
            setOperationError('Ingresá el procedimiento.');
            return;
        }
        if (isLocalDemo.value) {
            const saved: Operation = {
                id: `demo-op-${Date.now()}`,
                name: String(data.get('newOperationName') ?? ''),
                date: String(data.get('newOperationDate') ?? ''),
                surgeon: String(data.get('newOperationSurgeon') ?? ''),
                institution: String(data.get('newOperationInstitution') ?? ''),
                type: String(data.get('newOperationType') ?? ''),
                notes: String(data.get('newOperationNotes') ?? ''),
                studyIds: [],
                color: '',
                revision: '1',
            };
            operations.value = [...operations.value, saved];
            clearHistory();
            setOperationId(saved.id);
            setCreatingOperation(false);
            return;
        }
        const generation = editorGeneration.current;
        setOperationBusy(true);
        setOperationError('');
        try {
            const token = await driveAuth.getAccessToken();
            const ownerOk = await verifyOwner();
            if (!ownerOk) {
                setOperationBusy(false);
                return;
            }
            if (await driveAuth.getAccessToken() !== token) throw new DriveSessionError();
            const saved = await driveOperationRepo.save({
                name: String(data.get('newOperationName') ?? ''),
                date: String(data.get('newOperationDate') ?? ''),
                surgeon: String(data.get('newOperationSurgeon') ?? ''),
                institution: String(data.get('newOperationInstitution') ?? ''),
                type: String(data.get('newOperationType') ?? ''),
                notes: String(data.get('newOperationNotes') ?? '')
            });
            if (await driveAuth.getAccessToken() === token && editorGeneration.current === generation && isEditorOpen.value) {
                operations.value = [...operations.value, saved];
                clearHistory();
                setOperationId(saved.id);
                setCreatingOperation(false);
            }
        } catch (err) {
            if (editorGeneration.current === generation && isEditorOpen.value) {
                if (err instanceof DriveSessionError) onSessionLost?.();
                setOperationError(err instanceof Error ? err.message : 'No se pudo guardar la operación.');
            }
        } finally {
            setOperationBusy(false);
        }
    }, [operationBusy, onSessionLost, verifyOwner]);

    const handleClose = useCallback(() => {
        analysisCtrl.current?.abort();
        clearLabRead();
        dialogRef.current?.close();
        setEditorOpen(false);
        onClose();
    }, [onClose]);

    /**
     * Cancela la lectura en curso (aborta worker + limpia timeout).
     * Mantiene archivo seleccionado y campos editados manualmente.
     */
    const cancelAnalysis = useCallback(() => {
        analysisCtrl.current?.abort();
        if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
        setReading(false);
        setStatus('Lectura cancelada. Podés completar los campos y guardar el archivo.');
    }, []);

    /**
     * Aplica sugerencia de extracción al campo correspondiente.
     * Registra en `suggested` Map para no sobrescribir si usuario edita manualmente luego.
     * Remueve la sugerencia de la UI (`candidates`).
     */
    const applySuggestion = useCallback((name: SuggestionField, value: string | string[]) => {
        remember();
        transaction.current = true;
        try { setFieldValue(name, value); } finally { transaction.current = false; }
        suggested.current.set(name, JSON.stringify(value));
        const next = {...candidatesRef.current};
        delete next[name];
        setCandidates(next);
    }, [setFieldValue]);

    /**
     * Descarta sugerencia sin aplicarla; solo la quita de la UI (`candidates`).
     * No modifica el valor del campo en el borrador.
     */
    const discardSuggestion = useCallback((name: SuggestionField) => {
        remember();
        const next = {...candidatesRef.current};
        delete next[name];
        setCandidates(next);
    }, []);

    /**
     * Resetea formulario a estado inicial (sin archivo, sin sugerencias).
     * Aborta el análisis y quita el archivo recién seleccionado.
     */
    const resetForm = useCallback(() => {
        clearHistory();
        clearLabRead();
        analysisCtrl.current?.abort();
        if (analysisTimeout.current) clearTimeout(analysisTimeout.current);
        for (const [name, value] of suggested.current) {
            if (JSON.stringify(fieldValue(name)) === value) {
                setFieldValue(name, name === 'types' ? [] : '');
            }
        }
        suggested.current = new Map();
        setCandidates({});
        clearHistory();
        reportFileRef.current = null;
        if (reportInputRef.current) reportInputRef.current.value = '';
        setSelectedReport(null);
        setCheckingReport(false);
        setReading(false);
        setProgress(null);
        setStatusState('');
        setStatus('Archivo retirado. Podés elegir otro PDF o imagen.');
    }, [fieldValue, setFieldValue]);

    /**
     * Envía formulario: arma StudyDraft y delega a onSave.
     * Incluye: file, removeReport, driveFileId/revision (si edición),
     * operationId. Bloquea durante la validación del archivo.
     */
    const handleSubmit = useCallback(async (event: Event) => {
        event.preventDefault();
        if (checkingReport) return;
        const selectedReport = reportFileRef.current ?? undefined;
        const currentStudy = editingStudy.value;
        const fields = draft.value;
        clearHistory();
        await onSave({
            title: fields.title.trim() || titleFromTypes(fields.types),
            date: fields.date.trim(),
            doctor: fields.doctor.trim(),
            specialty: fields.specialty.trim(),
            portal: fields.portal.trim(),
            viewer: fields.viewer.trim(),
            types: fields.types,
            reportName: selectedReport?.name ?? '',
            printed: fields.printed,
            file: selectedReport ?? undefined,
            removeReport: fields.removeReport,
            id: isLocalDemo.value ? (currentStudy?.id || undefined) : undefined,
            driveFileId: currentStudy?.driveFileId || undefined,
            revision: currentStudy?.revision || undefined,
            operationId: fields.operationId,
            biomarkers: cleanBiomarkers(addLabSuggestions(fields.biomarkers, selectedLabSuggestions)),
            intakeSourceId: currentStudy?.intakeSourceId,
            sourceAppointmentId: currentStudy?.sourceAppointmentId,
            sourceOrderId: currentStudy?.sourceOrderId,
        });
    }, [checkingReport, draft, onSave, selectedLabSuggestions]);

    const undo = () => {
        if (!isEditorOpen.value || scopeRef.current !== scope() || reading || checkingReport ||
            labRead.status === 'reading' || operationBusy) return;
        const previous = history.current.pop();
        if (!previous) return;
        draft.value = previous.fields;
        setCandidates(previous.candidates);
        suggested.current = previous.suggested;
        setSelectedLabSuggestions([]);
        refreshHistory(n => n + 1);
    };

    return {
        undo,
        canUndo: history.current.length > 0 && scopeRef.current === scope() && !reading && !checkingReport && labRead.status !== 'reading' && !operationBusy,
        dialogRef,
        formRef,
        reportInputRef,
        title: title || titleFromTypes(types),
        setTitle,
        date,
        setDate,
        doctor,
        setDoctor,
        specialty,
        setSpecialty,
        portal,
        setPortal,
        viewer,
        setViewer,
        types,
        setTypes,
        reading,
        progress,
        removeReport,
        printed,
        setPrinted,
        setRemoveReport,
        selectedReport,
        previewUrl,
        checkingReport,
        candidates,
        operationId,
        setOperationId,
        biomarkers,
        setBiomarkers,
        labRead,
        selectedLabSuggestions,
        setSelectedLabSuggestions,
        extractLab,
        clearLabRead,
        acceptLabSuggestions,
        creatingOperation,
        setCreatingOperation,
        operationBusy,
        operationError,
        setOperationError,
        handleReportChange,
        handlePhotoPages,
        handleFileDrop,
        handleTypeChange,
        createOperation,
        handleClose,
        cancelAnalysis,
        handleSubmit,
        applySuggestion,
        discardSuggestion,
        resetForm,
    };
}
