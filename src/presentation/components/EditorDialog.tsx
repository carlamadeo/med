/**
 * **EditorDialog** – Diálogo modal para crear o editar un estudio médico.
 *
 * Funcionalidades clave:
 * - **Adjunto PDF o imagen**: selector, cámara, validación y lectura en un worker.
 * - **Extracción asistida**: sugiere fecha, tipos, médico y título del informe.
 * - **Cancelación**: `AbortSignal` cancela worker y evita resultados tardíos.
 * - **Operaciones**: permite crear operación nueva sin perder datos del formulario actual.
 * - **Documentos vinculados**: reusa adjuntos de otros estudios sin duplicar.
 * - **Reconexión**: muestra el botón cuando falla una operación en Drive y conserva el borrador editable.
 *
 * Estado:
 * - Recibe `editingStudy` (signal) para saber si es edición o creación.
 * - Delega lógica de formulario/lectura a hook `useEditor`.
 * - `portalNames` (domain) sugiere instituciones ya usadas.
 *
 * Props:
 * - `onClose`: cierra diálogo y limpia estado (`resetForm` en hook).
 * - `error`: mensaje de error global (p.ej. conflicto de revisión).
 * - `busy`: loading global (guarda estudio).
 * - `availableTypes`: catálogo de tipos desde `study-types.ts`.
 * - `onSave(draft)`: persistencia (Drive online / Outbox offline).
 * - `verifyOwner()`: confirma que la cuenta actual coincide con la del borrador.
 * - `reconnectRequired`: true si una acción del editor requiere reconectar Drive.
 * - `onReconnect`: inicia flujo OAuth.
 *
 * Accesibilidad:
 * - `<dialog>` nativo con `aria-labelledby` dinámico.
 * - `role="alert"` en errores y progreso.
 * - Focus trap via `useFocusTrap` (hook).
 * - Navegación por teclado completa.
 *
 * @example
 * ```tsx
 * <EditorDialog
 *   onClose={closeEditor}
 *   error={saveError}
 *   busy={saving}
 *   availableTypes={types}
 *   onSave={handleSave}
 *   verifyOwner={checkOwner}
 *   reconnectRequired={reconnectRequired}
 *   onReconnect={reconnect}
 * />
 * ```
 */
import {useEditor} from '../hooks/useEditor';
import {useFocusTrap} from '../utils/focusTrap';
import {
    COMMON_SPECIALTIES, doctorNames, formatStudyDate, hasStudyAttachment, normalizeDoctorName,
    portalNames, specialtyNames, studyAttachmentName, studyTypeNames,
} from '@domain/library';
import {compareOptionLabels, matchesWordPrefix, normalize, todayLocal} from '@domain/utils';
import {AutocompleteTextField} from './AutocompleteTextField';
import {DocumentPreviewPane} from './DocumentPreviewPane';
import {OperationContactFields} from './OperationContactFields';
import {MultiSelectCombobox} from './MultiSelectCombobox';
import {PhotoPagesPicker} from './PhotoPagesPicker';
import {useEffect, useState} from 'preact/hooks';
import {
    appointments,
    doctorDirectory,
    editingStudy,
    studies,
    operations,
    medicalEvents,
    portals,
    visibleDoctors,
    isEditorOpen,
} from '../state/store';

import type {StudyDraft} from '@domain/models';

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Test-only: allow setting types programmatically for e2e tests
let _testOnlySetTypes: ((types: string[]) => void) | null = null;
export const __testOnlySetTypes = (callback: (setTypes: (types: string[]) => void) => void) => {
    if (_testOnlySetTypes) callback(_testOnlySetTypes);
};
export const __testOnlyClearTypes = () => {
    _testOnlySetTypes = null;
};

interface EditorDialogProps {
    onClose: () => void;
    error: string | null;
    busy: boolean;
    availableTypes: string[];
    onSave: (draft: StudyDraft) => Promise<void>;
    verifyOwner: () => Promise<boolean>;
    reconnectRequired?: boolean;
    onSessionLost?: () => void;
    onReconnect?: () => void;
}

