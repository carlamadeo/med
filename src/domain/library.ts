/**
 * Pure rules for the study list. Ported from `render()` and `updatePortalOptions()` in the original app.js:
 * what matches a search, how matches are ordered, and which institutions the editor suggests.
 */
import type {Filters, Study} from './models';
import {compareOptionLabels, matchesFormattedDate, matchesWordPrefix, normalize, normalizeSearch} from './utils';

export const COMMON_SPECIALTIES = [
    'Cardiología', 'Clínica médica', 'Dermatología', 'Endocrinología', 'Gastroenterología',
    'Ginecología', 'Hematología', 'Infectología', 'Medicina familiar', 'Nefrología', 'Neumonología',
    'Neurología', 'Nutrición', 'Oftalmología', 'Oncología', 'Otorrinolaringología', 'Pediatría',
    'Psiquiatría', 'Reumatología', 'Traumatología', 'Urología',
] as const;

export function cleanSpecialty(value: unknown): string | undefined {
    return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') || undefined : undefined;
}

export function normalizeDoctorName(name: string): string {
    return normalize(name).replace(/\s+/g, ' ');
}

export function groupStudiesByDoctor(studies: readonly Study[]) {
    const doctors = new Map<string, { key: string; name: string; studyCount: number }>();
    for (const study of studies) {
        const key = normalizeDoctorName(study.doctor);
        if (!key) continue;
        const doctor = doctors.get(key);
        if (doctor) {
            doctor.studyCount += 1;
        } else {
            doctors.set(key, {key, name: study.doctor.trim().replace(/\s+/g, ' '), studyCount: 1});
        }
    }
    return [...doctors.values()].sort((a, b) => b.studyCount - a.studyCount || a.name.localeCompare(b.name, 'es-AR'));
}

export type StudySortOrder =
    | 'date-desc'
    | 'date-asc'
    | 'title'
    | 'title-desc'
    | 'doctor'
    | 'doctor-desc'
    | 'portal'
    | 'portal-desc'
    | 'type';

interface ListResult {
    matches: Study[];
    /** Any search text or filter is active. */
    filtered: boolean;
}

export function hasStudyAttachment(study: Study): boolean {
    return Boolean(study.hasPdf || study.attachmentMime);
}

export function studyAttachmentLabel(study: Study): string {
    return study.attachmentMime ? 'Abrir imagen' : 'Abrir PDF';
}

export function studyFileName(study: Pick<Study, 'date' | 'title'>, mimeType?: string): string {
    const extension = mimeType === 'image/jpeg' ? '.jpg'
        : mimeType === 'image/png' ? '.png'
            : mimeType === 'application/pdf' ? '.pdf' : '.json';
    return `${study.date} ${study.title}`.replace(/[\\/]/g, '-') + extension;
}

export function studyAttachmentName(study: Study): string {
    return study.driveFileName || studyFileName(study, study.attachmentMime ?? 'application/pdf');
}

