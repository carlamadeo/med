import type {Appointment, Biomarker, PreventiveCheck, ReimbursementStatus, Study} from './models';
import {
    canonicalLabIndicator,
    canonicalLabUnit,
    cleanLabReference,
    formatLabIndicatorName,
    preferDisplayIndicator,
} from './lab-normalization';
import {isValidDate, normalize, todayLocal} from './utils';

const shortText = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 120) : '';

export function cleanBiomarkers(value: unknown): Biomarker[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap(raw => {
        if (!raw || typeof raw !== 'object') return [];
        const indicator = shortText(raw.indicator);
        if (!indicator || typeof raw.value !== 'number' || !Number.isFinite(raw.value)) return [];
        const sourceIndicator = shortText(raw.source?.indicator);
        return [{
            indicator, value: raw.value, unit: shortText(raw.unit), reference: cleanLabReference(shortText(raw.reference)),
            ...(sourceIndicator ? {source: {
                indicator: sourceIndicator,
                unit: shortText(raw.source.unit),
                ...(Number.isSafeInteger(raw.source.page) && raw.source.page > 0 ? {page: raw.source.page} : {}),
                ...(raw.source.pendingReview === true ? {pendingReview: true} : {}),
            }} : {}),
        }];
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
        if (!id || seen.has(id) || !name || (!type && !specialty) ||
            !Number.isInteger(months) || months < 1 || months > 120) return [];
        seen.add(id);
        return [{id, name, type, specialty, intervalMonths: months}];
    });
}

export function preventiveStatus(check: PreventiveCheck, studies: readonly Study[], today = todayLocal()) {
    const type = normalize(check.type ?? '');
    const specialty = normalize(check.specialty ?? '');
    const lastDate = studies.reduce<string | undefined>((latest, study) => {
        if (!isValidDate(study.date) || study.date > today ||
            (type && !study.types.some(item => normalize(item) === type)) ||
            (specialty && normalize(study.specialty ?? '') !== specialty)) return latest;
        return !latest || study.date > latest ? study.date : latest;
    }, undefined);
    if (!lastDate) return {lastDate, dueDate: undefined, status: 'unrecorded' as const};

    const date = new Date(`${lastDate}T00:00:00Z`);
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + check.intervalMonths + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
    const dueDate = date.toISOString().slice(0, 10);
    const daysRemaining = (date.getTime() - Date.parse(today)) / 86_400_000;
    const status = daysRemaining < 0 ? 'overdue' : daysRemaining <= 30 ? 'upcoming' : 'current';
    return {lastDate, dueDate, status} as const;
}

interface BiomarkerSeries {
    key: string;
    indicator: string;
    unit: string;
    points: Array<Biomarker & {date: string; studyId: string; studyTitle: string}>;
}

export function biomarkerSeries(studies: readonly Study[]): BiomarkerSeries[] {
    const groups = new Map<string, BiomarkerSeries>();
    for (const study of studies) {
        if (!isValidDate(study.date)) continue;
        for (const result of cleanBiomarkers(study.biomarkers)) {
            const indicator = canonicalLabIndicator(result.indicator);
            const unit = canonicalLabUnit(result.unit);
            const key = JSON.stringify([indicator.key, unit]);
            const existing = groups.get(key);
            const display = indicator.label ?? formatLabIndicatorName(result.indicator);
            const group = existing ?? {key, indicator: display, unit, points: []};
            if (existing && !indicator.label) {
                group.indicator = preferDisplayIndicator(existing.indicator, display);
            }
            group.points.push({...result, date: study.date, studyId: study.id, studyTitle: study.title});
            groups.set(key, group);
        }
    }
    for (const group of groups.values()) group.points.sort((a, b) => a.date.localeCompare(b.date));
    return [...groups.values()].sort((a, b) => a.indicator.localeCompare(b.indicator, 'es-AR') || a.unit.localeCompare(b.unit));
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
        if (appointment.reimbursementStatus === 'paid') reimbursed += Math.round((appointment.reimbursedAmount ?? 0) * 100);
    }
    return {spent: spent / 100, reimbursed: reimbursed / 100, net: (spent - reimbursed) / 100};
}
