import { useMemo, useRef, useState } from 'preact/hooks';
import { biomarkerSeries } from '@domain/health-tracking';
import { formatStudyDate, hasStudyAttachment } from '@domain/library';
import type { Study } from '@domain/models';
import { matchesWordPrefix, normalize } from '@domain/utils';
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

function category(name: string): string {
  const key = normalize(name);
  if (/hemoglobina|hematocrito|leucocitos|eritrocitos|plaquetas|rdw|vcm|hcm|chcm/.test(key))
    return 'Hemograma';
  if (/colesterol|trigliceridos|glucemia|hba1c/.test(key)) return 'Metabolismo';
  if (/alt|ast|ggt|bilirrubina|fosfatasa|albumina/.test(key)) return 'Hígado y proteínas';
  if (/creatinina|urea|sodio|potasio|cloro|calcio|acido urico/.test(key))
    return 'Riñón y electrolitos';
  if (/tsh|t4|t3/.test(key)) return 'Tiroides';
  if (/vitamina|ferritina|ferremia/.test(key)) return 'Vitaminas y hierro';
  return 'Otros indicadores';
}

function LabMiniTrend({
  points,
}: {
  points: ReturnType<typeof biomarkerSeries>[number]['points'];
}) {
  const safe = points.filter(p => !p.scaleSuspect && Number.isFinite(p.value));
  if (safe.length < 2) return null;
  const start = Date.parse(safe[0]!.date);
  const end = Date.parse(safe.at(-1)!.date);
  const min = Math.min(...safe.map(p => p.value));
  const max = Math.max(...safe.map(p => p.value));
  const coords = safe.map(p => [
    end === start ? 60 : 4 + ((Date.parse(p.date) - start) / (end - start)) * 112,
    28 - ((p.value - min) / (max - min || 1)) * 24,
  ]);
  return (
    <svg className="lab-mini-trend" viewBox="0 0 120 32" role="img" aria-label="Tendencia temporal">
      <polyline
        points={coords.map(pair => pair.join(',')).join(' ')}
        fill="none"
        className="lab-line"
      />
      {coords.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="2.5" className="lab-dot" />
      ))}
    </svg>
  );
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
  const [tab, setTab] = useState<'all' | 'favorites' | 'review'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const records = visibleStudies.value;
  const series = useMemo(() => biomarkerSeries(records), [records]);
  const review = useMemo(
    () =>
      records
        .map(study => ({
          study,
          rows: series.flatMap(s =>
            s.points.filter(p => p.studyId === study.id && p.status === 'provisional')
          ),
        }))
        .filter(item => item.rows.length)
        .sort(
          (a, b) =>
            b.rows.filter(p => p.warnings.length > 1).length -
              a.rows.filter(p => p.warnings.length > 1).length ||
            b.study.date.localeCompare(a.study.date)
        ),
    [records, series]
  );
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
  const categories = [...new Set(filtered.map(s => category(s.indicator)))];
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
            Consultá resultados históricos y revisá los datos de cada informe.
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
            ['review', 'Revisión'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className="button ghost"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
            {id === 'review' ? ` (${review.length})` : ''}
          </button>
        ))}
      </div>
      {tab === 'review' ? (
        <div className="lab-review">
          <h3>Informes para revisar</h3>
          <p>
            Comprobá valores, unidades y referencias con el informe original antes de corregirlos.
          </p>
          {review.length ? (
            review.map(({ study, rows }) => (
              <section key={study.id}>
                <h4>
                  {study.title} · {formatStudyDate(study.date)}
                </h4>
                <ul>
                  {rows.map((p, i) => (
                    <li key={i}>
                      <strong>{p.original.indicator}</strong> · {labNumber(p.original.value)}{' '}
                      {p.original.unit}
                      <small>{p.warnings.join(' · ')}</small>
                    </li>
                  ))}
                </ul>
                <button
                  className="button secondary"
                  onClick={e => report(study.id, e.currentTarget)}
                >
                  Ver informe
                </button>{' '}
                <button className="button secondary" onClick={() => edit(study.id)}>
                  Corregir estudio
                </button>
              </section>
            ))
          ) : (
            <p>No hay resultados para revisar.</p>
          )}
        </div>
      ) : (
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
            <section className="lab-category" key={name}>
              <h3>{name}</h3>
              <div className="lab-table">
                <div className="lab-table-head" aria-hidden="true">
                  <span>Indicador</span>
                  <span>Último resultado</span>
                  <span>Estado</span>
                  <span>Acciones</span>
                </div>
                {filtered
                  .filter(s => category(s.indicator) === name)
                  .map(s => {
                    const latest = s.points.at(-1)!;
                    const reference = s.points.findLast(p => p.status === 'validated');
                    const state =
                      latest.status === 'provisional'
                        ? 'Provisional'
                        : latest.scaleSuspect
                          ? 'Revisar escala'
                          : latest.referenceStatus === 'unknown'
                            ? 'Sin referencia'
                            : {
                                low: 'Por debajo',
                                high: 'Por encima',
                                within: 'En rango',
                                unknown: 'Sin referencia',
                              }[latest.referenceStatus];
                    return (
                      <div className="lab-table-row" key={s.key}>
                        <strong>{s.indicator}</strong>
                        <span>
                          {labNumber(latest.value)} {s.unit}
                          <small>{formatStudyDate(latest.date)}</small>
                          <LabMiniTrend points={s.points} />
                        </span>
                        <span>
                          {state}
                          <small>
                            {reference
                              ? referenceRange(reference, s.unit)
                              : 'Sin referencia validada'}
                          </small>
                          {reference && (
                            <small>
                              {formatStudyDate(reference.date)} · {reference.studyTitle}
                            </small>
                          )}
                        </span>
                        <div className="lab-row-actions">
                          <button
                            className="button secondary button-sm"
                            aria-haspopup="dialog"
                            onClick={e => {
                              trigger.current = e.currentTarget;
                              setSelected(s.key);
                            }}
                          >
                            Evolución
                          </button>
                          <button
                            className="button ghost button-sm"
                            aria-label={`Favorito: ${s.indicator}`}
                            aria-pressed={isFavorite('lab', s.key)}
                            onClick={() => toggleFavorite('lab', s.key)}
                          >
                            {isFavorite('lab', s.key) ? '★' : '☆'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>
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
      )}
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
