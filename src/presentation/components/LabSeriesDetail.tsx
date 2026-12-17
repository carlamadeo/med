import { useMemo, useRef, useState } from 'preact/hooks';
import { convertLabReference, convertLabValue } from '@domain/lab-normalization';
import type { BiomarkerPoint, BiomarkerSeries } from '@domain/health-tracking';
import { formatStudyDate } from '@domain/library';
import { useFocusTrap, useModalDialog } from '../utils/focusTrap';

export const labNumber = (value: number) =>
  value.toLocaleString('es-AR', { maximumSignificantDigits: 12 });

function referenceText(reference: string, unit: string): string {
  if (!unit || reference.toLocaleLowerCase().includes(unit.toLocaleLowerCase())) return reference;
  return `${reference} ${unit}`;
}

interface Props {
  series: BiomarkerSeries;
  onClose: () => void;
  onReport: (id: string, trigger: HTMLButtonElement) => void;
  onEdit: (id: string) => void;
}

export function LabSeriesDetail({ series, onClose, onReport, onEdit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [period, setPeriod] = useState('all');
  const [unit, setUnit] = useState(series.unit);
  const [verified, setVerified] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  useModalDialog(dialog, true);
  useFocusTrap(dialog);
  const points = useMemo(() => {
    const end = Date.parse(series.points.at(-1)?.date ?? '');
    const months = period === '6m' ? 6 : period === '1a' ? 12 : period === '5a' ? 60 : 0;
    const cutoff = new Date(end);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
    return series.points
      .filter(
        p =>
          (!verified || p.status === 'validated') &&
          (!months || Date.parse(p.date) >= cutoff.getTime())
      )
      .flatMap(p => {
        const value =
          unit === '__original__'
            ? p.original.value
            : convertLabValue(p.indicator, p.value, series.unit, unit);
        if (value === undefined || !Number.isFinite(value)) return [];
        return [
          {
            ...p,
            value,
            bounds:
              p.status === 'validated'
                ? convertLabReference(
                    p.indicator,
                    p.original.reference,
                    p.original.unit,
                    unit === '__original__' ? p.original.unit : unit
                  )
                : undefined,
          },
        ];
      });
  }, [series, unit, period, verified]);
  const active = selected !== null ? points[selected] : points.at(-1);
  const plotted = unit === '__original__' ? [] : points.filter(p => !p.scaleSuspect);
  const latestReference = series.points.findLast(
    p => p.status === 'validated' && p.referenceBounds
  );
  const currentBounds =
    latestReference && unit !== '__original__'
      ? convertLabReference(
          latestReference.indicator,
          latestReference.original.reference,
          latestReference.original.unit,
          unit
        )
      : undefined;
  const bounds = [
    ...plotted.flatMap(p =>
      [p.value, p.bounds?.lower, p.bounds?.upper].filter(
        (n): n is number => n !== undefined && Number.isFinite(n)
      )
    ),
    currentBounds?.lower,
    currentBounds?.upper,
  ].filter((n): n is number => n !== undefined && Number.isFinite(n));
  const min = Math.min(...bounds);
  const max = Math.max(...bounds);
  const span = max - min || Math.max(Math.abs(max) * 0.1, 1);
  const y = (n: number) => 180 - ((n - min) / span) * 145;
  const start = Date.parse(plotted[0]?.date ?? '');
  const end = Date.parse(plotted.at(-1)?.date ?? '');
  const x = (p: BiomarkerPoint) =>
    end === start ? 300 : 48 + ((Date.parse(p.date) - start) / (end - start)) * 520;
  const statusText = {
    low: 'Por debajo',
    high: 'Por encima',
    within: 'En rango',
    unknown: 'Sin estado interpretable',
  };
  return (
    <dialog
      ref={dialog}
      className="dialog lab-detail"
      aria-labelledby="lab-series-title"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-heading">
        <div>
          <p className="eyebrow">Evolución</p>
          <h2 id="lab-series-title">{series.indicator}</h2>
        </div>
        <button className="button secondary" onClick={onClose}>
          Cerrar
        </button>
      </div>
      <div className="lab-controls">
        <label>
          Período{' '}
          <select
            value={period}
            onChange={e => {
              setPeriod(e.currentTarget.value);
              setSelected(null);
            }}
          >
            <option value="6m">6 meses</option>
            <option value="1a">1 año</option>
            <option value="5a">5 años</option>
            <option value="all">Todo</option>
          </select>
        </label>
        <label>
          Unidad{' '}
          <select
            value={unit}
            onChange={e => {
              setUnit(e.currentTarget.value);
              setSelected(null);
            }}
          >
            <option value="__original__">Original de cada informe</option>
            {[series.unit, ...series.alternativeUnits].map(u => (
              <option key={u} value={u}>
                {u || 'Sin unidad'}
              </option>
            ))}
          </select>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={verified}
            onChange={e => {
              setVerified(e.currentTarget.checked);
              setSelected(null);
            }}
          />{' '}
          Solo verificados
        </label>
      </div>
      {points.length > 0 ? (
        <>
          {plotted.length > 0 && (
            <figure className="lab-chart">
              <svg
                viewBox="0 0 600 218"
                role="img"
                aria-label={'Evolución temporal de ' + series.indicator}
              >
                <path d="M48 20 V180 H568" className="lab-axis" fill="none" />
                {currentBounds && (
                  <rect
                    x="48"
                    width="520"
                    y={y(currentBounds.upper ?? max)}
                    height={Math.max(
                      0,
                      y(currentBounds.lower ?? min) - y(currentBounds.upper ?? max)
                    )}
                    className="lab-band-current"
                  />
                )}
                {plotted.map((p, i) => {
                  const b = p.bounds;
                  if (
                    p.studyId === latestReference?.studyId &&
                    p.original === latestReference.original
                  )
                    return null;
                  if (b?.lower === undefined || b.upper === undefined) return null;
                  const left = i === 0 ? 48 : (x(plotted[i - 1]!) + x(p)) / 2;
                  const right = i === plotted.length - 1 ? 568 : (x(p) + x(plotted[i + 1]!)) / 2;
                  return (
                    <rect
                      key={i}
                      x={left}
                      y={y(b.upper)}
                      width={Math.max(0, right - left)}
                      height={Math.max(0, y(b.lower) - y(b.upper))}
                      className="lab-band"
                    />
                  );
                })}
                <polyline
                  points={plotted.map(p => `${x(p)},${y(p.value)}`).join(' ')}
                  className="lab-line"
                  fill="none"
                />
                {plotted.map((p, i) => (
                  <circle
                    key={i}
                    cx={x(p)}
                    cy={y(p.value)}
                    r={selected === points.indexOf(p) ? 6 : 4}
                    className={p.status === 'provisional' ? 'lab-dot provisional' : 'lab-dot'}
                    onClick={() => setSelected(points.indexOf(p))}
                  >
                    <title>
                      {formatStudyDate(p.date)} · {labNumber(p.value)}{' '}
                      {unit === '__original__' ? p.original.unit : unit}
                    </title>
                  </circle>
                ))}
                <text x="48" y="205">
                  {formatStudyDate(plotted[0]!.date)}
                </text>
                <text x="568" y="205" textAnchor="end">
                  {formatStudyDate(plotted.at(-1)!.date)}
                </text>
                <text x="44" y="28" textAnchor="end">
                  {labNumber(max)}
                </text>
                <text x="44" y="180" textAnchor="end">
                  {labNumber(min)}
                </text>
              </svg>
              <figcaption>
                Banda verde intensa · Última referencia validada.
                {latestReference &&
                  ` ${formatStudyDate(latestReference.date)} · ${latestReference.studyTitle}.`}{' '}
                Bandas claras · Referencias históricas de cada informe. Seleccioná una medición en
                la lista.
              </figcaption>
            </figure>
          )}
          {unit === '__original__' && (
            <p>Valores originales por informe. Las unidades pueden variar.</p>
          )}
          {unit !== '__original__' && plotted.length < points.length && (
            <p>
              Se omitieron del gráfico mediciones con cambios extremos de escala. Revisá los
              informes.
            </p>
          )}
          {active && (
            <p role="status">
              <strong>
                {formatStudyDate(active.date)} · {labNumber(active.value)}{' '}
                {unit === '__original__' ? active.original.unit : unit}
              </strong>
              {' · '}
              {active.status === 'provisional' ? 'Provisional' : statusText[active.referenceStatus]}
              {active.original.reference &&
                ` · Referencia original: ${referenceText(active.original.reference, active.original.unit)}`}
              <small>
                Fuente · {active.studyTitle}
                {active.original.source?.page ? ` · Página ${active.original.source.page}` : ''}
              </small>
            </p>
          )}
          <ul className="lab-history">
            {points.toReversed().map((p, reverseIndex) => {
              const index = points.length - 1 - reverseIndex;
              return (
                <li key={index}>
                  <button
                    className="button ghost"
                    aria-pressed={selected === index}
                    onClick={() => setSelected(index)}
                  >
                    {formatStudyDate(p.date)} · {labNumber(p.value)}{' '}
                    {unit === '__original__' ? p.original.unit : unit}
                  </button>
                  <small>
                    Fuente · {p.studyTitle}
                    {p.original.source?.page ? ` · Página ${p.original.source.page}` : ''}
                  </small>
                  <span>
                    {p.status === 'provisional' ? 'Provisional' : statusText[p.referenceStatus]}
                  </span>
                  {p.warnings.length > 0 && <small>{p.warnings.join(' · ')}</small>}
                  <small>
                    Original {labNumber(p.original.value)} {p.original.unit}
                    {p.scaleSuspect && ' · Escala por revisar'}
                  </small>
                  <button
                    className="button secondary button-sm"
                    onClick={e => onReport(p.studyId, e.currentTarget)}
                  >
                    Informe
                  </button>
                  <button className="button secondary button-sm" onClick={() => onEdit(p.studyId)}>
                    Corregir
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p>No hay mediciones para estos filtros.</p>
      )}
    </dialog>
  );
}
