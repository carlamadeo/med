import {useState} from 'preact/hooks';
import {formatStudyDate} from '@domain/library';
import {matchesFormattedDate, matchesWordPrefix, normalize} from '@domain/utils';

interface RelatedOption {
    id: string;
    label: string;
    keywords?: string;
    date?: string;
}

interface EventRelatedPickerProps {
    name: 'studyId' | 'documentId' | 'appointmentId' | 'eventId';
    options: RelatedOption[];
    initialIds?: string[];
    title?: string;
    searchLabel?: string;
    emptyLabel?: string;
    missingLabel?: string;
}

const DEFAULT_LABELS: Record<EventRelatedPickerProps['name'], {
    title: string;
    searchLabel: string;
    emptyLabel: string;
    missingLabel: string;
}> = {
    studyId: {
        title: 'Estudios relacionados',
        searchLabel: 'Buscar estudios relacionados',
        emptyLabel: 'No hay estudios para vincular.',
        missingLabel: 'Estudio no disponible',
    },
    documentId: {
        title: 'Documentos relacionados',
        searchLabel: 'Buscar documentos relacionados',
        emptyLabel: 'No hay documentos para vincular.',
        missingLabel: 'Documento no disponible',
    },
    appointmentId: {
        title: 'Turnos y consultas vinculados',
        searchLabel: 'Buscar turnos o consultas',
        emptyLabel: 'No hay turnos ni consultas para vincular.',
        missingLabel: 'Turno no disponible',
    },
    eventId: {
        title: 'Consultas y recetas sin turno',
        searchLabel: 'Buscar consultas o recetas',
        emptyLabel: 'No hay consultas ni recetas sin turno para vincular.',
        missingLabel: 'Evento no disponible',
    },
};

export function EventRelatedPicker({
                                       name,
                                       options,
                                       initialIds = [],
                                       title: customTitle,
                                       searchLabel: customSearchLabel,
                                       emptyLabel: customEmptyLabel,
                                       missingLabel: customMissingLabel,
                                   }: EventRelatedPickerProps) {
    const [selected, setSelected] = useState(() => new Set(initialIds));
    const [query, setQuery] = useState('');
    const defaults = DEFAULT_LABELS[name];
    const title = customTitle ?? defaults.title;
    const searchLabel = customSearchLabel ?? defaults.searchLabel;
    const emptyLabel = customEmptyLabel ?? defaults.emptyLabel;
    const missingLabel = customMissingLabel ?? defaults.missingLabel;
    const availableIds = new Set(options.map(option => option.id));
    const missing = [...selected].filter(id => !availableIds.has(id)).map(id => ({id, label: missingLabel}));
    const entries: RelatedOption[] = [...options, ...missing];
    const search = normalize(query);
    const matches = search ? entries.filter(({label, keywords, date}) =>
        matchesWordPrefix(normalize(`${label} ${keywords ?? ''}`), search)
        || (date && matchesFormattedDate(normalize(formatStudyDate(date)), search)),
    ) : entries;

    const toggle = (id: string) => setSelected(previous => {
        const next = new Set(previous);
        if (!next.delete(id)) next.add(id);
        return next;
    });

    return (
        <details className="event-related">
            <summary tabIndex={0}>
                <span>{title}</span>
                <span className="count-badge" aria-live="polite">
                    {selected.size}<span
                    className="sr-only"> {selected.size === 1 ? 'seleccionado' : 'seleccionados'}</span>
                </span>
                <svg className="icon" aria-hidden="true">
                    <use href="#i-chevron-down"/>
                </svg>
            </summary>
            {[...selected].map(id => <input key={id} type="hidden" name={name} value={id}/>)}
            <div className="event-related-panel">
                {entries.length > 0 ? (
                        <>
                            <input type="search" aria-label={searchLabel} placeholder={searchLabel}
                                   value={query} onInput={event => setQuery(event.currentTarget.value)}
                                   onKeyDown={event => {
                                       if (event.key === 'Enter') event.preventDefault();
                                   }}/>
                            {matches.length > 0 ? (
                                <div className="event-related-options">
                                    {matches.map(({id, label, date}) => (
                                        <button key={id} type="button" className="event-related-option"
                                                aria-pressed={selected.has(id)} onClick={() => toggle(id)}>
                                            <span>{date && name !== 'documentId' ? `${label} · ${formatStudyDate(date)}` : label}</span>
                                            <svg className="icon" aria-hidden="true"><use href="#i-check"/></svg>
                                        </button>
                                    ))}
                                </div>
                            ) : <p className="event-related-empty" role="status">Sin coincidencias</p>}
                        </>
                    ) :
                    <p className="event-related-empty">{emptyLabel}</p>}
            </div>
        </details>
    );
}