export function EditorDialog({
                                 onClose,
                                 error,
                                 busy,
                                 availableTypes,
                                 onSave,
                                 verifyOwner,
                                 reconnectRequired = false,
                                 onSessionLost,
                                 onReconnect,
                             }: EditorDialogProps) {
    const study = editingStudy.value;
    const isEdit = Boolean(study && (study.driveFileId || study.id));
    const currentReportName = study && hasStudyAttachment(study) && !study.pendingAttachment ? studyAttachmentName(study) : '';
    const relatedGroups = study ? study.types.map((type) => ({
        type,
        items: studies.value.filter((item) => item.id !== study.id && item.types.includes(type))
            .sort((a, b) => b.date.localeCompare(a.date)),
    })).filter((group) => group.items.length > 0) : [];

    const [isDragging, setIsDragging] = useState(false);
    const [docQuery, setDocQuery] = useState('');
    const [splitView, setSplitView] = useState(false);

    const {
        dialogRef,
        formRef,
        reportInputRef,
        title,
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
        setRemoveReport,
        printed,
        setPrinted,
        selectedReport,
        previewUrl,
        checkingReport,
        candidates,
        operationId,
        setOperationId,
        documentIds,
        setDocumentIds,
        biomarkers,
        setBiomarkers,
        creatingOperation,
        setCreatingOperation,
        operationBusy,
        operationError,
        setOperationError,
        handleReportChange,
        handlePhotoPages,
        handleFileDrop,
        createOperation,
        handleClose,
        cancelAnalysis,
        handleSubmit,
        applySuggestion,
        discardSuggestion,
        resetForm,
    } = useEditor({
        study,
        onSave,
        verifyOwner,
        onSessionLost,
        onClose,
    });

    // Test-only: expose setTypes for e2e tests
    useEffect(() => {
        _testOnlySetTypes = setTypes;
        return () => {
            _testOnlySetTypes = null;
        };
    }, [setTypes]);

    const availablePortals = portalNames(studies.value, portals.value);
    const availableSpecialties = specialtyNames(
        [...studies.value, ...medicalEvents.value, ...visibleDoctors.value],
        COMMON_SPECIALTIES,
    );
    const extraDoctorNames = doctorNames(studies.value, [
        ...medicalEvents.value.map((event) => event.doctor),
        ...appointments.value.map((appointment) => appointment.professional),
        ...operations.value.map((operation) => operation.surgeon),
    ]);
    const seenDoctors = new Set(doctorDirectory.value.map((entry) => entry.key));
    const availableDoctors = [
        ...doctorDirectory.value.map((entry) => entry.name),
        ...extraDoctorNames.filter((name) => !seenDoctors.has(normalizeDoctorName(name))),
    ];

    useFocusTrap(dialogRef, isEditorOpen.value);

    useEffect(() => {
        if (!selectedReport || !isEditorOpen.value) setSplitView(false);
    }, [selectedReport, isEditorOpen.value]);

    const applyAllSuggestions = () => {
        for (const name of ['date', 'types', 'doctor', 'portal'] as const) {
            const val = candidates[name];
            if (val) applySuggestion(name, val);
        }
    };

    return (
        <dialog
            id="editor"
            ref={dialogRef}
            className="dialog editor"
            aria-labelledby="editor-title"
            data-busy={busy ? 'true' : 'false'}
            data-split={splitView && Boolean(selectedReport) ? 'true' : 'false'}
            onCancel={(event) => {
                if (busy || operationBusy) event.preventDefault();
            }}
        >
            <form ref={formRef} id="editor-form" onSubmit={handleSubmit}>
                <div className="editor-workspace">
                <div className="editor-content">
                    <fieldset disabled={busy || operationBusy}
                              style={{border: 0, padding: 0, margin: 0}}>
                        <div className="dialog-heading">
                            <div>
                                <p className="eyebrow">Biblioteca</p>
                                <h2 id="editor-title">{isEdit ? 'Editar estudio' : 'Agregar estudio'}</h2>
                                <p>
                                    {study?.sourceAppointmentId
                                        ? 'Cargando el resultado vinculado a una orden médica.'
                                        : 'Adjuntá un informe para recibir sugerencias o completá los datos a mano.'}
                                </p>
                            </div>
                            <button
                                type="button"
                                className="icon-button"
                                data-close
                                aria-label="Cerrar"
                                onClick={handleClose}
                            >
                                <svg className="icon">
                                    <use href="#i-close"/>
                                </svg>
                            </button>
                        </div>

                        <div
                            className={`attachments report-upload dropzone ${isDragging ? 'is-dragover' : ''}`}
                            onDragOver={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setIsDragging(true);
                            }}
                            onDragEnter={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setIsDragging(true);
                            }}
                            onDragLeave={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setIsDragging(false);
                            }}
                            onDrop={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setIsDragging(false);
                                const file = e.dataTransfer?.files?.[0];
                                if (file) {
                                    void handleFileDrop(file);
                                }
                            }}
                        >
                            <div className="dropzone-header">
                            <span className="dropzone-icon" aria-hidden="true">
                                <svg className="icon"><use href="#i-upload"/></svg>
                            </span>
                                <div className="dropzone-text">
                                    <span className="dropzone-title">Arrastrá tu informe acá o elegí un archivo</span>
                                    <small>PDF, JPEG o PNG · hasta 20 MB · opcional</small>
                                </div>
                            </div>

                            <div className="dropzone-actions">
                                <label className="button secondary dropzone-button">
                                    <span>Seleccionar archivo</span>
                                    <input
                                        ref={reportInputRef}
                                        name="report"
                                        type="file"
                                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                        onChange={handleReportChange}
                                        tabIndex={0}
                                    />
                                </label>
                                <label className="button ghost dropzone-camera-button">
                                    <span>Tomar foto</span>
                                    <input
                                        name="camera-report"
                                        type="file"
                                        accept="image/jpeg,image/png"
                                        capture="environment"
                                        onChange={handleReportChange}
                                    />
                                </label>
                            </div>

                            {isEditorOpen.value &&
                                <PhotoPagesPicker key={study?.id ?? 'new'} disabled={checkingReport}
                                                  onCreate={handlePhotoPages}/>}

                            {selectedReport && (
                                <div id="selected-report" className="selected-report-card">
                                    <div className="report-preview-box">
                                        {previewUrl ? (
                                            <img src={previewUrl} alt="Vista previa del informe"
                                                 className="report-preview-thumb"/>
                                        ) : (
                                            <div className="report-preview-badge" aria-hidden="true">
                                                <span>PDF</span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="selected-report-info">
                                        <p className="selected-report-name">{selectedReport.name}</p>
                                        <p className="selected-report-meta">
                                            {formatFileSize(selectedReport.size)}
                                            {' · '}
                                            {checkingReport ? 'Validando archivo' : 'Listo para revisar · todavía sin guardar'}
                                        </p>
                                    </div>
                                    <div className="selected-report-actions">
                                        <button
                                            type="button"
                                            className="button secondary button-sm editor-split-toggle"
                                            aria-pressed={splitView}
                                            onClick={() => setSplitView(prev => !prev)}
                                        >
                                            {splitView ? 'Ocultar documento' : 'Ver documento al lado'}
                                        </button>
                                        <button
                                            type="button"
                                            className="button quiet"
                                            data-remove-selected-report
                                            onClick={resetForm}
                                            aria-label="Quitar archivo seleccionado"
                                        >
                                            Quitar archivo seleccionado
                                        </button>
                                    </div>
                                </div>
                            )}
                            <p id="detection" className="hint" role="status" data-state="">Buscamos fecha, tipos,
                                profesional e institución en el informe.</p>
                            {Object.keys(candidates).length > 0 && (
                                <section id="extraction-suggestions" className="extraction-suggestions"
                                         aria-label="Sugerencias de lectura">
                                    <div className="suggestions-header">
                                        <div className="suggestions-title">
                                            <svg className="icon" aria-hidden="true">
                                                <use href="#i-scan"/>
                                            </svg>
                                            <span>Sugerencias del informe</span>
                                        </div>
                                        {Object.keys(candidates).length > 1 && (
                                            <button
                                                type="button"
                                                className="button quiet text-btn"
                                                onClick={applyAllSuggestions}
                                            >
                                                Aceptar todas
                                            </button>
                                        )}
                                    </div>
                                    <p className="hint">Estas sugerencias no se guardan hasta que las aceptes.</p>
                                    <div className="suggestions-grid">
                                        {(['date', 'types', 'doctor', 'portal'] as const).map((name) => {
                                            const value = candidates[name];
                                            if (!value) return null;
                                            const label = {
                                                date: 'Fecha',
                                                types: 'Tipos',
                                                doctor: 'Médico',
                                                portal: 'Institución'
                                            }[name];
                                            return (
                                                <div key={name} className="suggestion-chip">
                                                    <div className="suggestion-info">
                                                        <span className="suggestion-label">{label}</span>
                                                        <strong className="suggestion-val">
                                                            {Array.isArray(value) ? value.join(', ') : value}
                                                        </strong>
                                                    </div>
                                                    <div className="suggestion-actions">
                                                        <button
                                                            type="button"
                                                            className="button secondary sm-btn"
                                                            data-accept-suggestion={name}
                                                            onClick={() => applySuggestion(name, value)}
                                                        >
                                                            Aceptar {label.toLowerCase()}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="button quiet sm-btn"
                                                            onClick={() => discardSuggestion(name)}
                                                        >
                                                            Descartar {label.toLowerCase()}
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </section>
                            )}
                            {reading && (
                                <div className="analysis-progress" aria-busy="true">
                                    <progress max="100" value={progress ?? undefined}
                                              aria-label="Progreso de lectura del informe"/>
                                    <button type="button" className="button secondary button-sm" data-cancel-analysis
                                            disabled={checkingReport} onClick={cancelAnalysis}>Cancelar lectura
                                    </button>
                                </div>
                            )}
                            {currentReportName && (
                                <div id="current-report">
                                    <span id="current-report-name">{currentReportName}</span>
                                    <label className="checkbox">
                                        <input name="removeReport" type="checkbox" checked={removeReport}
                                               onChange={() => setRemoveReport(!removeReport)}/>
                                        {study?.attachmentMime ? 'Quitar imagen actual' : 'Quitar PDF actual'}
                                    </label>
                                </div>
                            )}
                        </div>

                        <div className="form-section">
                            <fieldset className="study-printed-fields">
                                <legend className="form-section-title">Copias impresas</legend>
                                <label>
                                    <input type="checkbox" name="printedReport" checked={printed.report}
                                           onChange={event => setPrinted('report', event.currentTarget.checked)}/>
                                    Tengo el informe impreso
                                </label>
                                <label>
                                    <input type="checkbox" name="printedImage" checked={printed.image}
                                           onChange={event => setPrinted('image', event.currentTarget.checked)}/>
                                    Tengo la imagen impresa
                                </label>
                            </fieldset>
                        </div>

                        <div className="form-section">
                            <h3 className="form-section-title">Datos del estudio</h3>
                            <div className="two form-grid-2">
                                <label>
                                    Nombre del estudio
                                    <input
                                        id="editor-title-field"
                                        name="title"
                                        value={title}
                                        onInput={(e: Event) => {
                                            setTitle((e.currentTarget as HTMLInputElement).value);
                                        }}
                                        maxLength={160}
                                        placeholder="Ej. Ecografía abdominal"
                                        required
                                    />
                                </label>
                                <label>
                                    Fecha del estudio
                                    <input
                                        id="editor-date-field"
                                        name="date"
                                        type="date"
                                        value={date}
                                        onInput={(e: Event) => {
                                            setDate((e.currentTarget as HTMLInputElement).value);
                                        }}
                                        min="1900-01-01"
                                        max={todayLocal()}
                                        required
                                    />
                                </label>
                            </div>
                            <fieldset id="study-types" className="study-types" aria-describedby="types-hint">
                                <legend>Tipos de estudio</legend>
                                <p className="hint" id="types-hint">Elegí uno o varios para clasificar y filtrar en tu
                                    archivo.</p>
                                <MultiSelectCombobox
                                    options={studyTypeNames(availableTypes, studies.value)}
                                    value={types}
                                    onChange={setTypes}
                                    placeholder="Elegí o agregá tipos…"
                                    required
                                    allowCreate
                                    ariaDescribedBy="types-hint"
                                />
                            </fieldset>
                            <AutocompleteTextField
                                name="specialty"
                                label="Especialidad"
                                value={specialty}
                                onChange={setSpecialty}
                                options={availableSpecialties}
                                placeholder="Elegí o escribí una especialidad"
                                listId="study-specialty-options"
                            />
                        </div>

                        <div className="form-section">
                            <h3 className="form-section-title">Profesional e institución</h3>
                            <div className="two form-grid-2">
                                <AutocompleteTextField
                                    name="doctor"
                                    label="Médico o profesional"
                                    value={doctor}
                                    onChange={setDoctor}
                                    onSelect={option => {
                                        const key = normalizeDoctorName(option.value);
                                        const registered = visibleDoctors.value.find(item => normalizeDoctorName(item.name) === key);
                                        if (!specialty && registered?.specialty) setSpecialty(registered.specialty);
                                    }}
                                    options={availableDoctors}
                                    placeholder="Ej. Dra. Ana Pérez"
                                    listId="doctor-options"
                                />
                                <AutocompleteTextField
                                    name="portal"
                                    label="Portal o institución"
                                    value={portal}
                                    onChange={setPortal}
                                    options={availablePortals}
                                    placeholder="Escribí o elegí una institución"
                                    listId="portal-options"
                                    ariaDescribedBy="portal-hint"
                                />
                            </div>
                            <p className="hint" id="portal-hint">Podés elegir un profesional o institución que ya
                                usaste, o escribir uno nuevo.</p>
                        </div>

                        <div className="form-section">
                            <h3 className="form-section-title">Opciones adicionales</h3>
                            <label className="viewer-link-field">
                                <span className="field-label">Enlace al visor web <small>Opcional</small></span>
                                <input
                                    name="viewer"
                                    type="url"
                                    inputmode="url"
                                    value={viewer}
                                    onInput={(e: Event) => setViewer((e.currentTarget as HTMLInputElement).value)}
                                    maxLength={5000}
                                    placeholder="https://miportal.com/visor/…"
                                />
                            </label>
                            <p className="hint">El enlace se abrirá directamente en el visor de tu portal médico.</p>

                            <details className="editor-advanced">
                                <summary className="editor-advanced-summary">
                                    <span>Vincular con operación quirúrgica</span>
                                    <span className="editor-advanced-indicator" aria-hidden="true"/>
                                </summary>
                                <label><span className="field-label">Operación <small>Opcional</small></span>
                                    <span className="select-control">
                                    <select id="operation-id" name="operationId" value={operationId}
                                            onChange={(event) => setOperationId(event.currentTarget.value)}>
                                        <option value="">Sin operación</option>
                                        {operations.value.toSorted((a, b) => compareOptionLabels(a.name, b.name)).map(op => (
                                            <option key={op.id} value={op.id}>{op.name}</option>
                                        ))}
                                    </select>
                                    <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                                </span>
                                </label>
                                <button id="create-operation" type="button" className="button quiet" onClick={() => {
                                    setCreatingOperation(!creatingOperation);
                                    setOperationError('');
                                }}>Crear operación nueva
                                </button>
                                {creatingOperation &&
                                    <fieldset className="editor-inline-fieldset" disabled={operationBusy}>
                                        <legend>Nueva operación</legend>
                                        <div className="two form-grid-2">
                                            <label>Nombre <input id="new-operation-name" name="newOperationName"
                                                                 maxLength={120}/></label>
                                            <label>Fecha <input name="newOperationDate" type="date"/></label>
                                            <OperationContactFields inline disabled={operationBusy}/>
                                        </div>
                                        <label>Intervención <input name="newOperationType"/></label>
                                        <label>Notas <textarea name="newOperationNotes"/></label>
                                        {operationError && <p className="form-error" role="alert">{operationError}</p>}
                                        <div className="editor-inline-actions">
                                            <button type="button" className="button quiet"
                                                    onClick={() => setCreatingOperation(false)}>Cancelar
                                            </button>
                                            <button type="button" className="button secondary" id="save-new-operation"
                                                    onClick={() => void createOperation()}>{operationBusy ? 'Guardando…' : 'Guardar operación'}</button>
                                        </div>
                                    </fieldset>}
                            </details>

                            <details className="editor-advanced">
                                <summary className="editor-advanced-summary">
                                    <span>
                                        Vincular documentos de otros estudios
                                        {documentIds.length > 0 && ` (${documentIds.length})`}
                                    </span>
                                    <span className="editor-advanced-indicator" aria-hidden="true"/>
                                </summary>
                                {(() => {
                                    const linkableDocs = studies.value
                                        .filter((item) => item.id !== study?.id && hasStudyAttachment(item) && !item.pendingAttachment)
                                        .sort((a, b) => b.date.localeCompare(a.date));
                                    const availableDocIds = new Set(linkableDocs.map((item) => item.id));
                                    const missingDocs = documentIds
                                        .filter((id) => !availableDocIds.has(id))
                                        .map((id) => ({
                                            id,
                                            title: 'Documento asociado no disponible',
                                            reportName: '',
                                            doctor: '',
                                            portal: '',
                                            date: '',
                                        }));
                                    const allDocs = [...linkableDocs, ...missingDocs];
                                    const q = normalize(docQuery);
                                    const filteredDocs = q
                                        ? allDocs.filter((item) =>
                                            matchesWordPrefix(normalize(`${item.title} ${item.reportName} ${item.doctor} ${item.portal} ${item.date}`), q))
                                        : allDocs;
                                    if (allDocs.length === 0) {
                                        return <p className="hint">Todavía no hay otros estudios con archivo adjunto para vincular.</p>;
                                    }
                                    return (
                                        <div className="event-related-panel">
                                            <input
                                                type="search"
                                                aria-label="Buscar documentos de otros estudios"
                                                placeholder="Buscar por nombre, profesional o fecha…"
                                                value={docQuery}
                                                onInput={(e) => setDocQuery(e.currentTarget.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') e.preventDefault();
                                                }}
                                            />
                                            {filteredDocs.length > 0 ? (
                                                <div className="event-related-options">
                                                    {filteredDocs.map((doc) => (
                                                        <label key={doc.id}>
                                                            <input
                                                                type="checkbox"
                                                                checked={documentIds.includes(doc.id)}
                                                                onChange={(e) => {
                                                                    const checked = e.currentTarget.checked;
                                                                    setDocumentIds((prev) =>
                                                                        checked
                                                                            ? (prev.includes(doc.id) ? prev : [...prev, doc.id])
                                                                            : prev.filter((id) => id !== doc.id),
                                                                    );
                                                                }}
                                                            />
                                                            <span>{doc.date ? `${doc.title} · ${formatStudyDate(doc.date)}` : doc.title}</span>
                                                        </label>
                                                    ))}
                                                </div>
                                            ) : (
                                                <p className="event-related-empty" role="status">Sin coincidencias</p>
                                            )}
                                        </div>
                                    );
                                })()}
                            </details>

                            <details className="editor-advanced" open={biomarkers.length > 0 || undefined}>
                                <summary className="editor-advanced-summary">
                                    <span>
                                        Resultados de laboratorio (biomarcadores)
                                        {biomarkers.length > 0 && ` (${biomarkers.length})`}
                                    </span>
                                    <span className="editor-advanced-indicator" aria-hidden="true"/>
                                </summary>
                                <p className="hint">Cargá valores numéricos clave para ver su evolución en Laboratorio.</p>
                                <datalist id="editor-biomarker-indicators">
                                    {[...new Set(studies.value.flatMap(item => (item.biomarkers ?? []).map(b => b.indicator.trim())).filter(Boolean))]
                                        .sort(compareOptionLabels)
                                        .map(name => <option key={name} value={name}/>)}
                                </datalist>
                                {biomarkers.map((row, index) => (
                                    <div key={index} className="biomarker-row">
                                        <input
                                            type="text"
                                            list="editor-biomarker-indicators"
                                            placeholder="Indicador (ej: Glucemia)"
                                            aria-label="Indicador del biomarcador"
                                            value={row.indicator}
                                            onInput={event => {
                                                const next = event.currentTarget.value;
                                                setBiomarkers(prev => prev.map((item, i) => i === index ? {...item, indicator: next} : item));
                                            }}
                                        />
                                        <input
                                            type="number"
                                            step="any"
                                            placeholder="Valor"
                                            aria-label="Valor del biomarcador"
                                            value={Number.isFinite(row.value) ? row.value : ''}
                                            onInput={event => {
                                                const parsed = Number(event.currentTarget.value);
                                                setBiomarkers(prev => prev.map((item, i) => i === index ? {...item, value: Number.isFinite(parsed) ? parsed : Number.NaN} : item));
                                            }}
                                        />
                                        <input
                                            type="text"
                                            placeholder="Unidad (ej: mg/dL)"
                                            aria-label="Unidad del biomarcador"
                                            value={row.unit}
                                            onInput={event => {
                                                const next = event.currentTarget.value;
                                                setBiomarkers(prev => prev.map((item, i) => i === index ? {...item, unit: next} : item));
                                            }}
                                        />
                                        <input
                                            type="text"
                                            placeholder="Referencia (opcional)"
                                            aria-label="Referencia del biomarcador"
                                            value={row.reference ?? ''}
                                            onInput={event => {
                                                const next = event.currentTarget.value;
                                                setBiomarkers(prev => prev.map((item, i) => i === index ? {...item, reference: next || undefined} : item));
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="icon-button episode-row-remove"
                                            aria-label={`Quitar indicador ${row.indicator || index + 1}`}
                                            onClick={() => setBiomarkers(prev => prev.filter((_, i) => i !== index))}
                                        >
                                            <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                                        </button>
                                    </div>
                                ))}
                                <button
                                    type="button"
                                    className="button secondary button-sm"
                                    onClick={() => setBiomarkers(prev => [...prev, {indicator: '', value: Number.NaN, unit: ''}])}
                                >
                                    + Indicador
                                </button>
                            </details>
                        </div>

                        {relatedGroups.length > 0 && (
                            <section className="editor-related" aria-label="Estudios relacionados">
                                {relatedGroups.map(({type, items}) => (
                                    <div key={type}>
                                        <h3>Otros estudios de {type}</h3>
                                        <p>{items.length} {items.length === 1 ? 'estudio' : 'estudios'}, ordenados por
                                            fecha</p>
                                        <ul>
                                            {items.map((item) => (
                                                <li key={item.id}>
                                                <span>
                                                    {item.title}
                                                    {item.syncStatus && ` · ${item.syncStatus === 'conflict' ? 'Requiere revisión' : item.syncStatus === 'failed' ? 'No se puede sincronizar' : 'Pendiente de sincronización'}`}
                                                </span>
                                                    <time dateTime={item.date}>{formatStudyDate(item.date)}</time>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                ))}
                            </section>
                        )}
                    </fieldset>
                </div>
                {splitView && selectedReport && (
                    <aside className="editor-split-preview" aria-label="Vista previa del informe">
                        <DocumentPreviewPane file={selectedReport} title={selectedReport.name}/>
                    </aside>
                )}
                </div>
                <p className="form-error" id="form-error" role="alert" hidden={!error}>{error}</p>
                <button type="button" className="button secondary reconnect" hidden={!reconnectRequired}
                        onClick={onReconnect}>Reconectar Google Drive
                </button>
                <div className="dialog-actions">
                    <button type="button" className="button secondary" data-close onClick={handleClose}>
                        Cancelar
                    </button>
                    <button type="submit" className="button primary" id="save"
                            disabled={busy || reconnectRequired || checkingReport}>
                        {busy ? 'Guardando…' : (isEdit ? 'Guardar cambios' : 'Guardar estudio')}
                    </button>
                </div>
            </form>
        </dialog>
    );
}
