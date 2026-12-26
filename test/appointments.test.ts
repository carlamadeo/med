import {describe, expect, it} from 'vitest';
import {
    appointmentStatus,
    appointmentInstant,
    buildGoogleCalendarEvent,
    cleanLocation,
    extractDoctorSurname,
    googleCalendarEventId,
    nextAppointmentAttachmentBaseName,
    validateAppointment,
} from '@domain/appointments';
import type {AppointmentDraft} from '@domain/models';

const draft: AppointmentDraft = {
    date: '2026-11-20',
    time: '10:30',
    timeZone: 'America/Argentina/Buenos_Aires',
    professional: '',
    notes: '',
    status: 'scheduled',
    cost: null,
    coverage: null
};

describe('appointments', () => {
    it('accepts optional details and distinguishes unknown cost from zero', () => {
        expect(validateAppointment(draft)).toEqual([]);
        expect(validateAppointment({...draft, cost: 0})).toEqual([]);
        expect(validateAppointment({...draft, cost: -1})).toContain('Ingresá un importe válido.');
    });

    it('validates date, time and time zone', () => {
        expect(validateAppointment({...draft, date: '2026-02-30', time: '25:00', timeZone: 'invalid'})).toHaveLength(3);
    });

    it('distinguishes overdue appointments from completed and cancelled ones', () => {
        const now = new Date('2026-11-20T14:00:00Z');
        expect(appointmentStatus(draft, now)).toBe('overdue');
        expect(appointmentStatus({...draft, status: 'completed'}, now)).toBe('completed');
        expect(appointmentStatus({...draft, status: 'cancelled'}, now)).toBe('cancelled');
        expect(appointmentStatus({...draft, status: 'absent'}, now)).toBe('absent');
        expect(appointmentStatus(draft, new Date('2026-11-20T13:00:00Z'))).toBe('upcoming');
    });

    it('resolves valid instants and rejects nonexistent local times while choosing the earliest repeated time', () => {
        expect(appointmentInstant(draft)?.toISOString()).toBe('2026-11-20T13:30:00.000Z');
        expect(appointmentInstant({
            ...draft,
            date: '2026-03-08',
            time: '02:30',
            timeZone: 'America/New_York'
        })).toBeNull();
        expect(appointmentInstant({
            ...draft,
            date: '2026-11-01',
            time: '01:30',
            timeZone: 'America/New_York'
        })?.toISOString()).toBe('2026-11-01T05:30:00.000Z');
    });

    it('normalizes optional locations and generates opaque base32hex Google Calendar IDs', async () => {
        expect(cleanLocation('  Av.   Santa Fe 1234  ')).toBe('Av. Santa Fe 1234');
        expect(cleanLocation('   ')).toBeUndefined();
        expect(cleanLocation(null)).toBeUndefined();

        const first = await googleCalendarEventId('drive-qa-123');
        const second = await googleCalendarEventId('drive-qa-123');
        expect(first).toBe(second);
        expect(first).toMatch(/^[a-v0-9]{52}$/);
        expect(first).not.toContain('drive-qa-123');
    });

    it.each([15, 60, 1440] as const)('sends a popup %i minutes before the appointment', minutes => {
        const payload = buildGoogleCalendarEvent({...draft, id: 'appt', revision: '1', reminderMinutes: minutes}, 'id');
        expect(payload.reminders).toEqual({useDefault: false, overrides: [{method: 'popup', minutes}]});
    });

    it('sends two popups, one day and two hours before the appointment', () => {
        const payload = buildGoogleCalendarEvent({
            ...draft, id: 'appt', revision: '1', calendarReminders: 'day-and-two-hours',
        }, 'id');
        expect(payload.reminders).toEqual({
            useDefault: false,
            overrides: [{method: 'popup', minutes: 1440}, {method: 'popup', minutes: 120}],
        });
    });

    it('builds descriptive Google Calendar event payloads with "Turno ..." summary and no notifications', async () => {
        const eventId = await googleCalendarEventId('appt-1');
        const payload = buildGoogleCalendarEvent(
            {
                ...draft,
                id: 'appt-1',
                revision: '1',
                date: '2026-11-20',
                time: '14:30',
                professional: 'Dra. Perez',
                specialty: 'Cardiología',
                location: '  Av. Santa Fe 1234  ',
                notes: 'Llevar orden',
            },
            eventId,
        );
        expect(payload).toEqual({
            id: eventId,
            status: 'confirmed',
            summary: 'Turno Dra. Perez',
            location: 'Av. Santa Fe 1234',
            description: 'Especialidad: Cardiología\nLugar: Av. Santa Fe 1234\nNotas: Llevar orden',
            start: {dateTime: '2026-11-20T17:30:00.000Z', timeZone: 'America/Argentina/Buenos_Aires'},
            end: {dateTime: '2026-11-20T18:00:00.000Z', timeZone: 'America/Argentina/Buenos_Aires'},
            reminders: {
                useDefault: false,
                overrides: [],
            },
        });

        const bySpecialty = buildGoogleCalendarEvent(
            {...draft, id: 'appt-2', revision: '1', specialty: 'Cardiología'},
            eventId,
        );
        expect(bySpecialty.summary).toBe('Turno Cardiología');

        const prefixed = buildGoogleCalendarEvent(
            {...draft, id: 'appt-3', revision: '1', professional: 'Turno ecografía'},
            eventId,
        );
        expect(prefixed.summary).toBe('Turno ecografía');

        const minimal = buildGoogleCalendarEvent({...draft, id: 'appt-4', revision: '1'}, eventId);
        expect(minimal.summary).toBe('Turno médico');
        expect(minimal.location).toBe('');
        expect(minimal.description).toBe('');
    });

    it('extracts the doctor surname across honorific titles, compound surnames, and comma formats', () => {
        expect(extractDoctorSurname('Dr. Pérez')).toBe('Pérez');
        expect(extractDoctorSurname('Dra. Ana Pérez')).toBe('Pérez');
        expect(extractDoctorSurname('Dra.Pérez')).toBe('Pérez');
        expect(extractDoctorSurname('Lic. María Laura Gómez')).toBe('Gómez');
        expect(extractDoctorSurname('Prof. Dr. Juan Carlos De La Cruz')).toBe('De La Cruz');
        expect(extractDoctorSurname('Dr. Luis Del Valle')).toBe('Del Valle');
        expect(extractDoctorSurname('Dra. Sofía Di Marco')).toBe('Di Marco');
        expect(extractDoctorSurname('Dr. José San Martín')).toBe('San Martín');
        expect(extractDoctorSurname('Pérez, Ana')).toBe('Pérez');
        expect(extractDoctorSurname('Dr. De Luca, Sofía')).toBe('De Luca');
        expect(extractDoctorSurname('Dr. Drago')).toBe('Drago');
        expect(extractDoctorSurname('Dra. Medina')).toBe('Medina');
        expect(extractDoctorSurname('Dr.')).toBe('');
        expect(extractDoctorSurname('   ')).toBe('');
    });

    it('builds numbered attachment base names per category starting at 1 and filling gaps', () => {
        expect(nextAppointmentAttachmentBaseName({
            date: '2026-06-12',
            professional: 'Dra. Ana Pérez',
            category: 'order',
            existingNames: [],
        })).toBe('2026-06-12 Pérez Orden 1');

        expect(nextAppointmentAttachmentBaseName({
            date: '2026-06-12',
            professional: 'Dra. Ana Pérez',
            category: 'prescription',
            existingNames: ['2026-06-12 Pérez Orden 1.pdf'],
        })).toBe('2026-06-12 Pérez Receta 1');

        expect(nextAppointmentAttachmentBaseName({
            date: '2026-06-12',
            professional: 'Dra. Ana Pérez',
            category: 'prescription',
            existingNames: ['2026-06-12 Pérez Receta 1.pdf', '2026-06-12 Pérez Receta 2.jpg'],
        })).toBe('2026-06-12 Pérez Receta 3');

        expect(nextAppointmentAttachmentBaseName({
            date: '2026-06-12',
            professional: 'Dra. Ana Pérez',
            category: 'order',
            existingNames: ['2026-06-12 Pérez Orden 2.pdf'],
        })).toBe('2026-06-12 Pérez Orden 1');

        expect(nextAppointmentAttachmentBaseName({
            date: '2026-06-12',
            professional: '',
            category: 'order',
            existingNames: [],
        })).toBe('2026-06-12 Orden 1');
    });
});
