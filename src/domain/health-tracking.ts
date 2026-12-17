import type { Appointment, Biomarker, PreventiveCheck, ReimbursementStatus, Study } from './models';
import {
  alternativeLabUnits,
  convertLabReference,
  convertLabValue,
  evaluateLabReference,
  labReferenceStatus,
  labUnitFamily,
  parseLabReference,
  canonicalLabIndicator,
  canonicalLabUnit,
  cleanLabReference,
  formatLabIndicatorName,
} from './lab-normalization';
import type {
  LabReferenceAssessment,
  LabReferenceBounds,
  LabReferenceStatus,
} from './lab-normalization';
import { isValidDate, normalize, todayLocal } from './utils';

const shortText = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 120) : '');

export function cleanBiomarkers(value: unknown): Biomarker[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(raw => {
    if (!raw || typeof raw !== 'object') return [];
    const indicator = shortText(raw.indicator);
    if (!indicator || typeof raw.value !== 'number' || !Number.isFinite(raw.value)) return [];
    const sourceIndicator = shortText(raw.source?.indicator);
    return [
      {
        indicator,
        value: raw.value,
        unit: shortText(raw.unit),
        reference:
          typeof raw.reference === 'string'
            ? cleanLabReference(raw.reference)?.slice(0, 120)
            : undefined,
        ...(sourceIndicator
          ? {
              source: {
                indicator: sourceIndicator,
                unit: shortText(raw.source.unit),
                ...(Number.isSafeInteger(raw.source.page) && raw.source.page > 0
                  ? { page: raw.source.page }
                  : {}),
                ...(raw.source.pendingReview === true ? { pendingReview: true } : {}),
              },
            }
          : {}),
      },
    ];
  });
}

export function cleanPreventiveChecks(value: unknown): PreventiveCheck[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap(raw => {
    if (!raw || typeof raw !== 'object') return [];
    const id = shortText(raw.id);
    const name = shortText(raw.name);
    const type = shortText(raw.type) || undefined;
    const specialty = shortText(raw.specialty) || undefined;
    const months = Number(raw.intervalMonths);
    if (
      !id ||
      seen.has(id) ||
      !name ||
      (!type && !specialty) ||
      !Number.isInteger(months) ||
      months < 1 ||
      months > 120
    )
      return [];
    seen.add(id);
    return [{ id, name, type, specialty, intervalMonths: months }];
  });
}

