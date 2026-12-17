import { useMemo, useRef, useState } from 'preact/hooks';
import { biomarkerSeries } from '@domain/health-tracking';
import { canonicalLabUnit } from '@domain/lab-normalization';
import { formatStudyDate, hasStudyAttachment } from '@domain/library';
import type { Study } from '@domain/models';
import { matchesWordPrefix, normalize } from '@domain/utils';
import { labCategory } from '../utils/labCategory';
import { describeLabEvolution, labStatusDisplay } from '../utils/labStatus';
import { isFavorite, toggleFavorite } from '../state/favorites';
import { offline, view, visibleStudies } from '../state/store';
import { LabBatchDialog } from './LabBatchDialog';
import { LabSeriesDetail, labNumber } from './LabSeriesDetail';
import { LabSparkline } from './LabSparkline';
import { StudyDetailDialog } from './StudyDetailDialog';
import './laboratory.css';

interface LaboratoryViewProps {
  onEditStudy: (study: Study) => void;
  onDeleteStudy: (study: Study) => void;
  onPrintStudy?: (study: Study) => void;
}

function originalReference(reference: string, unit: string) {
  const comparable = (text: string) => text.toLowerCase().replace(/μ/g, 'µ').replace(/\s+/g, '');
  return unit && !comparable(reference).endsWith(comparable(unit))
    ? `${reference} ${unit}`
    : reference;
}

