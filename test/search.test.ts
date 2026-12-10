import {describe, expect, it} from 'vitest';
import {normalizeSearch, searchArchive} from '@domain/search';
import {filterStudiesByQuery, formatStudyDate} from '@domain/library';
import type {Appointment, Portal, Study} from '@domain/models';

function study(id: string, over: Partial<Study> = {}): Study {
    return {
        id,
        title: `Estudio ${id}`,
        date: '2026-11-10',
        types: [],
        doctor: '',
        portal: '',
        viewer: '',
        reportName: '',
        hasPdf: false,
        driveFileId: id,
        driveModifiedTime: '',
        revision: '1',
        ...over,
    };
}

function portal(id: string, over: Partial<Portal> = {}): Portal {
    return {id, name: id, displayName: id, url: `https://${id}.test`, ...over};
}

function appointment(id: string, over: Partial<Appointment> = {}): Appointment {
    return {
        id,
        date: '2026-11-20',
        time: '10:30',
        timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dra. Pérez',
        notes: '',
        status: 'scheduled',
        cost: null,
        coverage: null,
        revision: '1',
        ...over,
    };
}

const now = new Date(2026, 10, 14, 12, 0, 0);

describe('normalizeSearch', () => {
    it('removes accents, lowercases and trims', () => {
        expect(normalizeSearch('  Análisis  ')).toBe('analisis');
    });
});

