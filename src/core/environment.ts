/** Keep existing production keys intact while separating staging on the same origin. */
export const isStaging = import.meta.env.VITE_APP_ENV === 'staging';

export function environmentKey(key: string, staging = isStaging): string {
    return staging ? `staging:${key}` : key;
}
