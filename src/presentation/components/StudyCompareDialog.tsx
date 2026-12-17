import { useEffect, useRef, useState } from 'preact/hooks';
import type { Study } from '@domain/models';
import { formatStudyDate, hasStudyAttachment } from '@domain/library';
import { biomarkerSeries } from '@domain/health-tracking';
import { VerifiedStudyPreview } from './VerifiedStudyPreview';

export function StudyCompareDialog({
  studies,
  onClose,
}: {
  studies: Study[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [showReports, setShowReports] = useState(false);
  const series = biomarkerSeries(studies);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="study-compare-dialog"
      aria-labelledby="compare-title"
      onCancel={onClose}
    >
      <div className="dialog-heading">
        <h2 id="compare-title">Comparar estudios</h2>
        <button type="button" className="button secondary" onClick={onClose}>
          Cerrar
        </button>
      </div>
      <div className="compare-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Dato</th>
              {studies.map(study => (
                <th scope="col" key={study.id}>
                  {study.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              ['Fecha', ...studies.map(study => formatStudyDate(study.date))],
              ['Tipo', ...studies.map(study => study.types.join(', ') || 'Sin registrar')],
              ['Profesional', ...studies.map(study => study.doctor || 'Sin registrar')],
              ['Institución', ...studies.map(study => study.portal || 'Sin registrar')],
            ].map(([label, ...values]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {values.map((value, index) => (
                  <td key={studies[index]?.id}>{value}</td>
                ))}
              </tr>
            ))}
            {series.map(item => (
              <tr key={item.key}>
                <th scope="row">
                  {item.indicator} ({item.unit || 'sin unidad'})
                </th>
                {studies.map(study => {
                  const points = item.points.filter(point => point.studyId === study.id);
                  return (
                    <td key={study.id}>
                      {points.length ? (
                        <ul>
                          {points.map((point, index) => (
                            <li key={index}>
                              {Number.isFinite(point.value)
                                ? `${point.value.toLocaleString('es-AR', { maximumFractionDigits: 4 })} ${point.unit}`
                                : `${point.original.value} ${point.original.unit}`}
                              {' · '}
                              {point.status === 'provisional'
                                ? 'Provisional, pendiente de revisión'
                                : 'Validado'}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        'Sin medición'
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {series.length === 0 && <p>No hay indicadores para comparar.</p>}
      {studies.some(hasStudyAttachment) && (
        <button
          type="button"
          className="button secondary"
          aria-expanded={showReports}
          onClick={() => setShowReports(!showReports)}
        >
          {showReports ? 'Ocultar informes' : 'Ver informes lado a lado'}
        </button>
      )}
      {showReports && (
        <div className="compare-reports">
          {studies.map(study => (
            <section key={study.id}>
              <h3>{study.title}</h3>
              {hasStudyAttachment(study) && !study.syncStatus ? (
                <VerifiedStudyPreview study={study} />
              ) : (
                <p>Sin informe disponible.</p>
              )}
            </section>
          ))}
        </div>
      )}
    </dialog>
  );
}
