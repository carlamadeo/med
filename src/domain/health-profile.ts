import type {Episode, HealthProfile, Medication} from './models';

export const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', '0+', '0-'] as const;

export interface CurrentMedication extends Medication {
    source: 'permanent' | 'episode';
    illness?: string;
}

export function ageFromBirthDate(birthDate: string | undefined, now: Date = new Date()): number | null {
    if (!birthDate) return null;
    const [year, month, day] = birthDate.split('-').map(Number);
    if (!year || !month || !day) return null;
    let age = now.getFullYear() - year;
    if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) age -= 1;
    return age >= 0 ? age : null;
}

export function parseLineList(text: string, limit = 50): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
        const item = raw.trim().slice(0, 120);
        const key = item.toLocaleLowerCase('es');
        if (!item || seen.has(key)) continue;
        seen.add(key);
        result.push(item);
        if (result.length >= limit) break;
    }
    return result;
}

export function currentMedications(
    profile: Pick<HealthProfile, 'regularMedications'> | null | undefined,
    episodes: readonly Episode[],
): CurrentMedication[] {
    const seen = new Set<string>();
    const result: CurrentMedication[] = [];
    const add = (medication: Medication, source: CurrentMedication['source'], illness?: string) => {
        const name = medication.name.trim();
        const key = name.toLocaleLowerCase('es');
        if (!name || seen.has(key)) return;
        seen.add(key);
        result.push({...medication, name, source, illness});
    };
    for (const medication of profile?.regularMedications ?? []) add(medication, 'permanent');
    for (const episode of episodes) {
        if (episode.closed || episode.endDate) continue;
        for (const medication of episode.medications) add(medication, 'episode', episode.illness);
    }
    return result;
}
