import { useEffect, useRef, useState } from 'preact/hooks';
import { DriveConflictError, DriveSessionError, driveAuth, driveClient } from '@data';
import { extractLabFromDocument } from '@data/pdf-analysis';
import { readVerifiedStudyAttachment } from '@data/verified-study-attachment';
import { planLabImport, type LabSuggestion } from '@domain/lab-extraction';
import { formatStudyDate } from '@domain/library';
import type { Biomarker, Study } from '@domain/models';
import { useFocusTrap, useModalDialog } from '../utils/focusTrap';
import { preferences } from '../state/preferencesStore';
import { saveLabBatch } from '../utils/studyBatch';

interface ReportResult {
  study: Study;
  imported: Biomarker[];
  needsReview: LabSuggestion[];
  include: boolean;
  message: string;
}

interface LabBatchDialogProps {
  studies: Study[];
  onClose: () => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof DriveConflictError) {
    return 'El estudio cambió en Drive. Actualizá la biblioteca y volvé a leerlo.';
  }
  return error instanceof Error ? error.message : 'No se pudo procesar el informe.';
}

export function LabBatchDialog({ studies, onClose }: LabBatchDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reading = useRef<AbortController | null>(null);
  const owner = useRef('');
  const saving = useRef(false);
  const [scope, setScope] = useState(studies.length > 10 ? 'sample' : 'all');
  const [phase, setPhase] = useState<'setup' | 'reading' | 'review' | 'saving' | 'done'>('setup');
  const [reports, setReports] = useState<ReportResult[]>([]);
  const [progress, setProgress] = useState({ completed: 0, total: 0, detail: '' });
  const [error, setError] = useState('');
  const [saveSummary, setSaveSummary] = useState('');
  const chosen = reports.filter(report => report.include);
  const resultCount = chosen.reduce((total, report) => total + report.imported.length, 0);
  const reviewCount = reports.reduce((total, report) => total + report.needsReview.length, 0);

  useModalDialog(dialog, true);
  useFocusTrap(dialog);
  useEffect(
    () => () => {
      reading.current?.abort();
      reading.current = null;
    },
    []
  );
  useEffect(
    () =>
      driveAuth.onAuthChange(signedIn => {
        if (!signedIn || (owner.current && driveAuth.cachedAccountId() !== owner.current))
          onClose();
      }),
    [onClose]
  );

  async function scan() {
    if (reading.current) return;
    const controller = new AbortController();
    reading.current = controller;
    const selected = scope === 'sample' ? studies.slice(0, 10) : studies;
    const results: ReportResult[] = [];
    setPhase('reading');
    setError('');
    setSaveSummary('');
    setReports([]);
    setProgress({ completed: 0, total: selected.length, detail: '' });
    try {
      if (!navigator.onLine) throw new Error('Conectate a Drive para leer los informes.');
      const token = await driveAuth.getAccessToken();
      const account = driveAuth.cachedAccountId() ?? (await driveAuth.getAccountId());
      await driveClient.assertSession(token);
      owner.current = account;
      for (const study of selected) {
        controller.signal.throwIfAborted();
        await driveClient.assertSession(token);
        setProgress({ completed: results.length, total: selected.length, detail: study.title });
        const timeout = AbortSignal.timeout(120_000);
        const signal = AbortSignal.any([controller.signal, timeout]);
        try {
          const file = await readVerifiedStudyAttachment(study, token, signal);
          const geminiKey = preferences.value.geminiApiKey;
          const knownIndicators = geminiKey
            ? [
                ...studies.flatMap(item => (item.biomarkers ?? []).map(row => row.indicator)),
                ...results.flatMap(item => item.imported.map(row => row.indicator)),
              ]
            : undefined;
          const suggestions = await extractLabFromDocument(
            file,
            signal,
            (page, total) => {
              if (!signal.aborted)
                setProgress({
                  completed: results.length,
                  total: selected.length,
                  detail: geminiKey
                    ? `${study.title} · Analizando con Gemini…`
                    : `${study.title} · Página ${page} de ${total}`,
                });
            },
            true,
            geminiKey,
            knownIndicators
          );
          await driveClient.assertSession(token);
          signal.throwIfAborted();
          const plan = planLabImport(study.biomarkers ?? [], suggestions);
          results.push({
            study,
            ...plan,
            include: plan.imported.length > 0,
            message: suggestions.length ? '' : 'Sin resultados numéricos reconocibles',
          });
        } catch (err) {
          controller.signal.throwIfAborted();
          if (err instanceof DriveSessionError) throw err;
          results.push({
            study,
            imported: [],
            needsReview: [],
            include: false,
            message: timeout.aborted ? 'La lectura tardó demasiado.' : errorMessage(err),
          });
        }
      }
    } catch (err) {
      if (reading.current === controller && !controller.signal.aborted) setError(errorMessage(err));
    } finally {
      if (reading.current === controller) {
        reading.current = null;
        setReports(results);
        setProgress({ completed: results.length, total: selected.length, detail: '' });
        setPhase(results.length ? 'review' : 'setup');
      }
    }
  }

  async function save() {
    if (saving.current || !chosen.length) return;
    saving.current = true;
    setError('');
    setPhase('saving');
    setProgress({ completed: 0, total: chosen.length, detail: '' });
    try {
      const result = await saveLabBatch(chosen, owner.current, completed => {
        if (dialog.current?.isConnected)
          setProgress({ completed, total: chosen.length, detail: '' });
      });
      if (!dialog.current?.isConnected) return;
      const failures = new Map(result.failures.map(failure => [failure.study.id, failure.message]));
      const savedRows = chosen
        .filter(report => !failures.has(report.study.id))
        .reduce((total, report) => total + report.imported.length, 0);
      setReports(current =>
        current.map(report =>
          report.include
            ? {
                ...report,
                include: false,
                message: failures.get(report.study.id) ?? 'Guardado · Pendiente de revisión',
              }
            : report
        )
      );
      const savedMessage =
        savedRows === 1
          ? 'Se guardó 1 resultado en 1 informe.'
          : `Se guardaron ${savedRows} resultados en ${result.changed} ${result.changed === 1 ? 'informe' : 'informes'}.`;
      const failedMessage =
        failures.size === 1
          ? ' Quedó 1 informe sin guardar.'
          : failures.size > 1
            ? ` Quedaron ${failures.size} informes sin guardar.`
            : '';
      setSaveSummary(savedMessage + failedMessage);
    } catch (err) {
      if (dialog.current?.isConnected) setError(errorMessage(err));
    } finally {
      saving.current = false;
      if (dialog.current?.isConnected) setPhase('done');
    }
  }

  function close() {
    if (saving.current) return;
    reading.current?.abort();
    reading.current = null;
    onClose();
  }

  const busy = phase === 'reading' || phase === 'saving';
  return (
    <dialog
      ref={dialog}
      className="dialog study-batch-dialog"
      aria-labelledby="lab-batch-title"
      onCancel={event => {
        event.preventDefault();
        close();
      }}
    >
      <div className="dialog-heading">
        <div>
          <h2 id="lab-batch-title">Procesar informes existentes</h2>
          <p>
            Leé los PDF y las imágenes de Drive en este navegador. Mantené esta ventana abierta
            durante la lectura.
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Cerrar"
          disabled={phase === 'saving'}
          onClick={close}
        >
          <svg className="icon" aria-hidden="true">
            <use href="#i-close" />
          </svg>
        </button>
      </div>
      {phase === 'setup' && (
        <fieldset>
          <legend>Informes para leer</legend>
          {studies.length > 10 && (
            <label className="checkbox">
              <input
                type="radio"
                name="lab-batch-scope"
                checked={scope === 'sample'}
                onChange={() => setScope('sample')}
              />
              Probar con los 10 más recientes
            </label>
          )}
          <label className="checkbox">
            <input
              type="radio"
              name="lab-batch-scope"
              checked={scope === 'all'}
              onChange={() => setScope('all')}
            />
            Todos los informes disponibles ({studies.length})
          </label>
        </fieldset>
      )}
      {busy && (
        <div className="lab-batch-progress">
          <p role="status">
            {phase === 'reading' ? 'Leyendo' : 'Guardando'} · {progress.completed} de{' '}
            {progress.total}
            {progress.detail && ` · ${progress.detail}`}
          </p>
          <progress
            aria-label={phase === 'reading' ? 'Informes leídos' : 'Informes guardados'}
            max={progress.total}
            value={progress.completed}
          />
        </div>
      )}
      {(phase === 'review' || phase === 'done') && (
        <>
          <p role="status">
            {reports.length} {reports.length === 1 ? 'informe procesado' : 'informes procesados'}.
            {phase === 'review' && ` Hay ${resultCount} resultados seleccionados para guardar.`}
            {reviewCount > 0 && ` Hay ${reviewCount} filas para resolver a mano.`}
          </p>
          {phase === 'review' && (
            <>
              <p className="hint">
                Los resultados nuevos quedarán pendientes de revisión en Laboratorio. Podés excluir
                un informe antes de guardar.
              </p>
              {reports.some(report => report.imported.length > 0) && (
                <div className="lab-extraction-actions">
                  <button
                    type="button"
                    className="button secondary button-sm"
                    disabled={
                      !reports.some(report => report.imported.length > 0 && !report.include)
                    }
                    onClick={() =>
                      setReports(current =>
                        current.map(report => ({
                          ...report,
                          include: report.imported.length > 0,
                        }))
                      )
                    }
                  >
                    Seleccionar todos los informes
                  </button>
                  <button
                    type="button"
                    className="button secondary button-sm"
                    disabled={!chosen.length}
                    onClick={() =>
                      setReports(current => current.map(report => ({ ...report, include: false })))
                    }
                  >
                    Deseleccionar todos los informes
                  </button>
                </div>
              )}
            </>
          )}
          {saveSummary && <p role="status">{saveSummary}</p>}
          <ul className="lab-batch-reports">
            {reports.map(report => (
              <li key={report.study.id}>
                <details>
                  <summary>
                    {report.study.title} · {formatStudyDate(report.study.date)}
                    {' · '}
                    {report.message ||
                      (report.imported.length === 1
                        ? '1 resultado nuevo'
                        : `${report.imported.length} resultados nuevos`)}
                  </summary>
                  {phase === 'review' && report.imported.length > 0 && (
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={report.include}
                        onChange={event => {
                          const include = event.currentTarget.checked;
                          setReports(current =>
                            current.map(entry => (entry === report ? { ...entry, include } : entry))
                          );
                        }}
                      />
                      Incluir {report.study.title}
                    </label>
                  )}
                  {report.imported.length > 0 && (
                    <ul>
                      {report.imported.map(row => (
                        <li key={`${row.indicator}-${row.unit}`}>
                          {row.indicator} ·{' '}
                          {row.value.toLocaleString('es-AR', { maximumSignificantDigits: 21 })}{' '}
                          {row.unit}
                          {' · '}Página {row.source?.page}
                          {row.reference && ` · Referencia ${row.reference}`}
                        </li>
                      ))}
                    </ul>
                  )}
                  {report.needsReview.length > 0 && (
                    <>
                      <p>Filas para cargar a mano</p>
                      <ul>
                        {report.needsReview.map(row => (
                          <li key={`${row.page}-${row.excerpt}`}>
                            Página {row.page} · {row.excerpt}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {!report.message && !report.imported.length && !report.needsReview.length && (
                    <p className="hint">Los resultados reconocidos ya estaban cargados.</p>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        {phase === 'reading' ? (
          <button
            type="button"
            className="button secondary"
            onClick={() => reading.current?.abort()}
          >
            Detener lectura
          </button>
        ) : (
          <button
            type="button"
            className="button secondary"
            disabled={phase === 'saving'}
            onClick={close}
          >
            Cerrar
          </button>
        )}
        {phase === 'setup' && (
          <button type="button" className="button primary" onClick={() => void scan()}>
            Leer informes
          </button>
        )}
        {phase === 'review' && (
          <button
            type="button"
            className="button primary"
            disabled={!resultCount}
            onClick={() => void save()}
          >
            Guardar resultados ({resultCount})
          </button>
        )}
        {(phase === 'done' ||
          (phase === 'review' && !reports.some(report => report.imported.length))) && (
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setScope('all');
              setError('');
              setPhase('setup');
            }}
          >
            Preparar otra tanda
          </button>
        )}
      </div>
    </dialog>
  );
}
