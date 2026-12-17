import type { BiomarkerPoint, BiomarkerSeries } from '@domain/health-tracking';
import { convertLabReference } from '@domain/lab-normalization';
import { formatStudyDate } from '@domain/library';
import { labNumber } from './LabSeriesDetail';
import { labStatusDisplay } from '../utils/labStatus';

interface LabSparklineProps {
  series: BiomarkerSeries;
  points: readonly BiomarkerPoint[];
}

const WIDTH = 132;
const HEIGHT = 32;
const PAD_X = 7;
const PAD_Y = 5;

export function LabSparkline({ series, points }: LabSparklineProps) {
  const recent = points.slice(-8);
  if (recent.length < 2) return null;

  const latest = recent[recent.length - 1]!;
  const bounds = convertLabReference(
    latest.indicator,
    latest.original.reference,
    latest.original.unit,
    series.unit,
    latest.original.value
  );

  const hasLower = bounds?.lower !== undefined && Number.isFinite(bounds.lower);
  const hasUpper = bounds?.upper !== undefined && Number.isFinite(bounds.upper);

  const values = recent.map(p => p.value);
  let minV = Math.min(...values);
  let maxV = Math.max(...values);
  if (hasLower) minV = Math.min(minV, bounds!.lower!);
  if (hasUpper) maxV = Math.max(maxV, bounds!.upper!);

  const span = Math.max(maxV - minV, 1);
  minV -= span * 0.14;
  maxV += span * 0.14;

  const xFor = (index: number) => PAD_X + (index / (recent.length - 1)) * (WIDTH - PAD_X * 2);
  const yFor = (val: number) => PAD_Y + ((maxV - val) / (maxV - minV)) * (HEIGHT - PAD_Y * 2);

  const polyPoints = recent
    .map((p, index) => `${xFor(index).toFixed(1)},${yFor(p.value).toFixed(1)}`)
    .join(' ');

  const bandX = PAD_X - 4;
  const bandWidth = WIDTH - (PAD_X - 4) * 2;
  const yTopLimit = hasUpper ? yFor(bounds!.upper!) : PAD_Y - 2;
  const yBotLimit = hasLower ? yFor(bounds!.lower!) : HEIGHT - PAD_Y + 2;

  return (
    <svg
      className="lab-sparkline"
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      aria-hidden="true"
    >
      {(hasLower || hasUpper) && (
        <rect
          className="lab-spark-band"
          x={bandX}
          y={yTopLimit}
          width={bandWidth}
          height={Math.max(2, yBotLimit - yTopLimit)}
          rx={3}
        />
      )}
      {hasUpper && !hasLower && (
        <line
          className="lab-spark-limit"
          x1={bandX}
          y1={yTopLimit}
          x2={WIDTH - bandX}
          y2={yTopLimit}
        />
      )}
      {hasLower && !hasUpper && (
        <line
          className="lab-spark-limit"
          x1={bandX}
          y1={yBotLimit}
          x2={WIDTH - bandX}
          y2={yBotLimit}
        />
      )}
      <polyline className="lab-spark-line" fill="none" points={polyPoints} />
      {recent.map((p, index) => {
        const isLast = index === recent.length - 1;
        const badge = labStatusDisplay(p.referenceAssessment.state);
        const tooltip = `${formatStudyDate(p.date)} · ${labNumber(p.value)} ${series.unit}${
          badge ? ` (${badge.label})` : ''
        }`;
        return (
          <circle
            key={`${p.studyId}-${p.date}-${index}`}
            className="lab-spark-dot"
            data-tone={badge?.tone ?? 'neutral'}
            cx={xFor(index)}
            cy={yFor(p.value)}
            r={isLast ? 4 : 3}
          >
            <title>{tooltip}</title>
          </circle>
        );
      })}
    </svg>
  );
}
