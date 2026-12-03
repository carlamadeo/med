import {useMemo, useRef, useState} from 'preact/hooks';
import {
    buildClinicalTimeline,
    filterClinicalTimeline,
    type ClinicalTimelineItem,
    type TimelineKind,
} from '@domain/clinical-timeline';
import {formatStudyDate} from '@domain/library';
import type {Study, ViewMode} from '@domain/models';
import {compareOptionLabels} from '@domain/utils';
import {
    view,
    visibleAppointments,
    visibleEpisodes,
    visibleMedicalEvents,
    visibleOperations,
    visibleStudies,
} from '../state/store';
import {preferences} from '../state/preferencesStore';
import {StudyDetailDialog} from './StudyDetailDialog';

interface ClinicalTimelineProps {
    onEditStudy: (study: Study) => void;
    onDeleteStudy: (study: Study) => void;
    onPrintStudy?: (study: Study) => void;
}

type KindFilter = TimelineKind | 'all';

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
    {value: 'all', label: 'Todo'},
    {value: 'study', label: 'Estudios'},
    {value: 'appointment', label: 'Turnos y consultas'},
    {value: 'prescription', label: 'Recetas'},
    {value: 'episode', label: 'Episodios'},
    {value: 'operation', label: 'Operaciones'},
];

const KIND_LABELS: Record<TimelineKind, string> = {
    study: 'Estudio',
    appointment: 'Turno',
    event: 'Consulta',
    prescription: 'Receta',
    episode: 'Episodio',
    operation: 'Operación',
};

const KIND_ICONS: Record<TimelineKind, string> = {
    study: 'i-file',
    appointment: 'i-calendar',
    event: 'i-clipboard',
    prescription: 'i-pill',
    episode: 'i-activity',
    operation: 'i-scissors',
};

const KIND_VIEWS: Record<Exclude<TimelineKind, 'study'>, ViewMode> = {
    appointment: 'turnos',
    event: 'turnos',
    prescription: 'turnos',
    episode: 'episodios',
    operation: 'operaciones',
};

const PAGE_SIZE = 40;

