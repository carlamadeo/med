import {appointmentAttachments, appointmentStatus} from './appointments';
import {episodeSummary} from './episode-summary';
import {formatStudyDate} from './library';
import type {Appointment, Episode, MedicalEvent, Operation, Study} from './models';
import {matchesFormattedDate, matchesWordPrefix, normalize} from './utils';

export type TimelineKind = 'study' | 'appointment' | 'event' | 'prescription' | 'episode' | 'operation';

export interface ClinicalTimelineItem {
    key: string;
    id: string;
    kind: TimelineKind;
    date: string;
    title: string;
    subtitle: string;
    specialty?: string;
    badges: string[];
    tone: 'primary' | 'success' | 'warning' | 'danger' | 'neutral';
    statusLabel?: string;
    study?: Study;
    appointment?: Appointment;
    event?: MedicalEvent;
    episode?: Episode;
    operation?: Operation;
}

export interface TimelineFilters {
    query?: string;
    kind?: TimelineKind | 'all';
    year?: string;
    specialty?: string;
}

const appointmentStatusLabels = {
    upcoming: 'Próximo',
    overdue: 'Pendiente de cierre',
    completed: 'Realizado',
    cancelled: 'Cancelado',
    absent: 'No asistí',
} as const;

export function buildClinicalTimeline(input: {
    studies: readonly Study[];
    appointments: readonly Appointment[];
    medicalEvents: readonly MedicalEvent[];
    episodes: readonly Episode[];
    operations: readonly Operation[];
    now?: Date;
    includeNotes?: boolean;
}): ClinicalTimelineItem[] {
    const now = input.now ?? new Date();
    const items: ClinicalTimelineItem[] = [];

    for (const study of input.studies) {
        if (!study.date) continue;
        const subtitleParts = [study.doctor, study.portal].filter(Boolean);
        items.push({
            key: `study:${study.id}`,
            id: study.id,
            kind: 'study',
            date: study.date,
            title: study.title,
            subtitle: subtitleParts.join(' · ') || 'Estudio diagnóstico',
            specialty: study.specialty,
            badges: study.types.length ? study.types : ['Estudio'],
            tone: 'primary',
            study,
        });
    }

    for (const appointment of input.appointments) {
        if (!appointment.date) continue;
        const st = appointmentStatus(appointment, now);
        const tone = st === 'completed' ? 'success' : st === 'overdue' ? 'warning' : st === 'upcoming' ? 'primary' : 'neutral';
        const subtitleParts = [appointment.time, appointment.location, input.includeNotes === false ? '' : appointment.reason].filter(Boolean);
        items.push({
            key: `appointment:${appointment.id}`,
            id: appointment.id,
            kind: 'appointment',
            date: appointment.date,
            title: appointment.professional || 'Turno médico',
            subtitle: subtitleParts.join(' · ') || 'Consulta programada',
            specialty: appointment.specialty,
            badges: [appointment.status === 'completed' ? 'Consulta' : 'Turno'],
            tone,
            statusLabel: appointmentStatusLabels[st],
            appointment,
        });
        for (const attachment of appointmentAttachments(appointment)) {
            if (attachment.category !== 'prescription') continue;
            items.push({
                key: `prescription:${appointment.id}:${attachment.id}`,
                id: appointment.id,
                kind: 'prescription',
                date: appointment.date,
                title: attachment.name,
                subtitle: appointment.professional || 'Receta de un turno',
                specialty: appointment.specialty,
                badges: [],
                tone: 'neutral',
            });
        }
    }

    for (const event of input.medicalEvents) {
        if (!event.date) continue;
        const kindLabel = event.kind === 'consultation' ? 'Consulta sin turno' : 'Receta';
        items.push({
            key: `event:${event.id}`,
            id: event.id,
            kind: 'event',
            date: event.date,
            title: event.doctor || kindLabel,
            subtitle: input.includeNotes === false ? kindLabel : event.notes || kindLabel,
            specialty: event.specialty,
            badges: [kindLabel],
            tone: event.kind === 'consultation' ? 'primary' : 'neutral',
            event,
        });
    }

    for (const episode of input.episodes) {
        const summary = episodeSummary(episode);
        const date = summary.startDate || episode.endDate || '';
        if (!date) continue;
        const metaParts: string[] = [];
        if (summary.duration !== null) {
            metaParts.push(`${summary.duration} ${summary.duration === 1 ? 'día' : 'días'}`);
        }
        if (summary.peakTemperature !== null) {
            metaParts.push(`Pico ${summary.peakTemperature.toLocaleString('es-AR')} °C`);
        }
        if (episode.medications.length > 0) {
            metaParts.push(episode.medications.map((m) => m.name).filter(Boolean).join(', '));
        }
        items.push({
            key: `episode:${episode.id}`,
            id: episode.id,
            kind: 'episode',
            date,
            title: summary.illness,
            subtitle: metaParts.join(' · ') || 'Episodio de salud',
            badges: summary.topSymptoms.slice(0, 3).map((s) => s.name),
            tone: summary.isClosed ? 'neutral' : 'warning',
            statusLabel: summary.isClosed ? 'Finalizado' : 'En curso',
            episode,
        });
    }

    for (const operation of input.operations) {
        if (!operation.date) continue;
        const subtitleParts = [operation.type, operation.surgeon, operation.institution].filter(Boolean);
        items.push({
            key: `operation:${operation.id}`,
            id: operation.id,
            kind: 'operation',
            date: operation.date,
            title: operation.name,
            subtitle: subtitleParts.join(' · ') || 'Procedimiento quirúrgico',
            badges: ['Operación'],
            tone: 'danger',
            operation,
        });
    }

    return items.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'es-AR'));
}

export function filterClinicalTimeline(
    items: readonly ClinicalTimelineItem[],
    filters: TimelineFilters,
): ClinicalTimelineItem[] {
    const query = normalize(filters.query ?? '');
    const specialty = normalize(filters.specialty ?? '');
    const year = filters.year ?? '';
    const kind = filters.kind && filters.kind !== 'all' ? filters.kind : '';

    return items.filter((item) => {
        if (kind === 'appointment') {
            if (item.kind !== 'appointment' && item.event?.kind !== 'consultation') return false;
        } else if (kind === 'prescription') {
            if (item.kind !== 'prescription' && item.event?.kind !== 'prescription') return false;
        } else if (kind && item.kind !== kind) return false;
        if (year && !item.date.startsWith(`${year}-`)) return false;
        if (specialty && normalize(item.specialty ?? '') !== specialty) return false;
        if (!query) return true;
        const searchable = [
            item.title,
            item.subtitle,
            item.specialty ?? '',
            item.statusLabel ?? '',
            item.date,
            ...item.badges,
        ];
        return searchable.some((value) => matchesWordPrefix(normalize(value), query))
            || matchesFormattedDate(normalize(formatStudyDate(item.date)), query);
    });
}