export function LaboratoryView({ onEditStudy, onDeleteStudy, onPrintStudy }: LaboratoryViewProps) {
  const [query, setQuery] = useState('');
  const [batchOpen, setBatchOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'out-of-range' | 'favorites'>('all');
  const [category, setCategory] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const records = visibleStudies.value;
  const series = useMemo(() => biomarkerSeries(records), [records]);
  const batchStudies = useMemo(
    () =>
      records
        .filter(
          study =>
            study.driveFileId &&
            study.revision &&
            hasStudyAttachment(study) &&
            !study.syncStatus &&
            !study.pendingAttachment
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [records]
  );
  const outOfRangeCount = useMemo(
    () =>
      series.filter(s => {
        const state = s.points.at(-1)?.referenceStatus;
        return state === 'low' || state === 'high';
      }).length,
    [series]
  );
  const filtered = series.filter(s => {
    const latestStatus = s.points.at(-1)?.referenceStatus;
    if (tab === 'favorites' && !isFavorite('lab', s.key)) return false;
    if (tab === 'out-of-range' && latestStatus !== 'low' && latestStatus !== 'high') return false;
    return (
      !query.trim() || matchesWordPrefix(normalize(s.indicator + ' ' + s.unit), normalize(query))
    );
  });
  const categories = [...new Set(filtered.map(s => labCategory(s.indicator)))].sort((a, b) =>
    a === 'Otros indicadores' ? 1 : b === 'Otros indicadores' ? -1 : a.localeCompare(b, 'es-AR')
  );
  const activeCategory = category && categories.includes(category) ? category : null;
  const current = series.find(s => s.key === selected);
  const detailStudy = records.find(s => s.id === detailId);
  function restoreTrigger() {
    const button = trigger.current;
    requestAnimationFrame(() => {
      if (button?.isConnected) button.focus();
    });
  }
  function report(id: string, button: HTMLButtonElement) {
    if (!selected) trigger.current = button;
    setSelected(null);
    setDetailId(id);
  }
  function edit(id: string) {
    const study = records.find(s => s.id === id);
    if (study) {
      setSelected(null);
      setDetailId(null);
      onEditStudy(study);
    }
  }
  return (
    <section className="laboratory lab-workspace" aria-labelledby="laboratory-title">
      <div className="laboratory-head">
        <div>
          <p className="eyebrow">Seguimiento</p>
          <h2 id="laboratory-title">Laboratorio y biomarcadores</h2>
          <p className="laboratory-desc">
            Consultá resultados históricos. Los datos extraídos automáticamente pueden contener
            errores. Cotejalos con el informe original.
          </p>
        </div>
        {batchStudies.length > 0 && (
          <button
            className="button secondary"
            disabled={offline.value}
            onClick={() => setBatchOpen(true)}
          >
            Procesar informes existentes
          </button>
        )}
      </div>
      <div className="lab-tabs" aria-label="Vista de laboratorio">
        {(
          [
            ['all', 'Todos', 0],
            ['out-of-range', 'Fuera de rango', outOfRangeCount],
            ['favorites', 'Favoritos', 0],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            className="button ghost"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            <span>{label}</span>
            {count > 0 && <span className="lab-tab-count">{count}</span>}
          </button>
        ))}
      </div>
      <>
        <label className="lab-search">
          Buscar indicador
          <input
            type="search"
            value={query}
            placeholder="Ej. Glucemia, TSH"
            onInput={e => {
              setQuery(e.currentTarget.value);
              setCategory(null);
            }}
          />
        </label>
        {categories.length > 0 && (
          <div className="lab-category-filters" aria-label="Filtrar por categoría">
            <button
              className="lab-chip"
              aria-pressed={!activeCategory}
              onClick={() => setCategory(null)}
            >
              Todas las categorías · {filtered.length}
            </button>
            {categories.map(name => (
              <button
                className="lab-chip"
                key={name}
                aria-pressed={activeCategory === name}
                onClick={() => setCategory(name)}
              >
                {name} · {filtered.filter(s => labCategory(s.indicator) === name).length}
              </button>
            ))}
          </div>
        )}
        {categories
          .filter(name => !activeCategory || name === activeCategory)
          .map(name => (
            <details className="lab-category" key={`${name}-${Boolean(query.trim())}`} open>
              <summary>
                <span>
                  {name}{' '}
                  <small>
                    {filtered.filter(s => labCategory(s.indicator) === name).length}{' '}
                    {filtered.filter(s => labCategory(s.indicator) === name).length === 1
                      ? 'indicador'
                      : 'indicadores'}
                  </small>
                </span>
                <svg className="icon lab-category-chevron" aria-hidden="true">
                  <use href="#i-chevron-down" />
                </svg>
              </summary>
              <div className="lab-table">
                <div className="lab-table-head" aria-hidden="true">
                  <span>Indicador</span>
                  <span>Último resultado</span>
                  <span>Evolución</span>
                  <span>Referencia</span>
                </div>
                {filtered
                  .filter(s => labCategory(s.indicator) === name)
                  .map(s => {
                    const latest = s.points.at(-1)!;
                    const assessment = latest.referenceAssessment;
                    const badge = labStatusDisplay(assessment.state);
                    const plotted = s.points.filter(
                      p => !p.scaleSuspect && Number.isFinite(p.value)
                    );
                    const hasSparkline = plotted.length >= 2;
                    const evolutionLabel = describeLabEvolution(hasSparkline ? plotted : s.points);
                    return (
                      <div className="lab-table-row" key={s.key}>
                        <button
                          className="lab-row-open"
                          aria-haspopup="dialog"
                          aria-label={`Evolución de ${s.indicator} · ${s.unit}`}
                          onClick={e => {
                            trigger.current = e.currentTarget;
                            setSelected(s.key);
                          }}
                        >
                          <strong>{s.indicator}</strong>
                          <span className="lab-cell-value">
                            <span className="lab-value-line">
                              <span>
                                {Number.isFinite(latest.value)
                                  ? labNumber(latest.value)
                                  : labNumber(latest.original.value)}{' '}
                                {Number.isFinite(latest.value) ? s.unit : latest.original.unit}
                              </span>
                              {badge && (
                                <span className="lab-status" data-tone={badge.tone}>
                                  {badge.label}
                                </span>
                              )}
                            </span>
                            <small className="lab-value-meta">
                              {formatStudyDate(latest.date)}
                              {hasSparkline && (
                                <span className="lab-mobile-evolution"> · {evolutionLabel}</span>
                              )}
                            </small>
                            {latest.scaleSuspect && (
                              <small>Escala inusual. Cotejá el informe.</small>
                            )}
                          </span>
                          <span
                            className={
                              hasSparkline ? 'lab-cell-evolution' : 'lab-cell-evolution is-single'
                            }
                          >
                            {hasSparkline && <LabSparkline series={s} points={plotted} />}
                            <small className="lab-evolution-caption">{evolutionLabel}</small>
                          </span>
                          <span
                            className={
                              hasSparkline
                                ? 'lab-cell-reference has-sparkline'
                                : 'lab-cell-reference'
                            }
                          >
                            {latest.original.reference ? (
                              <span>
                                <span className="lab-ref-prefix">Ref. </span>
                                {originalReference(latest.original.reference, latest.original.unit)}
                              </span>
                            ) : (
                              <span className="lab-ref-empty">Sin referencia</span>
                            )}
                            {assessment.position !== undefined && badge && (
                              <span
                                className="lab-range-bar"
                                data-tone={badge.tone}
                                aria-hidden="true"
                              >
                                <span className="lab-range-band" />
                                <span
                                  className="lab-range-marker"
                                  style={{ left: `${assessment.position}%` }}
                                />
                              </span>
                            )}
                            {latest.original.reference &&
                              Number.isFinite(latest.value) &&
                              canonicalLabUnit(latest.original.unit, s.indicator) !==
                                canonicalLabUnit(s.unit, s.indicator) && (
                                <small>Unidad original del informe</small>
                              )}
                          </span>
                        </button>
                        <button
                          className="lab-favorite"
                          aria-label={`Favorito: ${s.indicator}`}
                          aria-pressed={isFavorite('lab', s.key)}
                          onClick={() => toggleFavorite('lab', s.key)}
                        >
                          <svg
                            className={`icon${isFavorite('lab', s.key) ? ' is-filled' : ''}`}
                            aria-hidden="true"
                          >
                            <use href="#i-star" />
                          </svg>
                        </button>
                      </div>
                    );
                  })}
              </div>
            </details>
          ))}
        {!filtered.length && (
          <p>
            {query
              ? 'No hay indicadores que coincidan.'
              : tab === 'out-of-range'
                ? 'No hay indicadores fuera de rango.'
                : tab === 'favorites'
                  ? 'Todavía no guardaste indicadores favoritos.'
                  : 'Todavía no cargaste resultados de laboratorio.'}
          </p>
        )}
        {!series.length && (
          <button
            className="button secondary"
            onClick={() => {
              view.value = 'cronologia';
            }}
          >
            Ir a la biblioteca
          </button>
        )}
      </>
      {batchOpen && <LabBatchDialog studies={batchStudies} onClose={() => setBatchOpen(false)} />}
      {current && (
        <LabSeriesDetail
          key={current.key}
          series={current}
          onClose={() => {
            setSelected(null);
            restoreTrigger();
          }}
          onReport={report}
          onEdit={edit}
        />
      )}
      {detailStudy && (
        <StudyDetailDialog
          study={detailStudy}
          returnFocus={trigger.current}
          onClose={() => {
            setDetailId(null);
            restoreTrigger();
          }}
          onEdit={study => {
            setDetailId(null);
            onEditStudy(study);
          }}
          onDelete={study => {
            setDetailId(null);
            onDeleteStudy(study);
          }}
          onPrint={onPrintStudy}
        />
      )}
    </section>
  );
}
