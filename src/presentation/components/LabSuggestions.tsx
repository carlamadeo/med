import {useState} from 'preact/hooks';
import {availableLabSuggestions, labIndicatorKey, type LabSuggestion} from '@domain/lab-extraction';
import type {Biomarker} from '@domain/models';

interface LabSuggestionsProps {
    suggestions: LabSuggestion[];
    biomarkers: Biomarker[];
    onAdd: (suggestions: LabSuggestion[]) => void;
}

export function LabSuggestions({suggestions, biomarkers, onAdd}: LabSuggestionsProps) {
    const [selected, setSelected] = useState<LabSuggestion[]>([]);
    const available = availableLabSuggestions(biomarkers, suggestions);
    const picked = selected.filter(row => available.includes(row));

    if (!suggestions.length) {
        return <p className="hint" role="status">No encontramos resultados numéricos en las tablas de texto del PDF. Podés cargarlos a mano.</p>;
    }
    if (!available.length) {
        return <p className="hint" role="status">Los indicadores detectados ya están en Resultados de laboratorio.</p>;
    }

    return (
        <fieldset className="lab-suggestions">
            <legend>Resultados encontrados</legend>
            <p className="hint">Compará las filas con el informe y elegí cuáles agregar. Podés editarlas en Resultados de laboratorio antes de guardar.</p>
            <ul className="lab-suggestion-list">
                {available.map(row => (
                    <li key={`${row.page}-${row.excerpt}`}>
                        <label className="checkbox">
                            <input type="checkbox" checked={picked.includes(row)} onChange={event => {
                                const key = labIndicatorKey(row.biomarker);
                                const others = picked.filter(item => labIndicatorKey(item.biomarker) !== key);
                                setSelected(event.currentTarget.checked ? [...others, row] : others);
                            }}/>
                            <span>
                                <strong>{row.biomarker.indicator} · {row.biomarker.value.toLocaleString('es-AR', {maximumSignificantDigits: 21})} {row.biomarker.unit}</strong>
                                {' · '}Página {row.page}
                                {row.biomarker.reference && <> · Referencia {row.biomarker.reference}</>}
                                <small>{row.excerpt}</small>
                            </span>
                        </label>
                    </li>
                ))}
            </ul>
            <button type="button" className="button secondary button-sm" disabled={!picked.length} onClick={() => {
                onAdd(picked);
                setSelected([]);
            }}>
                Agregar resultados seleccionados{picked.length > 0 && ` (${picked.length})`}
            </button>
        </fieldset>
    );
}
