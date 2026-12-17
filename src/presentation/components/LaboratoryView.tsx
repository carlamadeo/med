import { useMemo, useRef, useState } from 'preact/hooks';
import { biomarkerSeries } from '@domain/health-tracking';
import { formatStudyDate, hasStudyAttachment } from '@domain/library';
import type { Study } from '@domain/models';
import { matchesWordPrefix, normalize } from '@domain/utils';
import { labCategory } from '../utils/labCategory';
import { isFavorite, toggleFavorite } from '../state/favorites';
import { offline, view, visibleStudies } from '../state/store';
import { LabBatchDialog } from './LabBatchDialog';
import { LabSeriesDetail, labNumber } from './LabSeriesDetail';
import { StudyDetailDialog } from './StudyDetailDialog';
import './laboratory.css';

interface LaboratoryViewProps {
  onEditStudy: (study: Study) => void;
  onDeleteStudy: (study: Study) => void;
  onPrintStudy?: (study: Study) => void;
}

function referenceRange(
  point: ReturnType<typeof biomarkerSeries>[number]['points'][number],
  unit: string
) {
  const b = point.referenceBounds;
  if (!b) return 'Sin referencia';
  const lower = b.lower === undefined ? '' : labNumber(b.lower);
  const upper = b.upper === undefined ? '' : labNumber(b.upper);
  const range =
    lower && upper
      ? `${lower} – ${upper}`
      : lower
        ? `${b.lowerInclusive ? '≥' : '>'} ${lower}`
        : `${b.upperInclusive ? '≤' : '<'} ${upper}`;
  return `${range} ${unit}`.trim();
}

export function LaboratoryView({ onEditStudy, onDeleteStudy, onPrintStudy }: LaboratoryViewProps) {
  const [query, setQuery] = useState('');
  const [batchOpen, setBatchOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'favorites'>('all');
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
  const filtered = series.filter(
    s =>
      (tab !== 'favorites' || isFavorite('lab', s.key)) &&
      (!query.trim() || matchesWordPrefix(normalize(s.indicator + ' ' + s.unit), normalize(query)))
  );
  const categories = [...new Set(filtered.map(s => labCategory(s.indicator)))].sort((a, b) =>
    a === 'Otros indicadores' ? 1 : b === 'Otros indicadores' ? -1 : a.localeCompare(b, 'es-AR')
  );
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
            ['all', 'Todos'],
            ['favorites', 'Favoritos'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className="button ghost"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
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
            onInput={e => setQuery(e.currentTarget.value)}
          />
        </label>
        {categories.map(name => (
          <details className="lab-category" key={name} open>
            <summary>{name}</summary>
            <div className="lab-table">
              {filtered
                .filter(s => labCategory(s.indicator) === name)
                .map(s => {
                  const latest = s.points.at(-1)!;
                  const reference = latest.status === 'validated' ? latest : undefined;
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
                        <span>
                          {Number.isFinite(latest.value)
                            ? labNumber(latest.value)
                            : labNumber(latest.original.value)}{' '}
                          {Number.isFinite(latest.value) ? s.unit : latest.original.unit}
                          <small>{formatStudyDate(latest.date)}</small>
                          {latest.scaleSuspect && <small>Escala inusual. Cotejá el informe.</small>}
                        </span>
                        <span>
                          <small>Referencia</small>
                          {reference
                            ? referenceRange(reference, s.unit)
                            : 'Sin referencia validada'}
                        </span>
                      </button>
                      <button
                        className="lab-favorite"
                        aria-label={`Favorito: ${s.indicator}`}
                        aria-pressed={isFavorite('lab', s.key)}
                        onClick={() => toggleFavorite('lab', s.key)}
                      >
                        {isFavorite('lab', s.key) ? '★' : '☆'}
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
