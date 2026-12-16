import {useMemo, useRef, useState} from 'preact/hooks';
import {biomarkerSeries} from '@domain/health-tracking';
import {formatStudyDate, hasStudyAttachment} from '@domain/library';
import type {Study} from '@domain/models';
import {matchesWordPrefix, normalize} from '@domain/utils';
import {offline, view, visibleStudies} from '../state/store';
import {LabBatchDialog} from './LabBatchDialog';
import {StudyDetailDialog} from './StudyDetailDialog';

interface LaboratoryViewProps {
    onEditStudy: (study: Study) => void;
    onDeleteStudy: (study: Study) => void;
    onPrintStudy?: (study: Study) => void;
}

function BiomarkerSparkline({
    indicator,
    unit,
    points,
}: {
    indicator: string;
    unit: string;
    points: ReadonlyArray<{ date: string; value: number }>;
}) {
    if (points.length < 2) return null;
    const values = points.map(point => point.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max === min ? 1 : max - min;
    const width = 260;
    const height = 56;
    const padX = 10;
    const padY = 8;
    const coords = points.map((point, index) => {
        const x = padX + (index / (points.length - 1)) * (width - padX * 2);
        const y = height - padY - ((point.value - min) / span) * (height - padY * 2);
        return {...point, x: Number(x.toFixed(1)), y: Number(y.toFixed(1))};
    });
    const pathD = coords.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
    const first = points[0]!;
    const last = points[points.length - 1]!;
    const suffix = unit ? ` ${unit}` : '';
    const summaryLabel = `Evolución de ${indicator}: ${first.value.toLocaleString('es-AR')}${suffix} (${formatStudyDate(first.date)}) a ${last.value.toLocaleString('es-AR')}${suffix} (${formatStudyDate(last.date)})`;

    return (
        <figure className="episode-sparkline">
            <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summaryLabel}>
                <title>{summaryLabel}</title>
                <path className="episode-sparkline-line" d={pathD} fill="none"/>
                {coords.map((pt, idx) => (
                    <circle key={`${pt.date}-${idx}`} className="episode-sparkline-dot" cx={pt.x} cy={pt.y} r="3"/>
                ))}
            </svg>
            <figcaption className="episode-sparkline-caption">
                <span>{first.value.toLocaleString('es-AR')}{suffix} → {last.value.toLocaleString('es-AR')}{suffix}</span>
                <span>{points.length} mediciones</span>
            </figcaption>
        </figure>
    );
}

