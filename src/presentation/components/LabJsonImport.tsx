import { useEffect, useState } from 'preact/hooks';
import {
  availableLabSuggestions,
  LAB_JSON_PROMPT,
  labIndicatorKey,
  parseLabJson,
  type LabSuggestion,
} from '@domain/lab-extraction';
import type { Biomarker } from '@domain/models';
import { LabSuggestions } from './LabSuggestions';

interface LabJsonImportProps {
  editorOpen: boolean;
  biomarkers: Biomarker[];
  onAdd: (suggestions: LabSuggestion[]) => void;
}

export function LabJsonImport({ editorOpen, biomarkers, onAdd }: LabJsonImportProps) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState(0);
  const [suggestions, setSuggestions] = useState<LabSuggestion[]>([]);
  const [selected, setSelected] = useState<LabSuggestion[]>([]);
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    if (!editorOpen) {
      setOpen(false);
      setRaw('');
      setError('');
      setSkipped(0);
      setSuggestions([]);
      setSelected([]);
      setCopyStatus('');
    }
  }, [editorOpen]);

  async function copyPrompt() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(LAB_JSON_PROMPT);
      setCopyStatus('Prompt copiado. Pegalo en Gemini junto con tu informe de Drive.');
    } catch {
      setCopyStatus('No pudimos copiar el prompt automáticamente.');
    }
  }

  function handleParse() {
    const result = parseLabJson(raw);
    setError(result.error ?? '');
    setSkipped(result.skipped);
    setSuggestions(result.suggestions);
    if (!result.suggestions.length) {
      setSelected([]);
      return;
    }
    const available = availableLabSuggestions(biomarkers, result.suggestions);
    const counts = new Map<string, number>();
    for (const { biomarker } of available) {
      const key = labIndicatorKey(biomarker);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    setSelected(available.filter(row => counts.get(labIndicatorKey(row.biomarker)) === 1));
  }

  if (!open) {
    return (
      <button
        type="button"
        className="button secondary button-sm"
        onClick={() => setOpen(true)}
      >
        Importar JSON (Gemini)
      </button>
    );
  }

  return (
    <fieldset className="lab-json-import">
      <legend>Importar desde JSON (Gemini)</legend>
      <p className="hint">
        Copiá el prompt, pedile a Gemini que lea el informe en Drive y pegá acá el JSON que
        devuelve.
      </p>
      <div className="lab-extraction-actions">
        <button
          type="button"
          className="button secondary button-sm"
          onClick={() => void copyPrompt()}
        >
          Copiar prompt para Gemini
        </button>
        <button
          type="button"
          className="button quiet button-sm"
          onClick={() => {
            setOpen(false);
            setError('');
            setCopyStatus('');
          }}
        >
          Ocultar
        </button>
      </div>
      {copyStatus && (
        <p className="hint" role="status">
          {copyStatus}
        </p>
      )}
      <label>
        JSON de resultados
        <textarea
          rows={5}
          value={raw}
          placeholder='[{"indicator":"Glucemia","value":94.5,"unit":"mg/dL","reference":"70 - 100"}]'
          onInput={event => {
            setRaw(event.currentTarget.value);
            if (error) setError('');
          }}
        />
      </label>
      <div className="lab-extraction-actions">
        <button
          type="button"
          className="button secondary button-sm"
          onClick={handleParse}
        >
          Leer JSON
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!error && skipped > 0 && (
        <p className="hint" role="status">
          Se omitieron {skipped}{' '}
          {skipped === 1 ? 'fila sin valor numérico' : 'filas sin valor numérico'}.
        </p>
      )}
      {suggestions.length > 0 && (
        <LabSuggestions
          suggestions={suggestions}
          biomarkers={biomarkers}
          selected={selected}
          onSelect={setSelected}
          onAdd={rows => {
            onAdd(rows);
            setSelected([]);
          }}
        />
      )}
    </fieldset>
  );
}
