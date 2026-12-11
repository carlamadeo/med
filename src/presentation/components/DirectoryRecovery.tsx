import {directoriesLoading, directoryFailures, offline, type DirectoryResource} from '../state/store';

const labels: Record<DirectoryResource, string> = {
    operations: 'las operaciones',
    portals: 'los portales',
    doctors: 'los médicos',
    events: 'las consultas y recetas sin turno',
    episodes: 'los episodios',
    appointments: 'los turnos',
    profile: 'la ficha médica',
    reminders: 'los recordatorios',
};

const list = new Intl.ListFormat('es-AR');

interface Props {
    resources: readonly DirectoryResource[];
    onRetry: () => Promise<void>;
    focusTargetId: string;
}

export function DirectoryRecovery({resources, onRetry, focusTargetId}: Props) {
    const failures = directoryFailures.value.filter(resource => resources.includes(resource));
    if (!failures.length) return null;

    const affected = list.format(failures.map(resource => labels[resource]));
    const retrying = directoriesLoading.value;
    const unavailable = retrying || offline.value;

    async function retry(trigger: HTMLButtonElement) {
        if (directoriesLoading.value || offline.value) return;
        await onRetry();
        const stillUnavailable = directoryFailures.value.some(resource => resources.includes(resource));
        if (!stillUnavailable && (document.activeElement === trigger || document.activeElement === document.body)) {
            document.getElementById(focusTargetId)?.focus();
        }
    }

    return (
        <div className="directory-recovery">
            <svg className="icon" aria-hidden="true"><use href="#i-alert"/></svg>
            <p role="status">
                {retrying ? `Reintentando la carga de ${affected}…`
                    : `No se pudieron actualizar ${affected}.`}
            </p>
            <button type="button" className="button secondary button-sm" aria-disabled={unavailable}
                    onClick={event => void retry(event.currentTarget)}>
                Reintentar
            </button>
        </div>
    );
}