describe('searchArchive', () => {
    it('uses the same study matches as the library for dates and terms across fields', () => {
        const studies = [
            study('a', {title: 'Ecografía abdominal', doctor: 'Dra. Pérez', date: '2024-03-15'}),
            study('b', {title: 'Hemograma', doctor: 'Dr. López', date: '2024-01-20'}),
            study('c', {title: 'Ecografía', doctor: 'Dr. López', date: '2023-03-15'}),
        ];
        for (const query of ['2024', '15 mar 2024', 'perez eco', 'ecografía', 'sin resultados']) {
            const globalIds = searchArchive({studies, portals: [], appointments: [], query}).map(result => result.study?.id).sort();
            const libraryIds = filterStudiesByQuery(studies, query).map(result => result.id).sort();
            expect(libraryIds).toEqual(globalIds);
        }
    });
    it('matches the start of a word in single- and multi-term queries', () => {
        const input = {
            studies: [], portals: [], appointments: [],
            doctors: [
                {id: 'a', name: 'Carla Demaría', addresses: []},
                {id: 'b', name: 'Carla Madeo', addresses: []},
            ],
        };

        expect(searchArchive({...input, query: '  DE '}).map(result => result.key)).toEqual(['doctor:a']);
        expect(searchArchive({...input, query: 'de car'}).map(result => result.key)).toEqual(['doctor:a']);
    });

    it('finds a doctor prefix in studies without matching the date separator', () => {
        const studies = [study('a', {doctor: 'Dra. Demaría'}), study('b', {doctor: 'Dra. Madeo'})];
        const input = {studies, portals: [], appointments: []};

        expect(searchArchive({...input, query: 'de'}).map(result => result.key)).toEqual(['study:a']);
        expect(searchArchive({...input, query: formatStudyDate('2026-11-10')})).toHaveLength(2);
    });

    it('finds studies by title, doctor, portal, type and date, prioritizing the title', () => {
        const studies = [
            study('a', {
                title: 'Mamografía bilateral',
                date: '2026-11-12',
                doctor: 'Dra. Pérez',
                portal: 'Hospital Italiano',
                types: ['Mamografía']
            }),
            study('b', {
                title: 'Consulta cardiológica',
                date: '2026-11-13',
                doctor: 'Dr. López',
                portal: 'Hospital Italiano',
                types: ['Consulta']
            }),
        ];

        const result = searchArchive({studies, portals: [], appointments: [], query: 'mamografia'});
        expect(result.map((item) => item.key)).toEqual(['study:a']);
        expect(result[0]?.subtitle).toMatch(/12 (?:de )?nov\.? (?:de )?2026/);

        expect(searchArchive({studies, portals: [], appointments: [], query: 'perez'})[0]?.key).toBe('study:a');
        expect(searchArchive({studies, portals: [], appointments: [], query: 'italiano'})).toHaveLength(2);
        expect(searchArchive({studies, portals: [], appointments: [], query: 'consulta'})[0]?.key).toBe('study:b');
    });

    it('finds portals by display name, slug, URL and notes', () => {
        const portals = [portal('p1', {
            displayName: 'Hospital Italiano',
            name: 'hospital-italiano',
            url: 'https://hospital.test',
            notes: 'Cartilla prepaga'
        })];

        expect(searchArchive({studies: [], portals, appointments: [], query: 'italiano'})[0]?.key).toBe('portal:p1');
        expect(searchArchive({
            studies: [],
            portals,
            appointments: [],
            query: 'hospital.test'
        })[0]?.key).toBe('portal:p1');
        expect(searchArchive({studies: [], portals, appointments: [], query: 'prepaga'})[0]?.key).toBe('portal:p1');
    });

    it('finds appointments by professional, location, notes and status label', () => {
        const appointments = [appointment('a1', {
            professional: 'Dra. Pérez',
            location: 'Hospital Alemán',
            notes: 'Control anual',
            date: '2026-11-20'
        })];

        expect(searchArchive({
            studies: [],
            portals: [],
            appointments,
            query: 'perez',
            now
        })[0]?.key).toBe('appointment:a1');
        expect(searchArchive({
            studies: [],
            portals: [],
            appointments,
            query: 'aleman',
            now
        })[0]?.key).toBe('appointment:a1');
        expect(searchArchive({
            studies: [],
            portals: [],
            appointments,
            query: 'control',
            now
        })[0]?.key).toBe('appointment:a1');
        expect(searchArchive({
            studies: [],
            portals: [],
            appointments,
            query: 'proximo',
            now
        })[0]?.key).toBe('appointment:a1');
    });

    it('returns nothing for an empty or unmatched query', () => {
        const studies = [study('a', {title: 'Mamografía'})];
        expect(searchArchive({studies, portals: [], appointments: [], query: ''})).toEqual([]);
        expect(searchArchive({studies, portals: [], appointments: [], query: 'resonancia'})).toEqual([]);
    });
});
it('finds clinical records by name and excludes private notes in consultation mode', () => {
    const input = {
        studies: [], portals: [], appointments: [],
        doctors: [{id: 'doctor', name: 'Dra. Ríos', addresses: [], specialty: 'Cardiología'}],
        operations: [{id: 'operation', name: 'Cirugía de prueba', color: '#fff', studyIds: []}],
        episodes: [{
            id: 'episode', revision: '1', illness: 'Alergia de prueba', observations: [],
            medications: [{name: 'Medicación de prueba'}],
        }],
        medicalEvents: [{
            id: 'event', revision: '1', kind: 'consultation' as const, date: '2026-11-12',
            doctor: 'Profesional de prueba', notes: 'Texto privado de prueba', studyIds: [], documentIds: [],
        }],
    };
    expect(searchArchive({...input, query: 'rios'}).map(result => result.kind)).toEqual(['doctor']);
    expect(searchArchive({...input, query: 'cirugia'}).map(result => result.kind)).toEqual(['operation']);
    expect(searchArchive({...input, query: 'alergia'}).map(result => result.kind)).toEqual(['episode']);
    expect(searchArchive({...input, query: 'medicacion'}).map(result => result.kind)).toEqual(['medication']);
    expect(searchArchive({...input, query: 'texto privado'}).map(result => result.kind)).toEqual(['event']);
    expect(searchArchive({...input, query: 'texto privado', consultationMode: true})).toEqual([]);
});
