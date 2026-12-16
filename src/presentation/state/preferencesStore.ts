import {signal} from '@preact/signals';
import {DEFAULT_APPOINTMENT_TIME_ZONE, isAppointmentTimeZone} from '@domain/appointments';
import type {ViewMode} from '@domain/models';

type Theme = 'system' | 'light' | 'dark';

export interface Preferences {
    theme: Theme;
    initialView: ViewMode;
    pageSize: number;
    timeZone: string;
    consultationMode: boolean;
    geminiApiKey: string;
}

const STORAGE_KEY = 'mis-estudios-preferences';
export const PAGE_SIZE_OPTIONS = [25, 50, 100];
export const INITIAL_VIEW_OPTIONS: ReadonlyArray<{value: ViewMode; label: string}> = [
    {value: 'resumen', label: 'Resumen'},
    {value: 'cronologia', label: 'Biblioteca'},
    {value: 'categoria', label: 'Biblioteca por tipo'},
    {value: 'historia', label: 'Historia clínica'},
    {value: 'turnos', label: 'Turnos y consultas'},
    {value: 'episodios', label: 'Episodios'},
    {value: 'laboratorio', label: 'Laboratorio'},
    {value: 'perfil', label: 'Ficha médica'},
    {value: 'portales', label: 'Portales e instituciones'},
    {value: 'medicos', label: 'Médicos'},
    {value: 'operaciones', label: 'Operaciones'},
    {value: 'intake', label: 'Bandeja de entrada'},
];

export const defaultPreferences: Preferences = {
    theme: 'system',
    initialView: 'resumen',
    pageSize: 50,
    timeZone: DEFAULT_APPOINTMENT_TIME_ZONE,
    consultationMode: false,
    geminiApiKey: '',
};

function validate(value: Partial<Preferences>): Preferences {
    return {
        theme: value.theme === 'light' || value.theme === 'dark' ? value.theme : defaultPreferences.theme,
        initialView: INITIAL_VIEW_OPTIONS.find(option => option.value === value.initialView)?.value ??
            defaultPreferences.initialView,
        pageSize: value.pageSize && PAGE_SIZE_OPTIONS.includes(value.pageSize)
            ? value.pageSize
            : defaultPreferences.pageSize,
        timeZone: isAppointmentTimeZone(value.timeZone) ? value.timeZone : defaultPreferences.timeZone,
        consultationMode: value.consultationMode === true,
        geminiApiKey: typeof value.geminiApiKey === 'string' ? value.geminiApiKey.trim().slice(0, 200) : '',
    };
}

function load(): Preferences {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) return validate(JSON.parse(stored) ?? {});
        const theme = localStorage.getItem('mis-estudios-theme');
        if (theme === 'light' || theme === 'dark') return {...defaultPreferences, theme};
    } catch {
        // The browser can block or clear local storage.
    }
    return {...defaultPreferences};
}

export const preferences = signal(load());

export function setPreferences(patch: Partial<Preferences>): void {
    const next = validate({...preferences.peek(), ...patch});
    preferences.value = next;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // Keep the settings in memory when local storage is unavailable.
    }
}
