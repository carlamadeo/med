import {isValidDate} from '@domain/utils';
import {libraryAdvancedFilters, libraryHasAdvancedFilters, libraryResults, visibleStudies} from '../state/store';

const flags = [
    ['onlyPdf', 'Solo con adjunto'],
    ['onlyViewer', 'Solo con visor'],
    ['onlyPrinted', 'Con copia impresa'],
] as const;

export function LibraryAdvancedFilters() {
    const filters = libraryAdvancedFilters.value;
    const years = [...new Set(visibleStudies.value.map(study => study.date.slice(0, 4)))]
        .filter(year => /^\d{4}$/.test(year)).sort().reverse().slice(0, 6);

    function updateDate(field: 'from' | 'to', value: string) {
        libraryAdvancedFilters.value = {...filters, [field]: isValidDate(value) ? value : ''};
    }

    return (
        <details className="library-advanced" open={libraryHasAdvancedFilters.value || undefined}>
            <summary>Filtros avanzados</summary>
            <div className="library-advanced-content">
                <div className="library-advanced-dates">
                    <label>Desde
                        <input type="date" value={filters.from} onInput={event => updateDate('from', event.currentTarget.value)}/>
                    </label>
                    <label>Hasta
                        <input type="date" value={filters.to} onInput={event => updateDate('to', event.currentTarget.value)}/>
                    </label>
                </div>
                {years.length > 0 && <div className="library-advanced-options" role="group" aria-label="Filtrar por año">
                    {years.map(year => {
                        const from = `${year}-01-01`;
                        const to = `${year}-12-31`;
                        const active = filters.from === from && filters.to === to;
                        return <button key={year} type="button" className={`button button-sm ${active ? 'primary' : 'secondary'}`}
                                       aria-pressed={active} onClick={() => {
                                           libraryAdvancedFilters.value = {...filters, from: active ? '' : from, to: active ? '' : to};
                                       }}>{year}</button>;
                    })}
                </div>}
                <div className="library-advanced-options" role="group" aria-label="Características del estudio">
                    {flags.map(([field, label]) => <label key={field}>
                        <input type="checkbox" checked={filters[field]} onChange={event => {
                            libraryAdvancedFilters.value = {...filters, [field]: event.currentTarget.checked};
                        }}/>
                        {label}
                    </label>)}
                </div>
                {libraryResults.value.invalidRange && <p className="form-error" role="status">
                    La fecha Hasta tiene que ser igual o posterior a Desde.
                </p>}
            </div>
        </details>
    );
}