export function preventiveStatus(
  check: PreventiveCheck,
  studies: readonly Study[],
  today = todayLocal()
) {
  const type = normalize(check.type ?? '');
  const specialty = normalize(check.specialty ?? '');
  const lastDate = studies.reduce<string | undefined>((latest, study) => {
    if (
      !isValidDate(study.date) ||
      study.date > today ||
      (type && !study.types.some(item => normalize(item) === type)) ||
      (specialty && normalize(study.specialty ?? '') !== specialty)
    )
      return latest;
    return !latest || study.date > latest ? study.date : latest;
  }, undefined);
  if (!lastDate) return { lastDate, dueDate: undefined, status: 'unrecorded' as const };

  const date = new Date(`${lastDate}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + check.intervalMonths + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  const dueDate = date.toISOString().slice(0, 10);
  const daysRemaining = (date.getTime() - Date.parse(today)) / 86_400_000;
  const status = daysRemaining < 0 ? 'overdue' : daysRemaining <= 30 ? 'upcoming' : 'current';
  return { lastDate, dueDate, status } as const;
}

export interface BiomarkerPoint extends Biomarker {
  date: string;
  studyId: string;
  studyTitle: string;
  original: Biomarker;
  status: 'validated' | 'provisional';
  referenceStatus: LabReferenceStatus;
  referenceAssessment: LabReferenceAssessment;
  referenceBounds?: LabReferenceBounds;
  warnings: string[];
  scaleSuspect: boolean;
}

export interface BiomarkerSeries {
  key: string;
  indicator: string;
  unit: string;
  provisional: boolean;
  alternativeUnits: string[];
  points: BiomarkerPoint[];
}

function seriesId(identity: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(identity)) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

export function biomarkerSeries(studies: readonly Study[]): BiomarkerSeries[] {
  const groups = new Map<string, Array<{ result: Biomarker; study: Study; label: string }>>();
  for (const study of studies) {
    if (!isValidDate(study.date)) continue;
    for (const result of cleanBiomarkers(study.biomarkers)) {
      const indicator = canonicalLabIndicator(result.indicator);
      const family =
        indicator.key.startsWith('glucemia') &&
        (canonicalLabUnit(result.unit, result.indicator) === 'mmol/L' ||
          labUnitFamily(result.unit, result.indicator) === 'mass/volume')
          ? 'glucose-concentration'
          : labUnitFamily(result.unit, result.indicator);
      const key = JSON.stringify([indicator.key, family]);
      const group = groups.get(key) ?? [];
      group.push({
        result,
        study,
        label: indicator.label ?? formatLabIndicatorName(result.indicator),
      });
      groups.set(key, group);
    }
  }
  return [...groups.entries()]
    .map(([key, entries]): BiomarkerSeries => {
      entries.sort(
        (a, b) => a.study.date.localeCompare(b.study.date) || a.study.id.localeCompare(b.study.id)
      );
      const validated = entries.filter(entry => !entry.result.source?.pendingReview);
      const target = (validated.at(-1) ?? entries.at(-1))!;
      const unit = canonicalLabUnit(target.result.unit, target.result.indicator);
      const points = entries.map(({ result, study }): BiomarkerPoint => {
        const provisional = result.source?.pendingReview === true;
        const warnings: string[] = [];
        if (provisional) warnings.push('Resultado pendiente de revisión');
        if (!result.unit) warnings.push('Unidad ausente');
        if (result.value < 0) warnings.push('Valor negativo: revisar');
        if (!result.reference) warnings.push('Referencia ausente');
        else if (!parseLabReference(result.reference, result.unit, result.value))
          warnings.push('Referencia no interpretable');
        const converted = convertLabValue(result.indicator, result.value, result.unit, unit);
        if (converted === undefined) warnings.push('No se pudo convertir la unidad');
        const value = converted ?? Number.NaN;
        const referenceAssessment = evaluateLabReference(
          result.value,
          result.reference,
          result.unit
        );
        return {
          ...result,
          value,
          unit,
          original: result,
          date: study.date,
          studyId: study.id,
          studyTitle: study.title,
          status: provisional ? 'provisional' : 'validated',
          referenceStatus: labReferenceStatus(result.value, result.reference, result.unit),
          referenceAssessment,
          referenceBounds: convertLabReference(
            result.indicator,
            result.reference,
            result.unit,
            unit,
            result.value
          ),
          warnings,
          scaleSuspect: false,
        };
      });
      // Large discrepancies can indicate a transcription or identity error.
      // Preserve the values and require review before plotting them.
      for (const point of points) {
        const magnitude = Math.abs(point.value);
        if (!magnitude || !Number.isFinite(magnitude)) continue;
        const extreme = points.some(other => {
          const comparison = Math.abs(other.value);
          return (
            comparison > 0 &&
            Number.isFinite(comparison) &&
            Math.max(magnitude, comparison) / Math.min(magnitude, comparison) >= 1000
          );
        });
        if (extreme) {
          point.scaleSuspect = true;
          point.warnings.push('Cambio extremo de escala: revisar valor y unidad');
        }
      }
      return {
        key: seriesId(key),
        indicator: target.label,
        unit,
        points,
        provisional: validated.length === 0,
        alternativeUnits: [
          ...new Set([
            ...entries.map(entry => canonicalLabUnit(entry.result.unit, entry.result.indicator)),
            ...alternativeLabUnits(unit, target.result.indicator),
          ]),
        ].filter(
          candidate =>
            candidate !== unit &&
            convertLabValue(target.result.indicator, 1, unit, candidate) !== undefined
        ),
      };
    })
    .sort(
      (a, b) => a.indicator.localeCompare(b.indicator, 'es-AR') || a.unit.localeCompare(b.unit)
    );
}

export const reimbursementLabels: Record<ReimbursementStatus, string> = {
  pending: 'Pendiente',
  submitted: 'Presentado',
  paid: 'Cobrado',
};

export function cleanReimbursementStatus(value: unknown): ReimbursementStatus | undefined {
  return value === 'pending' || value === 'submitted' || value === 'paid' ? value : undefined;
}

export function annualExpenses(appointments: readonly Appointment[], year: string) {
  let spent = 0;
  let reimbursed = 0;
  for (const appointment of appointments) {
    if (appointment.status !== 'completed' || !appointment.date.startsWith(`${year}-`)) continue;
    spent += Math.round((appointment.cost ?? 0) * 100);
    if (appointment.reimbursementStatus === 'paid')
      reimbursed += Math.round((appointment.reimbursedAmount ?? 0) * 100);
  }
  return { spent: spent / 100, reimbursed: reimbursed / 100, net: (spent - reimbursed) / 100 };
}
