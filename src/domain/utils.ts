/** Lowercase, accent-insensitive form used for every user-facing comparison. */
export function normalize(str: string): string {
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

export function normalizeSearch(value: string): string {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

/** Matches a normalized query at the beginning of a word in normalized text. */
export function matchesWordPrefix(value: string, query: string): boolean {
    const literal = query.replace(/[.*+?^${}|[\]\\]/g, '\\$&');
    return new RegExp('(?:^|[^\\p{L}\\p{M}\\p{N}])' + literal, 'u').test(value);
}

/** The separator in a formatted Spanish date is not a searchable term by itself. */
export function matchesFormattedDate(date: string, query: string): boolean {
    return query !== 'de' && matchesWordPrefix(date, query);
}

/** Orders Spanish option labels alphabetically, with generic alternatives at the end. */
export function compareOptionLabels(a: string, b: string): number {
    const other = /^otr[oa]s?$/;
    return Number(other.test(normalize(a))) - Number(other.test(normalize(b)))
        || a.localeCompare(b, 'es-AR', {sensitivity: 'base'});
}

/**
 * Validates a viewer link: empty is allowed, anything else must be a plain http(s) URL without credentials.
 * Returns the normalized href; throws for anything unsafe or unparseable.
 */
export function viewerURL(value: string): string {
    if (!value) return '';
    const link = new URL(value);
    if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) throw new Error('Invalid viewer link');
    return link.href;
}

/** A real calendar date written as YYYY-MM-DD, not before 1900 (same rule as the original extract.js). */
export function isValidDate(date: unknown): date is string {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1900-01-01') return false;
    const instant = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === date;
}

/** Calendar date in the user's local time zone, for study dates. */
export function todayLocal(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function isValidStudyDate(date: unknown): date is string {
    return isValidDate(date) && date <= todayLocal();
}
