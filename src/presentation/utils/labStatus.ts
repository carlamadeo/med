import type { BiomarkerPoint } from '@domain/health-tracking';
import type { LabReferenceAssessmentState } from '@domain/lab-normalization';

export type LabStatusTone = 'success' | 'warning' | 'danger';

export interface LabStatusDisplay {
  label: string;
  tone: LabStatusTone;
}

export function labStatusDisplay(state: LabReferenceAssessmentState): LabStatusDisplay | null {
  switch (state) {
    case 'within':
      return { label: 'En rango', tone: 'success' };
    case 'near-low':
    case 'near-high':
      return { label: 'Al límite', tone: 'warning' };
    case 'low':
      return { label: '↓ Bajo', tone: 'danger' };
    case 'high':
      return { label: '↑ Alto', tone: 'danger' };
    case 'unknown':
      return null;
  }
}

const isOut = (s: LabReferenceAssessmentState) => s === 'low' || s === 'high';
const isBorderline = (s: LabReferenceAssessmentState) => s === 'near-low' || s === 'near-high';
const isWithin = (s: LabReferenceAssessmentState) => s === 'within';
const isKnown = (s: LabReferenceAssessmentState) => s !== 'unknown';

function numericTrendLabel(points: readonly BiomarkerPoint[]): string {
  if (points.length < 2) return '1 medición';
  const prev = points[points.length - 2]!.value;
  const curr = points[points.length - 1]!.value;
  if (!Number.isFinite(prev) || !Number.isFinite(curr)) return `${points.length} mediciones`;
  if (prev === 0) {
    return curr > 0 ? 'Subió vs. anterior' : curr < 0 ? 'Bajó vs. anterior' : 'Estable';
  }
  const pctChange = ((curr - prev) / Math.abs(prev)) * 100;
  if (pctChange >= 5) return 'Subió vs. anterior';
  if (pctChange <= -5) return 'Bajó vs. anterior';
  return 'Estable';
}

export function describeLabEvolution(points: readonly BiomarkerPoint[]): string {
  if (points.length <= 1) return '1 medición';
  const clean = points.filter(p => !p.scaleSuspect && Number.isFinite(p.value));
  const active = clean.length >= 2 ? clean : points;
  const states = active.map(p => p.referenceAssessment.state);
  const latest = states[states.length - 1]!;
  const earlierKnown = states.slice(0, -1).filter(isKnown);
  const lastKnownEarlier = earlierKnown[earlierKnown.length - 1];

  if (latest === 'unknown' || earlierKnown.length === 0) {
    return numericTrendLabel(active);
  }

  if (latest === 'low' || latest === 'high') {
    if (earlierKnown.every(s => s === latest)) {
      return latest === 'low' ? 'Siempre bajo' : 'Siempre alto';
    }
    if (earlierKnown.every(isOut)) return 'Siempre fuera de rango';
    if (lastKnownEarlier === 'within') {
      return latest === 'high' ? 'Antes en rango · ahora alto' : 'Antes en rango · ahora bajo';
    }
    if (lastKnownEarlier && isBorderline(lastKnownEarlier)) {
      return latest === 'high' ? 'Estaba al límite · subió' : 'Estaba al límite · bajó';
    }
    if (lastKnownEarlier === latest) {
      return latest === 'high' ? 'Persiste alto' : 'Persiste bajo';
    }
    return numericTrendLabel(active);
  }

  if (latest === 'within') {
    if (earlierKnown.every(isWithin)) return 'Siempre en rango';
    if (earlierKnown.some(isOut)) {
      return lastKnownEarlier && (isOut(lastKnownEarlier) || isBorderline(lastKnownEarlier))
        ? 'Mejoró · volvió a rango'
        : 'En rango · antes alterado';
    }
    if (earlierKnown.some(isBorderline)) return 'Volvió a rango';
    return 'En rango';
  }

  // Borderline ('near-low' | 'near-high')
  if (earlierKnown.every(isBorderline)) return 'Siempre al límite';
  if (lastKnownEarlier && isOut(lastKnownEarlier)) return 'Mejoró · aún al límite';
  if (lastKnownEarlier === 'within') {
    return latest === 'near-high' ? 'En subida · al límite' : 'En baja · al límite';
  }
  return 'Al límite';
}
