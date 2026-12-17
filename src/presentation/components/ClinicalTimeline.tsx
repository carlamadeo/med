import { useMemo, useRef, useState } from 'preact/hooks';
import {
  buildClinicalTimeline,
  filterClinicalTimeline,
  type ClinicalTimelineItem,
  type TimelineKind,
} from '@domain/clinical-timeline';
import { formatStudyDate } from '@domain/library';
import type { Study, ViewMode } from '@domain/models';
import { compareOptionLabels } from '@domain/utils';
import {
  directoryFailures,
  type DirectoryResource,
  view,
  visibleAppointments,
  visibleEpisodes,
  visibleMedicalEvents,
  visibleOperations,
  visibleStudies,
} from '../state/store';
import { preferences } from '../state/preferencesStore';
import { StudyDetailDialog } from './StudyDetailDialog';
import { DirectoryRecovery } from './DirectoryRecovery';
import { FilterSelect } from './FilterSelect';

interface ClinicalTimelineProps {
  onEditStudy: (study: Study) => void;
  onDeleteStudy: (study: Study) => void;
  onPrintStudy?: (study: Study) => void;
  onRetryDirectories: () => Promise<void>;
}

type KindFilter = TimelineKind | 'all';

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'Todo' },
  { value: 'study', label: 'Estudios' },
  { value: 'appointment', label: 'Turnos' },
  { value: 'event', label: 'Consultas' },
  { value: 'prescription', label: 'Recetas' },
  { value: 'episode', label: 'Episodios' },
  { value: 'operation', label: 'Operaciones' },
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
const timelineResources: readonly DirectoryResource[] = [
  'appointments',
  'events',
  'episodes',
  'operations',
];