/** Link that opens the stored report in Google Drive's own viewer. */
export function reportUrl(driveFileId: string): string {
    return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/view`;
}

/** Medium es-AR date, with date-only strings interpreted in local time. */
export function formatStudyDate(date: string | Date): string {
    if (typeof date === 'string') {
        const parts = date.split('-');
        if (parts.length !== 3) return date;
        const year = Number(parts[0]);
        const month = Number(parts[1]);
        const day = Number(parts[2]);
        if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) return date;
        date = new Date(year, month - 1, day);
    }
    return date.toLocaleDateString('es-AR', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

/** Newest first; same-day studies in alphabetical order (Argentine Spanish collation). */
function compareStudies(a: Study, b: Study): number {
    return b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'es-AR');
}

export function studyMatchesQuery(study: Study, query: string): boolean {
    const normalizedQuery = normalizeSearch(query);
    if (!normalizedQuery) return true;
    const terms = normalizedQuery.split(/\s+/);
    const fields = [study.title, study.doctor, study.specialty ?? '', study.portal, study.types.join(' '), study.reportName, study.date].map(normalizeSearch);
    const date = normalizeSearch(formatStudyDate(study.date));
    return (terms.length > 1 && matchesFormattedDate(date, normalizedQuery)) || terms.every(term =>
        fields.some(value => matchesWordPrefix(value, term)) || matchesFormattedDate(date, term),
    );
}

export function filterStudiesByQuery(studies: Study[], query: string): Study[] {
    const normalizedQuery = normalizeSearch(query);
    return normalizedQuery ? studies.filter((study) => studyMatchesQuery(study, normalizedQuery)) : studies;
}

function compareByOrder(a: Study, b: Study, sortOrder: StudySortOrder): number {
    switch (sortOrder) {
        case 'date-asc':
            return a.date.localeCompare(b.date);
        case 'title':
            return a.title.localeCompare(b.title, 'es') || b.date.localeCompare(a.date);
        case 'title-desc':
            return b.title.localeCompare(a.title, 'es') || b.date.localeCompare(a.date);
        case 'doctor':
            return (a.doctor || '').localeCompare(b.doctor || '', 'es') || b.date.localeCompare(a.date);
        case 'doctor-desc':
            return (b.doctor || '').localeCompare(a.doctor || '', 'es') || b.date.localeCompare(a.date);
        case 'portal':
            return (a.portal || '').localeCompare(b.portal || '', 'es') || b.date.localeCompare(a.date);
        case 'portal-desc':
            return (b.portal || '').localeCompare(a.portal || '', 'es') || b.date.localeCompare(a.date);
        case 'type':
            return (a.types[0] ?? '').localeCompare(b.types[0] ?? '', 'es') || b.date.localeCompare(a.date);
        case 'date-desc':
        default:
            return b.date.localeCompare(a.date);
    }
}

export function sortStudies(studies: readonly Study[], sortOrder: StudySortOrder = 'date-desc'): Study[] {
    const list = [...studies];
    list.sort((a, b) => compareByOrder(a, b, sortOrder));
    return list;
}

export function matchStudies(
    studies: readonly Study[],
    filters: Filters,
    categoryTypes: readonly string[] = [],
): ListResult {
    const query = normalizeSearch(filters.query);
    const {type, operationId, portal} = filters;
    const year = (filters.year ?? '').trim();
    const normalizedType = normalize(type);
    const normalizedSpecialty = normalize(filters.specialty ?? '');
    const normalizedDoctor = normalizeDoctorName(filters.doctor ?? '');
    const normalizedPortal = normalize(portal);
    const categories = new Set(categoryTypes.map(normalize));
    const filtered = Boolean(
        query || type || year || normalizedSpecialty || normalizedDoctor ||
        operationId || normalizedPortal || categoryTypes.length,
    );

    const matches = studies.filter((study) => {
        if (year && study.date.slice(0, 4) !== year) return false;
        if (normalizedSpecialty && normalize(study.specialty ?? '') !== normalizedSpecialty) return false;
        if (normalizedDoctor && normalizeDoctorName(study.doctor) !== normalizedDoctor) return false;
        if (operationId && study.operationId !== operationId) return false;
        if (normalizedPortal && normalize(study.portal) !== normalizedPortal) return false;
        if (type && !study.types.some((value) => normalize(value) === normalizedType)) return false;
        if (categories.size && !study.types.some((value) => categories.has(normalize(value)))) return false;
        return !query || studyMatchesQuery(study, query);
    });
    return {matches, filtered};
}

export function filterStudies(
    studies: readonly Study[],
    filters: Filters,
    categoryTypes: readonly string[] = [],
    sortOrder: StudySortOrder = 'date-desc',
): ListResult {
    const result = matchStudies(studies, filters, categoryTypes);
    result.matches.sort((a, b) => compareByOrder(a, b, sortOrder) || compareStudies(a, b));
    return result;
}

function addNormalizedName(names: Map<string, string>, raw: unknown): void {
    if (typeof raw !== 'string') return;
    const name = raw.trim().replace(/\s+/g, ' ');
    if (name && !names.has(normalize(name))) names.set(normalize(name), name);
}

function sortDisplayNames(names: Map<string, string>): string[] {
    return [...names.values()].sort(compareOptionLabels);
}

export function specialtyNames(records: readonly { specialty?: string }[], defaults: readonly string[] = []): string[] {
    const names = new Map<string, string>();
    for (const name of defaults) addNormalizedName(names, name);
    for (const record of records) addNormalizedName(names, record.specialty);
    return sortDisplayNames(names);
}

export function studyYears(records: readonly { date: string }[], defaults: readonly string[] = []): string[] {
    const years = new Set<string>();
    for (const value of defaults) {
        if (/^\d{4}$/.test(value)) years.add(value);
    }
    for (const record of records) {
        const year = record.date.slice(0, 4);
        if (/^\d{4}$/.test(year)) years.add(year);
    }
    return [...years].sort().reverse();
}

/** Distinct institutions already used, ignoring case/accents/extra spaces, sorted for display. */
export function portalNames(
    studies: readonly Study[],
    savedPortals: readonly { name?: string; displayName?: string }[] = [],
): string[] {
    const names = new Map<string, string>();
    for (const study of studies) addNormalizedName(names, study.portal);
    for (const portal of savedPortals) addNormalizedName(names, portal.displayName || portal.name);
    return sortDisplayNames(names);
}

/** Distinct professionals ordered by study count descending, then alphabetically. */
export function doctorNames(
    studies: readonly Study[],
    extraNames: readonly (string | undefined)[] = [],
): string[] {
    const names = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const study of studies) {
        const name = typeof study.doctor === 'string' ? study.doctor.trim().replace(/\s+/g, ' ') : '';
        if (!name) continue;
        const key = normalizeDoctorName(name);
        if (!names.has(key)) names.set(key, name);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const extra of extraNames) addNormalizedName(names, extra);
    return [...names.entries()]
        .sort(([keyA, nameA], [keyB, nameB]) => {
            const diff = (counts.get(keyB) ?? 0) - (counts.get(keyA) ?? 0);
            return diff !== 0 ? diff : nameA.localeCompare(nameB, 'es-AR');
        })
        .map(([, name]) => name);
}

/** Combines predefined study types with custom types already saved in studies, without duplicates. */
export function studyTypeNames(
    availableTypes: readonly string[],
    studies: readonly Study[] = [],
): string[] {
    const names = new Map<string, string>();
    for (const type of availableTypes) addNormalizedName(names, type);
    for (const study of studies) {
        for (const type of study.types) addNormalizedName(names, type);
    }
    return sortDisplayNames(names);
}

/** Counts how many studies use each type and returns the options in display order. */
export function usedStudyTypeCounts(
    studies: readonly Study[],
    selectedTypes: readonly string[] = [],
): { options: string[]; counts: Record<string, number> } {
    const displayNames = new Map<string, string>();
    const countsByKey = new Map<string, number>();
    for (const study of studies) {
        const seenInStudy = new Set<string>();
        for (const raw of study.types) {
            if (typeof raw !== 'string') continue;
            const clean = raw.trim().replace(/\s+/g, ' ');
            if (!clean) continue;
            const key = normalize(clean);
            if (!displayNames.has(key)) displayNames.set(key, clean);
            if (!seenInStudy.has(key)) {
                seenInStudy.add(key);
                countsByKey.set(key, (countsByKey.get(key) ?? 0) + 1);
            }
        }
    }
    for (const raw of selectedTypes) {
        const clean = raw.trim().replace(/\s+/g, ' ');
        if (!clean) continue;
        const key = normalize(clean);
        if (!displayNames.has(key)) {
            displayNames.set(key, clean);
            countsByKey.set(key, 0);
        }
    }
    const entries = [...displayNames.entries()].sort(([, nameA], [, nameB]) => compareOptionLabels(nameA, nameB));
    const options: string[] = [];
    const counts: Record<string, number> = {};
    for (const [key, name] of entries) {
        options.push(name);
        counts[name] = countsByKey.get(key) ?? 0;
    }
    return {options, counts};
}
