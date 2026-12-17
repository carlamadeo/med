import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { convertLabReference, convertLabValue } from '@domain/lab-normalization';
import type { BiomarkerSeries } from '@domain/health-tracking';
import { formatStudyDate } from '@domain/library';
import { labStatusDisplay } from '../utils/labStatus';
import { useFocusTrap, useModalDialog } from '../utils/focusTrap';

export const labNumber = (value: number) =>
  value.toLocaleString('es-AR', { maximumSignificantDigits: 12 });

interface Props {
  series: BiomarkerSeries;
  onClose: () => void;
  onReport: (id: string, trigger: HTMLButtonElement) => void;
  onEdit?: (id: string) => void;
}

export function LabSeriesDetail({ series, onClose, onReport }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const chart = useRef<HTMLElement>(null);
  const [period, setPeriod] = useState('all');
  const [unit, setUnit] = useState(series.unit);
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(360);
  useModalDialog(dialog, true);
  useFocusTrap(dialog);
  useEffect(() => {
    if (!chart.current || typeof ResizeObserver === 'undefined') return;
    let frame: number | undefined;
    let lastWidth: number | undefined;
    let pendingWidth: number | undefined;
    const observer = new ResizeObserver(entries => {
      const measured = entries[0]?.contentRect.width;
      if (!measured || measured <= 0) return;
      const next = Math.max(260, Math.round(measured));
      if (next === (pendingWidth ?? lastWidth)) return;
      pendingWidth = next;
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const nextWidth = pendingWidth;
        pendingWidth = undefined;
        if (nextWidth === undefined || nextWidth === lastWidth) return;
        lastWidth = nextWidth;
        setWidth(current => (current === nextWidth ? current : nextWidth));
      });
    });
    observer.observe(chart.current);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [period, unit]);
  const points = useMemo(() => {
    const end = Date.parse(series.points.at(-1)?.date ?? '');
    const years = period === '1a' ? 1 : period === '3a' ? 3 : period === '5a' ? 5 : 0;
    const cutoff = new Date(end);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
    return series.points
      .filter(p => !years || Date.parse(p.date) >= cutoff.getTime())
      .map(p => ({
        ...p,
        converted: convertLabValue(p.indicator, p.value, series.unit, unit),
        bounds: convertLabReference(
          p.indicator,
          p.original.reference,
          p.original.unit,
          unit,
          p.original.value
        ),
      }));
  }, [series, period, unit]);
  const plotted = points.filter(
    p => !p.scaleSuspect && p.converted !== undefined && Number.isFinite(p.converted)
  );
  const active = (selected === null ? plotted.at(-1) : plotted[selected]) ?? plotted.at(-1);
  const firstBounds = plotted[0]?.bounds;
  const sharedBounds =
    firstBounds?.lower !== undefined &&
    firstBounds.upper !== undefined &&
    plotted.every(
      p => p.bounds?.lower === firstBounds.lower && p.bounds?.upper === firstBounds.upper
    )
      ? firstBounds
      : undefined;
  const values = [
    ...plotted.map(p => p.converted!),
    ...(sharedBounds ? [sharedBounds.lower!, sharedBounds.upper!] : []),
  ];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low || Math.max(Math.abs(high) * 0.1, 1)) * 0.1;
  const min = low - pad;
  const max = high + pad;
  const left = Math.min(78, Math.max(48, labNumber(max).length * 7 + 8));
  const right = width - 18;
  const bottom = 186;
  const y = (n: number) => bottom - ((n - min) / (max - min)) * 164;
  const start = Date.parse(plotted[0]?.date ?? '');
  const end = Date.parse(plotted.at(-1)?.date ?? '');
  const x = (date: string) =>
    end === start
      ? (left + right) / 2
      : left + ((Date.parse(date) - start) / (end - start)) * (right - left);
  const day = 86_400_000;
  const duration = end - start;
  const tickCount = Math.min(width < 480 ? 3 : 5, Math.floor(duration / day) + 1);
  const dateFormat: Intl.DateTimeFormatOptions =
    duration <= 180 * day
      ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
      : duration >= 730 * day
        ? { year: 'numeric', timeZone: 'UTC' }
        : { month: 'short', year: 'numeric', timeZone: 'UTC' };
  const ticks = Array.from({ length: Math.max(1, tickCount) }, (_, i) => {
    const fraction = tickCount <= 1 ? 0.5 : i / (tickCount - 1);
    const time = start + duration * fraction;
    return {
      position: left + (right - left) * fraction,
      label: new Date(time).toLocaleDateString('es-AR', dateFormat),
    };
  }).filter((tick, i, all) => all.findIndex(other => other.label === tick.label) === i);
  const recent = points.at(-1);
  const highlighted = selected === null ? recent : active;
  const highlightedBadge = highlighted
    ? labStatusDisplay(highlighted.referenceAssessment.state)
    : null;
  return (
    <dialog
      ref={dialog}
      className={`dialog lab-detail${expanded ? ' lab-expanded' : ''}`}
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
      {highlighted && (
        <p role="status">
          <small>{selected === null ? 'Último resultado' : 'Medición seleccionada'}</small>
          <span className="lab-value-line">
            <strong>
              {selected === null
                ? `${labNumber(highlighted.original.value)} ${highlighted.original.unit}`
                : `${labNumber(active!.converted!)} ${unit}`}
            </strong>
            {highlightedBadge && (
              <span className="lab-status" data-tone={highlightedBadge.tone}>
                {highlightedBadge.label}
              </span>
            )}
          </span>{' '}
          · {formatStudyDate(highlighted.date)}
          {highlighted.original.reference && (
            <small>
              Referencia original: {highlighted.original.reference} {highlighted.original.unit}
            </small>
          )}
        </p>
      )}
      <div className="lab-controls">
        <label>
          Período
          <select
            value={period}
            onChange={e => {
              setPeriod(e.currentTarget.value);
              setSelected(null);
            }}
          >
            <option value="1a">1 año</option>
            <option value="3a">3 años</option>
            <option value="5a">5 años</option>
            <option value="all">Todo</option>
          </select>
        </label>
        {series.alternativeUnits.length > 0 && (
          <label>
            Unidad
            <select
              value={unit}
              onChange={e => {
                setUnit(e.currentTarget.value);
                setSelected(null);
              }}
            >
              {[series.unit, ...series.alternativeUnits].map(u => (
                <option key={u} value={u}>
                  {u || 'Sin unidad'}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          className="button secondary"
          aria-pressed={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Reducir gráfico' : 'Ampliar gráfico'}
        </button>
      </div>
      {plotted.length > 0 ? (
        <figure className="lab-chart" ref={chart}>
          <svg
            viewBox={`0 0 ${width} 224`}
            role="group"
            aria-label={`Evolución temporal de ${series.indicator}`}
          >
            {sharedBounds && (
              <rect
                className="lab-band"
                x={left}
                width={right - left}
                y={y(sharedBounds.upper!)}
                height={y(sharedBounds.lower!) - y(sharedBounds.upper!)}
              />
            )}
            {[0, 1, 2, 3].map(i => {
              const value = min + ((max - min) * i) / 3;
              return (
                <g key={i}>
                  <line className="lab-grid" x1={left} x2={right} y1={y(value)} y2={y(value)} />
                  <text x={left - 5} y={y(value) + 4} textAnchor="end">
                    {Number(value.toPrecision(3)).toLocaleString('es-AR')}
                  </text>
                </g>
              );
            })}
            <polyline
              className="lab-line"
              fill="none"
              points={plotted.map(p => `${x(p.date)},${y(p.converted!)}`).join(' ')}
            />
            {plotted.map((p, i) => {
              const dotTone = labStatusDisplay(p.referenceAssessment.state)?.tone;
              return (
                <g
                  key={i}
                  className="lab-point"
                  role="button"
                  aria-pressed={active === p}
                  tabIndex={0}
                  aria-label={`${formatStudyDate(p.date)} · ${labNumber(p.converted!)} ${unit}`}
                  onClick={() => setSelected(i)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelected(i);
                    }
                  }}
                >
                  <circle cx={x(p.date)} cy={y(p.converted!)} r="12" fill="transparent" />
                  <circle
                    className="lab-dot"
                    data-tone={dotTone}
                    cx={x(p.date)}
                    cy={y(p.converted!)}
                    r={active === p ? 6 : 4}
                  />
                </g>
              );
            })}
            {ticks.map((tick, i) => (
              <text
                key={tick.label}
                x={tick.position}
                y="210"
                textAnchor={
                  ticks.length === 1
                    ? 'middle'
                    : i === 0
                      ? 'start'
                      : i === ticks.length - 1
                        ? 'end'
                        : 'middle'
                }
              >
                {tick.label}
              </text>
            ))}
          </svg>
          {(sharedBounds || duration <= 180 * day) && (
            <figcaption>
              {sharedBounds && (
                <span className="lab-legend">
                  <span className="lab-legend-swatch" aria-hidden="true" />
                  Intervalo de referencia
                </span>
              )}
              {duration <= 180 * day && (
                <span>
                  {new Date(start).getUTCFullYear() === new Date(end).getUTCFullYear()
                    ? new Date(start).getUTCFullYear()
                    : `${new Date(start).getUTCFullYear()}–${new Date(end).getUTCFullYear()}`}
                </span>
              )}
            </figcaption>
          )}
        </figure>
      ) : (
        <p>No hay mediciones comparables para graficar.</p>
      )}
      {points.some(
        p => p.scaleSuspect || p.converted === undefined || !Number.isFinite(p.converted)
      ) && (
        <p className="hint">
          Algunas mediciones se omitieron por diferencias de escala o unidad. Consultá los informes.
        </p>
      )}
      <h3>Historial</h3>
      <ul className="lab-history">
        {points.toReversed().map((p, i) => {
          const itemBadge = labStatusDisplay(p.referenceAssessment.state);
          return (
            <li key={i}>
              <span>
                <span className="lab-value-line">
                  <span>
                    <strong>{formatStudyDate(p.date)}</strong> · Original{' '}
                    {labNumber(p.original.value)} {p.original.unit}
                  </span>
                  {itemBadge && (
                    <span className="lab-status" data-tone={itemBadge.tone}>
                      {itemBadge.label}
                    </span>
                  )}
                </span>
                <small>
                  {p.studyTitle}
                  {p.original.source?.page ? ` · Página ${p.original.source.page}` : ''}
                </small>
                {p.warnings
                  .filter(w => !w.includes('pendiente de revisión'))
                  .map(w => (
                    <small key={w}>{w}</small>
                  ))}
              </span>
              <button
                className="button secondary button-sm"
                onClick={e => onReport(p.studyId, e.currentTarget)}
              >
                Informe
              </button>
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}