export function ClinicalTimeline({
  onEditStudy,
  onDeleteStudy,
  onPrintStudy,
  onRetryDirectories,
}: ClinicalTimelineProps) {
  const loadFailed = directoryFailures.value.some(resource => timelineResources.includes(resource));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [year, setYear] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [detailId, setDetailId] = useState<string | null>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);

  const { consultationMode } = preferences.value;
  const all = useMemo(
    () =>
      buildClinicalTimeline({
        studies: visibleStudies.value,
        appointments: visibleAppointments.value,
        medicalEvents: visibleMedicalEvents.value,
        episodes: visibleEpisodes.value,
        operations: visibleOperations.value,
        includeNotes: !consultationMode,
      }),
    [
      visibleStudies.value,
      visibleAppointments.value,
      visibleMedicalEvents.value,
      visibleEpisodes.value,
      visibleOperations.value,
      consultationMode,
    ]
  );

  const years = [...new Set(all.map(item => item.date.slice(0, 4)))].sort().reverse();
  const specialties = [
    ...new Set(all.map(item => item.specialty).filter((value): value is string => Boolean(value))),
  ].sort(compareOptionLabels);
  const filtered = filterClinicalTimeline(all, { query, kind, year, specialty });
  const shown = filtered.slice(0, limit);
  const hasFilters = Boolean(query || kind !== 'all' || year || specialty);
  // Only explicit record links establish a consultation group.
  const parents = shown.filter(
    item => item.kind === 'appointment' || item.event?.kind === 'consultation'
  );
  const children = new Map<string, ClinicalTimelineItem[]>();
  const grouped = new Set<string>();
  for (const item of shown) {
    const parent =
      item.kind === 'study'
        ? parents.find(
            candidate =>
              Boolean(
                item.study?.sourceAppointmentId &&
                candidate.appointment?.id === item.study.sourceAppointmentId
              ) || candidate.event?.studyIds.includes(item.id)
          )
        : item.kind === 'prescription' && !item.event
          ? parents.find(candidate => candidate.appointment?.id === item.id)
          : undefined;
    if (!parent || parent.key === item.key) continue;
    children.set(parent.key, [...(children.get(parent.key) ?? []), item]);
    grouped.add(item.key);
  }

  const detailStudy = detailId
    ? visibleStudies.value.find(item => item.id === detailId)
    : undefined;

  const groups: { year: string; items: ClinicalTimelineItem[] }[] = [];
  for (const item of shown) {
    if (grouped.has(item.key)) continue;
    const itemYear = item.date.slice(0, 4);
    const last = groups[groups.length - 1];
    if (last?.year === itemYear) last.items.push(item);
    else groups.push({ year: itemYear, items: [item] });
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
          <h2 id="clinical-timeline-title" tabIndex={-1}>
            Historia clínica
          </h2>
          <p className="clinical-timeline-desc">
            Estudios, consultas, episodios y operaciones en una sola línea de tiempo.
          </p>
        </div>
        <span className="count-badge" aria-live="polite">
          {filtered.length}
          <span className="sr-only"> registros</span>
        </span>
      </div>

      <search className="clinical-timeline-filters">
        <label className="clinical-timeline-search">
          <span className="sr-only">Buscar en la historia clínica</span>
          <svg className="icon" aria-hidden="true">
            <use href="#i-search" />
          </svg>
          <input
            type="search"
            placeholder="Buscar por título, profesional o fecha…"
            value={query}
            onInput={event => {
              setQuery(event.currentTarget.value);
              setLimit(PAGE_SIZE);
            }}
          />
        </label>
        <button
          type="button"
          className="button secondary timeline-filter-toggle"
          aria-expanded={filtersOpen}
          aria-controls="timeline-filter-fields"
          onClick={() => setFiltersOpen(open => !open)}
        >
          Filtros
        </button>
        <div id="timeline-filter-fields" className="timeline-filter-fields" data-open={filtersOpen}>
          <FilterSelect
            label="Tipo"
            value={kind}
            active={kind !== 'all'}
            onChange={event => {
              setKind(event.currentTarget.value as KindFilter);
              setLimit(PAGE_SIZE);
            }}
          >
            {KIND_OPTIONS.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            label="Año"
            value={year}
            active={Boolean(year)}
            onChange={event => {
              setYear(event.currentTarget.value);
              setLimit(PAGE_SIZE);
            }}
          >
            <option value="">Todos los años</option>
            {years.map(item => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            label="Especialidad"
            value={specialty}
            active={Boolean(specialty)}
            onChange={event => {
              setSpecialty(event.currentTarget.value);
              setLimit(PAGE_SIZE);
            }}
          >
            <option value="">Todas</option>
            {specialties.map(item => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </FilterSelect>
        </div>
        {hasFilters && (
          <button type="button" className="button quiet" onClick={clearFilters}>
            Limpiar filtros
          </button>
        )}
      </search>

      <DirectoryRecovery
        resources={timelineResources}
        onRetry={onRetryDirectories}
        focusTargetId="clinical-timeline-title"
      />
      {groups.length > 0 ? (
        <div className="clinical-timeline-groups">
          {groups.map(group => (
            <section
              key={group.year}
              className="clinical-timeline-year"
              aria-label={`Registros de ${group.year}`}
            >
              <h3>{group.year}</h3>
              <ol className="clinical-timeline-list">
                {group.items.map((item, index) => (
                  <li key={item.key} className="clinical-timeline-item" data-kind={item.kind}>
                    {(index === 0 || group.items[index - 1]?.date !== item.date) && (
                      <time dateTime={item.date}>{formatStudyDate(item.date)}</time>
                    )}
                    <button
                      type="button"
                      className="clinical-timeline-card"
                      aria-haspopup={item.kind === 'study' ? 'dialog' : undefined}
                      onClick={event => open(item, event.currentTarget)}
                    >
                      <span className="clinical-timeline-icon" aria-hidden="true">
                        <svg className="icon">
                          <use href={`#${KIND_ICONS[item.kind]}`} />
                        </svg>
                      </span>
                      <span className="clinical-timeline-body">
                        <strong>{item.title}</strong>
                        <span className="clinical-timeline-sub">{item.subtitle}</span>
                        <span className="clinical-timeline-badges">
                          <span className="tag">{KIND_LABELS[item.kind]}</span>
                          {item.statusLabel && (
                            <span className="status-pill" data-tone={item.tone}>
                              {item.statusLabel}
                            </span>
                          )}
                          {item.badges
                            .filter(badge => badge !== KIND_LABELS[item.kind])
                            .map(badge => (
                              <span key={badge} className="tag">
                                {badge}
                              </span>
                            ))}
                        </span>
                      </span>
                    </button>
                    {children.has(item.key) && (
                      <ul className="timeline-linked-documents" aria-label="Documentos vinculados">
                        {children.get(item.key)?.map(child => (
                          <li key={child.key}>
                            {child.date !== item.date && (
                              <time dateTime={child.date}>{formatStudyDate(child.date)}</time>
                            )}
                            <button
                              className="resumen-link-button"
                              type="button"
                              aria-haspopup={child.kind === 'study' ? 'dialog' : undefined}
                              onClick={event => open(child, event.currentTarget)}
                            >
                              {KIND_LABELS[child.kind]} · {child.title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {filtered.length > shown.length && (
            <button
              type="button"
              className="button secondary clinical-timeline-more"
              onClick={() => setLimit(current => current + PAGE_SIZE)}
            >
              Mostrar más ({filtered.length - shown.length} restantes)
            </button>
          )}
        </div>
      ) : (
        (hasFilters || !loadFailed) && (
          <div className="clinical-timeline-empty">
            <p>
              {hasFilters
                ? `No hay registros${loadFailed ? ' disponibles' : ''} que coincidan con los filtros.`
                : 'Todavía no hay registros con fecha en tu historia clínica.'}
            </p>
            {hasFilters && (
              <button type="button" className="button secondary" onClick={clearFilters}>
                Limpiar filtros
              </button>
            )}
          </div>
        )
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
