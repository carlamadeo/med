import {
  availableLabSuggestions,
  labIndicatorKey,
  type LabSuggestion,
} from '@domain/lab-extraction';
import type { Biomarker } from '@domain/models';

interface LabSuggestionsProps {
  suggestions: LabSuggestion[];
  biomarkers: Biomarker[];
  selected: LabSuggestion[];
  onSelect: (suggestions: LabSuggestion[]) => void;
  onAdd: (suggestions: LabSuggestion[]) => void;
}

export function LabSuggestions({
  suggestions,
  biomarkers,
  selected,
  onSelect,
  onAdd,
}: LabSuggestionsProps) {
  const available = availableLabSuggestions(biomarkers, suggestions);
  const picked = selected.filter(row => available.includes(row));

  if (!suggestions.length) {
    return (
      <p className="hint" role="status">
        No encontramos resultados numéricos en las tablas de texto del PDF. Podés cargarlos a mano.
      </p>
    );
  }
  if (!available.length) {
    return (
      <p className="hint" role="status">
        Los indicadores detectados ya están en Resultados de laboratorio.
      </p>
    );
  }

  const counts = new Map<string, number>();
  for (const { biomarker } of available) {
    const key = labIndicatorKey(biomarker);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const pickedRows = new Set(picked);
  const unpickedUnique = available.filter(
    row => counts.get(labIndicatorKey(row.biomarker)) === 1 && !pickedRows.has(row)
  );

  return (
    <fieldset className="lab-suggestions">
      <legend>Resultados encontrados</legend>
      <p className="hint">
        Marcá las filas que quieras guardar. Si necesitás corregirlas antes, pulsá Agregar
        resultados seleccionados.
      </p>
      <div className="lab-extraction-actions">
        <button
          type="button"
          className="button secondary button-sm"
          disabled={!unpickedUnique.length}
          onClick={() => onSelect([...picked, ...unpickedUnique])}
        >
          Seleccionar todo
        </button>
        <button
          type="button"
          className="button secondary button-sm"
          disabled={!picked.length}
          onClick={() => onSelect([])}
        >
          Deseleccionar todo
        </button>
      </div>
      {counts.size < available.length && (
        <p className="hint">
          Si un indicador tiene varias opciones con la misma unidad, elegí su fila por separado.
        </p>
      )}
      <ul className="lab-suggestion-list">
        {available.map(row => (
          <li key={`${row.page}-${row.excerpt}`}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={pickedRows.has(row)}
                onChange={event => {
                  const key = labIndicatorKey(row.biomarker);
                  const others = picked.filter(item => labIndicatorKey(item.biomarker) !== key);
                  onSelect(event.currentTarget.checked ? [...others, row] : others);
                }}
              />
              <span>
                <strong>
                  {row.biomarker.indicator} ·{' '}
                  {row.biomarker.value.toLocaleString('es-AR', { maximumSignificantDigits: 21 })}{' '}
                  {row.biomarker.unit}
                </strong>
                {' · '}Página {row.page}
                {row.biomarker.reference && <> · Referencia {row.biomarker.reference}</>}
                <small>{row.excerpt}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="button secondary button-sm"
        disabled={!picked.length}
        onClick={() => onAdd(picked)}
      >
        Agregar resultados seleccionados{picked.length > 0 && ` (${picked.length})`}
      </button>
    </fieldset>
  );
}