export function LaboratoryView({onEditStudy, onDeleteStudy, onPrintStudy}: LaboratoryViewProps) {
    const [query, setQuery] = useState('');
    const [batchOpen, setBatchOpen] = useState(false);
    const [pendingOnly, setPendingOnly] = useState(false);
    const [detailId, setDetailId] = useState<string | null>(null);
    const detailTrigger = useRef<HTMLButtonElement | null>(null);

    const records = visibleStudies.value;
    const pending = records.reduce((total, study) => total +
        (study.biomarkers?.filter(row => row.source?.pendingReview).length ?? 0), 0);
    const series = useMemo(() => biomarkerSeries(pendingOnly ? records.map(study => ({
        ...study, biomarkers: study.biomarkers?.filter(row => row.source?.pendingReview),
    })) : records), [records, pendingOnly]);
    const batchStudies = useMemo(() => records.filter(study =>
        study.driveFileId && study.revision && hasStudyAttachment(study) && !study.syncStatus && !study.pendingAttachment,
    ).sort((a, b) => b.date.localeCompare(a.date)), [records]);
    const normalized = normalize(query);
    const filtered = normalized
        ? series.filter(item =>
            matchesWordPrefix(normalize(`${item.indicator} ${item.unit} ${item.points.map(p => `${p.indicator} ${p.studyTitle}`).join(' ')}`), normalized))
        : series;
    const detailStudy = detailId ? visibleStudies.value.find(item => item.id === detailId) : undefined;

    return (
        <section className="laboratory" aria-labelledby="laboratory-title">
            <div className="laboratory-head">
                <div>
                    <p className="eyebrow">Seguimiento</p>
                    <h2 id="laboratory-title">Laboratorio y biomarcadores</h2>
                    <p className="laboratory-desc">
                        Seguí la evolución histórica de tus análisis clínicos y signos vitales cargados en tus estudios.
                    </p>
                </div>
                <div className="lab-extraction-actions">
                    <span className="count-badge" aria-live="polite">
                        {filtered.length}<span className="sr-only"> indicadores</span>
                    </span>
                    {batchStudies.length > 0 && (
                        <button type="button" className="button secondary button-sm" aria-haspopup="dialog"
                                disabled={offline.value} onClick={() => setBatchOpen(true)}>
                            Procesar informes existentes
                        </button>
                    )}
                </div>
            </div>

            {(pending > 0 || pendingOnly) && (
                <label className="checkbox">
                    <input type="checkbox" checked={pendingOnly}
                           onChange={event => setPendingOnly(event.currentTarget.checked)}/>
                    Pendientes de revisión ({pending})
                </label>
            )}
            {series.length > 0 && (
                <search className="laboratory-toolbar">
                    <label className="laboratory-search">
                        <span className="sr-only">Buscar indicador</span>
                        <svg className="icon" aria-hidden="true"><use href="#i-search"/></svg>
                        <input type="search" placeholder="Buscar indicador (ej: Glucemia, TSH)…" value={query}
                               onInput={event => setQuery(event.currentTarget.value)}/>
                    </label>
                </search>
            )}

            {filtered.length > 0 ? (
                <ul className="laboratory-grid">
                    {filtered.map(group => {
                        const latest = group.points[group.points.length - 1]!;
                        return (
                            <li key={group.key} className="laboratory-card">
                                <div className="laboratory-card-head">
                                    <div>
                                        <h3>{group.indicator}</h3>
                                        <p className="laboratory-latest">
                                            <strong>
                                                {latest.value.toLocaleString('es-AR', {maximumFractionDigits: 4})}
                                                {group.unit ? ` ${group.unit}` : ''}
                                            </strong>
                                            {' · '}
                                            <time dateTime={latest.date}>{formatStudyDate(latest.date)}</time>
                                        </p>
                                    </div>
                                    {latest.reference && (
                                        <span className="tag">Ref: {latest.reference}</span>
                                    )}
                                </div>
                                <BiomarkerSparkline indicator={group.indicator} unit={group.unit} points={group.points}/>
                                <ul className="laboratory-points">
                                    {group.points.toReversed().map((point, index) => (
                                        <li key={`${point.studyId}-${index}`}>
                                            <time dateTime={point.date}>{formatStudyDate(point.date)}</time>
                                            <span>
                                                {point.value.toLocaleString('es-AR', {maximumFractionDigits: 4})}
                                                {point.unit ? ` ${point.unit}` : ''}
                                                {point.source?.pendingReview && <small> · Pendiente de revisión</small>}
                                            </span>
                                            <button type="button" className="button ghost button-sm button-multiline"
                                                    aria-haspopup="dialog"
                                                    onClick={event => {
                                                        detailTrigger.current = event.currentTarget;
                                                        setDetailId(point.studyId);
                                                    }}>
                                                {point.studyTitle}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="laboratory-empty">
                    <span className="laboratory-empty-icon" aria-hidden="true">
                        <svg className="icon"><use href="#i-trend"/></svg>
                    </span>
                    <p>{normalized
                        ? 'No hay indicadores que coincidan con la búsqueda.'
                        : pendingOnly ? 'No quedan resultados pendientes de revisión.'
                            : 'Todavía no cargaste resultados de laboratorio en tus estudios.'}</p>
                    {normalized ? (
                        <button type="button" className="button secondary" onClick={() => setQuery('')}>
                            Limpiar búsqueda
                        </button>
                    ) : pendingOnly ? (
                        <button type="button" className="button secondary" onClick={() => setPendingOnly(false)}>
                            Mostrar todos los resultados
                        </button>
                    ) : (
                        <button type="button" className="button secondary" onClick={() => { view.value = 'cronologia'; }}>
                            Ir a la biblioteca
                        </button>
                    )}
                </div>
            )}

            {batchOpen && <LabBatchDialog studies={batchStudies} onClose={() => setBatchOpen(false)}/>}
            {detailStudy && (
                <StudyDetailDialog
                    study={detailStudy}
                    returnFocus={detailTrigger.current}
                    onClose={() => setDetailId(null)}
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
