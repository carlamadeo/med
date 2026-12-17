/**
 * **EditorDialog** – Diálogo modal para crear o editar un estudio médico.
 *
 * Funcionalidades clave:
 * - **Adjunto PDF o imagen**: selector, cámara, validación y lectura en un worker.
 * - **Extracción asistida**: sugiere fecha, tipos, médico y título del informe.
 * - **Cancelación**: `AbortSignal` cancela worker y evita resultados tardíos.
 * - **Operaciones**: permite crear operación nueva sin perder datos del formulario actual.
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
import { driveAuth, DriveSessionError } from '@data';
import { readVerifiedStudyAttachment } from '@data/verified-study-attachment';
import { useEditor } from '../hooks/useEditor';
import { preferences } from '../state/preferencesStore';
import { useFocusTrap } from '../utils/focusTrap';
import {
  COMMON_SPECIALTIES,
  doctorNames,
  formatStudyDate,
  hasStudyAttachment,
  normalizeDoctorName,
  portalNames,
  specialtyNames,
  studyAttachmentName,
  studyTypeNames,
} from '@domain/library';
import { compareOptionLabels, todayLocal } from '@domain/utils';
import { AutocompleteTextField } from './AutocompleteTextField';
import { DocumentPreviewPane } from './DocumentPreviewPane';
import { LabJsonImport } from './LabJsonImport';
import { LabSuggestions } from './LabSuggestions';
import { OperationContactFields } from './OperationContactFields';
import { MultiSelectCombobox } from './MultiSelectCombobox';
import { PhotoPagesPicker } from './PhotoPagesPicker';
import { ConfirmActionDialog } from './ConfirmActionDialog';
import { useEffect, useRef, useState } from 'preact/hooks';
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

import type { StudyDraft } from '@domain/models';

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
  const currentReportName =
    study && hasStudyAttachment(study) && !study.pendingAttachment
      ? studyAttachmentName(study)
      : '';
  const relatedGroups = study
    ? study.types
        .map(type => ({
          type,
          items: studies.value
            .filter(item => item.id !== study.id && item.types.includes(type))
            .sort((a, b) => b.date.localeCompare(a.date)),
        }))
        .filter(group => group.items.length > 0)
    : [];

  const [isDragging, setIsDragging] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const changed = useRef(false);
  const previewRequest = useRef<AbortController | null>(null);
  const [existingPreview, setExistingPreview] = useState<File | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);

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
    createOperation,
    handleClose,
    cancelAnalysis,
    handleSubmit,
    applySuggestion,
    discardSuggestion,
    resetForm,
    undo,
    canUndo,
  } = useEditor({
    study,
    onSave,
    verifyOwner,
    onSessionLost,
    onClose,
  });

  const hasGeminiKey = Boolean(preferences.value.geminiApiKey);
  const canExtractLab = selectedReport
    ? selectedReport.type === 'application/pdf' ||
      (!selectedReport.type && /\.pdf$/i.test(selectedReport.name)) ||
      (hasGeminiKey && /^image\/(jpeg|png)$/.test(selectedReport.type))
    : Boolean(
        currentReportName &&
        study?.driveFileId &&
        !removeReport &&
        (!study.attachmentMime || hasGeminiKey)
      );
  useEffect(() => {
    setExistingPreview(null);
    setPreviewError('');
    setPreviewLoading(false);
    return () => {
      previewRequest.current?.abort();
      previewRequest.current = null;
    };
  }, [study?.id, isEditorOpen.value, selectedReport, removeReport]);
  const previewFile =
    selectedReport ?? (labRead.status === 'review' ? labRead.file : existingPreview);
  async function previewExistingReport() {
    if (!study || previewRequest.current) return;
    if (existingPreview) {
      setSplitView(prev => !prev);
      return;
    }
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreviewLoading(true);
    setPreviewError('');
    try {
      if (!navigator.onLine) throw new Error('Conectate a internet para abrir el informe.');
      if (!(await verifyOwner())) throw new DriveSessionError();
      controller.signal.throwIfAborted();
      const token = await driveAuth.getAccessToken();
      const file = await readVerifiedStudyAttachment(study, token, controller.signal);
      if ((await driveAuth.getAccessToken()) !== token) throw new DriveSessionError();
      if (controller.signal.aborted || previewRequest.current !== controller) return;
      setExistingPreview(file);
      setSplitView(true);
    } catch (error) {
      if (!controller.signal.aborted)
        setPreviewError(error instanceof Error ? error.message : 'No se pudo abrir el informe.');
    } finally {
      if (previewRequest.current === controller) {
        previewRequest.current = null;
        setPreviewLoading(false);
      }
    }
  }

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
    COMMON_SPECIALTIES
  );
  const extraDoctorNames = doctorNames(studies.value, [
    ...medicalEvents.value.map(event => event.doctor),
    ...appointments.value.map(appointment => appointment.professional),
    ...operations.value.map(operation => operation.surgeon),
  ]);
  const seenDoctors = new Set(doctorDirectory.value.map(entry => entry.key));
  const availableDoctors = [
    ...doctorDirectory.value.map(entry => entry.name),
    ...extraDoctorNames.filter(name => !seenDoctors.has(normalizeDoctorName(name))),
  ];

  useEffect(() => {
    if (isEditorOpen.value) changed.current = false;
  }, [isEditorOpen.value]);

  const requestClose = () => {
    if (busy || operationBusy) return;
    if (changed.current) setConfirmDiscard(true);
    else handleClose();
  };

  // useEditor sets initial focus, and the native dialogs restore it when they close.
  useFocusTrap(dialogRef, isEditorOpen.value && !confirmDiscard, false);

  useEffect(() => {
    if (!previewFile || !isEditorOpen.value) setSplitView(false);
  }, [previewFile, isEditorOpen.value]);

  const applyAllSuggestions = () => {
    changed.current = true;
    for (const name of ['date', 'types', 'doctor', 'portal'] as const) {
      const val = candidates[name];
      if (val) applySuggestion(name, val);
    }
  };

  return (
    <>
      <dialog
        id="editor"
        ref={dialogRef}
        className="dialog editor"
        aria-labelledby="editor-title"
        data-busy={busy ? 'true' : 'false'}
        data-split={splitView && Boolean(previewFile) ? 'true' : 'false'}
        onCancel={event => {
          event.preventDefault();
          requestClose();
        }}
      >
        <form
          ref={formRef}
          id="editor-form"
          onSubmit={handleSubmit}
          onInputCapture={() => {
            changed.current = true;
          }}
          onChangeCapture={() => {
            changed.current = true;
          }}
        >
          <div className="editor-workspace">
            <div className="editor-content">
              <fieldset
                disabled={busy || operationBusy}
                style={{ border: 0, padding: 0, margin: 0 }}
              >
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
                    onClick={requestClose}
                  >
                    <svg className="icon">
                      <use href="#i-close" />
                    </svg>
                  </button>
                </div>

                <div
                  className={`attachments report-upload dropzone ${isDragging ? 'is-dragover' : ''}`}
                  onDragOver={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(true);
                  }}
                  onDragEnter={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(true);
                  }}
                  onDragLeave={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(false);
                  }}
                  onDrop={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(false);
                    const file = e.dataTransfer?.files?.[0];
                    if (file) {
                      changed.current = true;
                      void handleFileDrop(file);
                    }
                  }}
                >
                  <div className="dropzone-header">
                    <span className="dropzone-icon" aria-hidden="true">
                      <svg className="icon">
                        <use href="#i-upload" />
                      </svg>
                    </span>
                    <div className="dropzone-text">
                      <span className="dropzone-title">
                        Arrastrá tu informe acá o elegí un archivo
                      </span>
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
                    {!isEdit && (
                      <button
                        type="button"
                        className="button quiet"
                        onClick={() => document.getElementById('editor-title-field')?.focus()}
                      >
                        Completar a mano
                      </button>
                    )}
                  </div>

                  {isEditorOpen.value && (
                    <PhotoPagesPicker
                      key={study?.id ?? 'new'}
                      disabled={checkingReport}
                      onCreate={pages => {
                        changed.current = true;
                        return handlePhotoPages(pages);
                      }}
                    />
                  )}

                  {selectedReport && (
                    <div id="selected-report" className="selected-report-card">
                      <div className="report-preview-box">
                        {previewUrl ? (
                          <img
                            src={previewUrl}
                            alt="Vista previa del informe"
                            className="report-preview-thumb"
                          />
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
                          {checkingReport
                            ? 'Validando archivo'
                            : 'Listo para revisar · todavía sin guardar'}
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
                          onClick={() => {
                            changed.current = true;
                            resetForm();
                          }}
                          aria-label="Quitar archivo seleccionado"
                        >
                          Quitar archivo seleccionado
                        </button>
                      </div>
                    </div>
                  )}
                  <p id="detection" className="hint" role="status" data-state="">
                    Buscamos fecha, tipos, profesional e institución en el informe.
                  </p>
                  {Object.keys(candidates).length > 0 && (
                    <section
                      id="extraction-suggestions"
                      className="extraction-suggestions"
                      aria-label="Sugerencias de lectura"
                    >
                      <div className="suggestions-header">
                        <div className="suggestions-title">
                          <svg className="icon" aria-hidden="true">
                            <use href="#i-scan" />
                          </svg>
                          <span>Sugerencias automáticas del informe</span>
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
                        {(['date', 'types', 'doctor', 'portal'] as const).map(name => {
                          const value = candidates[name];
                          if (!value) return null;
                          const label = {
                            date: 'Fecha',
                            types: 'Tipos',
                            doctor: 'Médico',
                            portal: 'Institución',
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
                                  onClick={() => {
                                    changed.current = true;
                                    applySuggestion(name, value);
                                  }}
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
                      <progress
                        max="100"
                        value={progress ?? undefined}
                        aria-label="Progreso de lectura del informe"
                      />
                      <button
                        type="button"
                        className="button secondary button-sm"
                        data-cancel-analysis
                        disabled={checkingReport}
                        onClick={cancelAnalysis}
                      >
                        Cancelar lectura
                      </button>
                    </div>
                  )}
                  {currentReportName && (
                    <div id="current-report">
                      <span id="current-report-name">{currentReportName}</span>
                      <label className="checkbox">
                        <input
                          name="removeReport"
                          type="checkbox"
                          checked={removeReport}
                          onChange={() => setRemoveReport(!removeReport)}
                        />
                        {study?.attachmentMime ? 'Quitar imagen actual' : 'Quitar PDF actual'}
                      </label>
                    </div>
                  )}
                  {currentReportName && !removeReport && !selectedReport && study?.driveFileId && (
                    <div className="lab-extraction-actions">
                      <button
                        type="button"
                        className="button secondary button-sm"
                        disabled={previewLoading}
                        aria-pressed={splitView}
                        onClick={() => void previewExistingReport()}
                      >
                        {previewLoading
                          ? 'Abriendo informe…'
                          : splitView
                            ? 'Ocultar documento'
                            : 'Ver documento al lado'}
                      </button>
                      {previewError && <p role="alert">{previewError}</p>}
                    </div>
                  )}
                  {canExtractLab && (
                    <div className="lab-extraction">
                      <div className="lab-extraction-actions">
                        {labRead.status === 'reading' ? (
                          <button
                            type="button"
                            className="button secondary button-sm"
                            onClick={clearLabRead}
                          >
                            Cancelar extracción
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="button secondary button-sm"
                            disabled={checkingReport}
                            onClick={() => void extractLab()}
                          >
                            Extraer resultados de laboratorio
                          </button>
                        )}
                        {!selectedReport && labRead.status === 'review' && !currentReportName && (
                          <button
                            type="button"
                            className="button secondary button-sm editor-split-toggle"
                            aria-pressed={splitView}
                            onClick={() => setSplitView(prev => !prev)}
                          >
                            {splitView ? 'Ocultar documento' : 'Ver documento al lado'}
                          </button>
                        )}
                      </div>
                      {(labRead.status === 'reading' || labRead.status === 'error') && (
                        <p className="hint" role="status">
                          {labRead.message}
                        </p>
                      )}
                      {labRead.status === 'review' && (
                        <LabSuggestions
                          suggestions={labRead.suggestions}
                          biomarkers={biomarkers}
                          selected={selectedLabSuggestions}
                          onSelect={setSelectedLabSuggestions}
                          onAdd={rows => {
                            changed.current = true;
                            acceptLabSuggestions(rows);
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>

                <div className="form-section">
                  <h3 className="form-section-title">Datos del estudio</h3>
                  <div className="two form-grid-2 study-fields-grid">
                    <div id="study-types">
                      <MultiSelectCombobox
                        label="Tipos de estudio"
                        options={studyTypeNames(availableTypes, studies.value)}
                        value={types}
                        onChange={next => {
                          changed.current = true;
                          setTypes(next);
                        }}
                        placeholder="Elegí o agregá tipos…"
                        disabled={busy || operationBusy}
                        required
                        allowCreate
                      />
                    </div>
                    <MultiSelectCombobox
                      label="Especialidad"
                      ariaLabel="Especialidad"
                      options={availableSpecialties}
                      value={specialty ? [specialty] : []}
                      onChange={([value]) => {
                        changed.current = true;
                        setSpecialty(value ?? '');
                      }}
                      placeholder="Elegí o agregá…"
                      searchPlaceholder="Filtrar o escribir una especialidad nueva…"
                      searchLabel="Filtrar o agregar especialidad"
                      searchMaxLength={120}
                      disabled={busy || operationBusy}
                      singleSelection
                      allowCreate
                    />
                  </div>
                  <div className="two form-grid-2 study-fields-grid">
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
                        const registered = visibleDoctors.value.find(
                          item => normalizeDoctorName(item.name) === key
                        );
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
                  <p className="hint" id="portal-hint">
                    Podés elegir un profesional o institución que ya usaste, o escribir uno nuevo.
                  </p>
                </div>

                <div className="form-section">
                  <h3 className="form-section-title">Opciones adicionales</h3>
                  <details
                    className="editor-advanced"
                    open={printed.report || printed.image || undefined}
                  >
                    <summary className="editor-advanced-summary">
                      <span>Copias impresas</span>
                      <span className="editor-advanced-indicator" aria-hidden="true" />
                    </summary>
                    <fieldset className="study-printed-fields">
                      <legend>Copias impresas</legend>
                      <label>
                        <input
                          type="checkbox"
                          name="printedReport"
                          checked={printed.report}
                          onChange={event => setPrinted('report', event.currentTarget.checked)}
                        />
                        Tengo el informe impreso
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          name="printedImage"
                          checked={printed.image}
                          onChange={event => setPrinted('image', event.currentTarget.checked)}
                        />
                        Tengo la imagen impresa
                      </label>
                    </fieldset>
                  </details>
                  <label className="viewer-link-field">
                    <span className="field-label">
                      Enlace al visor web <small>Opcional</small>
                    </span>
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
                  <p className="hint">
                    El enlace se abrirá directamente en el visor de tu portal médico.
                  </p>

                  <details className="editor-advanced">
                    <summary className="editor-advanced-summary">
                      <span>Vincular con operación quirúrgica</span>
                      <span className="editor-advanced-indicator" aria-hidden="true" />
                    </summary>
                    <label>
                      <span className="field-label">
                        Operación <small>Opcional</small>
                      </span>
                      <span className="select-control">
                        <select
                          id="operation-id"
                          name="operationId"
                          value={operationId}
                          onChange={event => setOperationId(event.currentTarget.value)}
                        >
                          <option value="">Sin operación</option>
                          {operations.value
                            .toSorted((a, b) => compareOptionLabels(a.name, b.name))
                            .map(op => (
                              <option key={op.id} value={op.id}>
                                {op.name}
                              </option>
                            ))}
                        </select>
                        <svg className="icon" aria-hidden="true">
                          <use href="#i-chevron-down" />
                        </svg>
                      </span>
                    </label>
                    <button
                      id="create-operation"
                      type="button"
                      className="button quiet"
                      onClick={() => {
                        setCreatingOperation(!creatingOperation);
                        setOperationError('');
                      }}
                    >
                      Crear operación nueva
                    </button>
                    {creatingOperation && (
                      <fieldset className="editor-inline-fieldset" disabled={operationBusy}>
                        <legend>Nueva operación</legend>
                        <div className="two form-grid-2">
                          <label>
                            Nombre{' '}
                            <input
                              id="new-operation-name"
                              name="newOperationName"
                              maxLength={120}
                            />
                          </label>
                          <label>
                            Fecha <input name="newOperationDate" type="date" />
                          </label>
                          <OperationContactFields inline disabled={operationBusy} />
                        </div>
                        <label>
                          Intervención <input name="newOperationType" />
                        </label>
                        <label>
                          Notas <textarea name="newOperationNotes" />
                        </label>
                        {operationError && (
                          <p className="form-error" role="alert">
                            {operationError}
                          </p>
                        )}
                        <div className="editor-inline-actions">
                          <button
                            type="button"
                            className="button quiet"
                            onClick={() => setCreatingOperation(false)}
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            className="button secondary"
                            id="save-new-operation"
                            onClick={() => void createOperation()}
                          >
                            {operationBusy ? 'Guardando…' : 'Guardar operación'}
                          </button>
                        </div>
                      </fieldset>
                    )}
                  </details>

                  <details className="editor-advanced" open={biomarkers.length > 0 || undefined}>
                    <summary className="editor-advanced-summary">
                      <span>
                        Resultados de laboratorio (biomarcadores)
                        {biomarkers.length > 0 && ` (${biomarkers.length})`}
                      </span>
                      <span className="editor-advanced-indicator" aria-hidden="true" />
                    </summary>
                    <p className="hint">
                      Cargá valores numéricos clave para ver su evolución en Laboratorio.
                    </p>
                    <datalist id="editor-biomarker-indicators">
                      {[
                        ...new Set(
                          studies.value
                            .flatMap(item => (item.biomarkers ?? []).map(b => b.indicator.trim()))
                            .filter(Boolean)
                        ),
                      ]
                        .sort(compareOptionLabels)
                        .map(name => (
                          <option key={name} value={name} />
                        ))}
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
                            setBiomarkers(prev =>
                              prev.map((item, i) =>
                                i === index ? { ...item, indicator: next } : item
                              )
                            );
                          }}
                        />
                        <input
                          type="number"
                          step="any"
                          required
                          placeholder="Valor"
                          aria-label="Valor del biomarcador"
                          value={Number.isFinite(row.value) ? row.value : ''}
                          onInput={event => {
                            const value = event.currentTarget.valueAsNumber;
                            setBiomarkers(prev =>
                              prev.map((item, i) => (i === index ? { ...item, value } : item))
                            );
                          }}
                        />
                        <input
                          type="text"
                          placeholder="Unidad (ej: mg/dL)"
                          aria-label="Unidad del biomarcador"
                          value={row.unit}
                          onInput={event => {
                            const next = event.currentTarget.value;
                            setBiomarkers(prev =>
                              prev.map((item, i) => (i === index ? { ...item, unit: next } : item))
                            );
                          }}
                        />
                        <input
                          type="text"
                          placeholder="Referencia (opcional)"
                          aria-label="Referencia del biomarcador"
                          value={row.reference ?? ''}
                          onInput={event => {
                            const next = event.currentTarget.value;
                            setBiomarkers(prev =>
                              prev.map((item, i) =>
                                i === index ? { ...item, reference: next || undefined } : item
                              )
                            );
                          }}
                        />
                        <button
                          type="button"
                          className="icon-button episode-row-remove"
                          aria-label={`Quitar indicador ${row.indicator || index + 1}`}
                          onClick={() => {
                            changed.current = true;
                            setBiomarkers(prev => prev.filter((_, i) => i !== index));
                          }}
                        >
                          <svg className="icon" aria-hidden="true">
                            <use href="#i-close" />
                          </svg>
                        </button>
                        {row.source && (
                          <label className="checkbox biomarker-review">
                            <input
                              type="checkbox"
                              checked={!row.source.pendingReview}
                              onChange={event => {
                                const pendingReview = !event.currentTarget.checked;
                                changed.current = true;
                                setBiomarkers(prev =>
                                  prev.map((item, i) =>
                                    i === index && item.source
                                      ? { ...item, source: { ...item.source, pendingReview } }
                                      : item
                                  )
                                );
                              }}
                            />
                            Revisado
                            {row.source.page
                              ? ` · Página ${row.source.page} del informe original`
                              : ''}
                          </label>
                        )}
                      </div>
                    ))}
                    <div className="lab-extraction-actions">
                      <button
                        type="button"
                        className="button secondary button-sm"
                        onClick={() => {
                          changed.current = true;
                          setBiomarkers(prev => [
                            ...prev,
                            { indicator: '', value: Number.NaN, unit: '' },
                          ]);
                        }}
                      >
                        + Indicador
                      </button>
                      <LabJsonImport
                        editorOpen={isEditorOpen.value}
                        biomarkers={biomarkers}
                        onAdd={rows => {
                          changed.current = true;
                          acceptLabSuggestions(rows);
                        }}
                      />
                    </div>
                  </details>
                </div>

                {relatedGroups.length > 0 && (
                  <section className="editor-related" aria-label="Estudios relacionados">
                    {relatedGroups.map(({ type, items }) => (
                      <div key={type}>
                        <h3>Otros estudios de {type}</h3>
                        <p>
                          {items.length} {items.length === 1 ? 'estudio' : 'estudios'}, ordenados
                          por fecha
                        </p>
                        <ul>
                          {items.map(item => (
                            <li key={item.id}>
                              <span>
                                {item.title}
                                {item.syncStatus &&
                                  ` · ${item.syncStatus === 'conflict' ? 'Requiere revisión' : item.syncStatus === 'failed' ? 'No se puede sincronizar' : 'Pendiente de sincronización'}`}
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
            {splitView && previewFile && (
              <aside className="editor-split-preview" aria-label="Vista previa del informe">
                <DocumentPreviewPane
                  file={previewFile}
                  title={selectedReport?.name ?? currentReportName}
                />
              </aside>
            )}
          </div>
          <p className="form-error" id="form-error" role="alert" hidden={!error}>
            {error}
          </p>
          <button
            type="button"
            className="button secondary reconnect"
            hidden={!reconnectRequired}
            onClick={onReconnect}
          >
            Reconectar Google Drive
          </button>
          <div className="dialog-actions">
            <button type="button" className="button secondary" disabled={!canUndo || busy} onClick={undo}>
              Deshacer cambio
            </button>
            <button type="button" className="button secondary" data-close onClick={requestClose}>
              Cancelar
            </button>
            <button
              type="submit"
              className="button primary"
              id="save"
              disabled={busy || reconnectRequired || checkingReport}
            >
              {busy ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Guardar estudio'}
            </button>
          </div>
        </form>
      </dialog>
      <ConfirmActionDialog
        open={confirmDiscard}
        title="¿Descartar cambios?"
        message="Los cambios de este estudio todavía no se guardaron."
        closeBeforeConfirm
        confirmLabel="Descartar cambios"
        cancelLabel="Seguir editando"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          handleClose();
        }}
      />
    </>
  );
}