export function ClinicalTimeline({onEditStudy, onDeleteStudy, onPrintStudy}: ClinicalTimelineProps) {
    const [query, setQuery] = useState('');
    const [kind, setKind] = useState<KindFilter>('all');
    const [year, setYear] = useState('');
    const [specialty, setSpecialty] = useState('');
    const [limit, setLimit] = useState(PAGE_SIZE);
    const [detailId, setDetailId] = useState<string | null>(null);
    const detailTrigger = useRef<HTMLButtonElement | null>(null);

    const {consultationMode} = preferences.value;
    const all = useMemo(() => buildClinicalTimeline({
        studies: visibleStudies.value,
        appointments: visibleAppointments.value,
        medicalEvents: visibleMedicalEvents.value,
        episodes: visibleEpisodes.value,
        operations: visibleOperations.value,
        includeNotes: !consultationMode,
    }), [
        visibleStudies.value,
        visibleAppointments.value,
        visibleMedicalEvents.value,
        visibleEpisodes.value,
        visibleOperations.value,
        consultationMode,
    ]);

    const years = [...new Set(all.map(item => item.date.slice(0, 4)))].sort().reverse();
    const specialties = [...new Set(all.map(item => item.specialty).filter((value): value is string => Boolean(value)))]
        .sort(compareOptionLabels);
    const filtered = filterClinicalTimeline(all, {query, kind, year, specialty});
    const shown = filtered.slice(0, limit);
    const hasFilters = Boolean(query || kind !== 'all' || year || specialty);
    const detailStudy = detailId ? visibleStudies.value.find(item => item.id === detailId) : undefined;

    const groups: { year: string; items: ClinicalTimelineItem[] }[] = [];
    for (const item of shown) {
        const itemYear = item.date.slice(0, 4);
        const last = groups[groups.length - 1];
        if (last?.year === itemYear) last.items.push(item);
        else groups.push({year: itemYear, items: [item]});
    }

    function clearFilters() {
        setQuery('');
        setKind('all');
        setYear('');
        setSpecialty('');
        setLimit(PAGE_SIZE);
    }

    function open(item: ClinicalTimelineItem, trigger: HTMLButtonElement) {
        if (item.kind === 'study') {
            detailTrigger.current = trigger;
            setDetailId(item.id);
            return;
        }
        view.value = KIND_VIEWS[item.kind];
    }

    return (
        <section className="clinical-timeline" aria-labelledby="clinical-timeline-title">
            <div className="clinical-timeline-head">
                <div>
                    <p className="eyebrow">Mi archivo</p>
                    <h2 id="clinical-timeline-title">Historia clínica</h2>
                    <p className="clinical-timeline-desc">
                        Estudios, consultas, episodios y operaciones en una sola línea de tiempo.
                    </p>
                </div>
                <span className="count-badge" aria-live="polite">
                    {filtered.length}<span className="sr-only"> registros</span>
                </span>
            </div>

            <search className="clinical-timeline-filters">
                <label className="clinical-timeline-search">
                    <span className="sr-only">Buscar en la historia clínica</span>
                    <svg className="icon" aria-hidden="true"><use href="#i-search"/></svg>
                    <input type="search" placeholder="Buscar por título, profesional o fecha…" value={query}
                           onInput={event => {
                               setQuery(event.currentTarget.value);
                               setLimit(PAGE_SIZE);
                           }}/>
                </label>
                <label>Tipo
                    <span className="select-control">
                        <select value={kind} onChange={event => {
                            setKind(event.currentTarget.value as KindFilter);
                            setLimit(PAGE_SIZE);
                        }}>
                            {KIND_OPTIONS.map(option => <option key={option.value}
                                                                value={option.value}>{option.label}</option>)}
                        </select>
                        <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                    </span>
                </label>
                <label>Año
                    <span className="select-control">
                        <select value={year} onChange={event => {
                            setYear(event.currentTarget.value);
                            setLimit(PAGE_SIZE);
                        }}>
                            <option value="">Todos los años</option>
                            {years.map(item => <option key={item} value={item}>{item}</option>)}
                        </select>
                        <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                    </span>
                </label>
                <label>Especialidad
                    <span className="select-control">
                        <select value={specialty} onChange={event => {
                            setSpecialty(event.currentTarget.value);
                            setLimit(PAGE_SIZE);
                        }}>
                            <option value="">Todas</option>
                            {specialties.map(item => <option key={item} value={item}>{item}</option>)}
                        </select>
                        <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                    </span>
                </label>
            </search>

            {groups.length > 0 ? (
                <div className="clinical-timeline-groups">
                    {groups.map(group => (
                        <section key={group.year} className="clinical-timeline-year"
                                 aria-label={`Registros de ${group.year}`}>
                            <h3>{group.year}</h3>
                            <ol className="clinical-timeline-list">
                                {group.items.map(item => (
                                    <li key={item.key} className="clinical-timeline-item" data-kind={item.kind}>
                                        <time dateTime={item.date}>{formatStudyDate(item.date)}</time>
                                        <button type="button" className="clinical-timeline-card"
                                                aria-haspopup={item.kind === 'study' ? 'dialog' : undefined}
                                                onClick={event => open(item, event.currentTarget)}>
                                            <span className="clinical-timeline-icon" aria-hidden="true">
                                                <svg className="icon"><use href={`#${KIND_ICONS[item.kind]}`}/></svg>
                                            </span>
                                            <span className="clinical-timeline-body">
                                                <strong>{item.title}</strong>
                                                <span className="clinical-timeline-sub">{item.subtitle}</span>
                                                <span className="clinical-timeline-badges">
                                                    <span className="tag">{KIND_LABELS[item.kind]}</span>
                                                    {item.statusLabel && (
                                                        <span className="status-pill"
                                                              data-tone={item.tone}>{item.statusLabel}</span>
                                                    )}
                                                    {item.badges.filter(badge => badge !== KIND_LABELS[item.kind]).map(badge => (
                                                        <span key={badge} className="tag">{badge}</span>
                                                    ))}
                                                </span>
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ol>
                        </section>
                    ))}
                    {filtered.length > shown.length && (
                        <button type="button" className="button secondary clinical-timeline-more"
                                onClick={() => setLimit(current => current + PAGE_SIZE)}>
                            Mostrar más ({filtered.length - shown.length} restantes)
                        </button>
                    )}
                </div>
            ) : (
                <div className="clinical-timeline-empty">
                    <p>{hasFilters
                        ? 'No hay registros que coincidan con los filtros.'
                        : 'Todavía no hay registros con fecha en tu historia clínica.'}</p>
                    {hasFilters && <button type="button" className="button secondary" onClick={clearFilters}>
                        Limpiar filtros
                    </button>}
                </div>
            )}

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
