import {describe, expect, it} from 'vitest';
import {doctorNames, filterStudies, groupStudiesByDoctor, portalNames, studyTypeNames, studyYears} from '@domain/library';
import type {Filters, Study} from '@domain/models';

function study(id: string, over: Partial<Study> = {}): Study {
    return {
        id,
        title: `Estudio ${id}`,
        date: '2024-01-01',
        types: ['Otro'],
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

const none: Filters = {
    query: '',
    type: '',
    operationId: '',
    portal: '',
};

describe('filterStudies', () => {
    const all = [
        study('a', {
            title: 'Ecografía abdominal',
            date: '2024-01-15',
            types: ['Ecografía'],
            doctor: 'Dra. Ana Pérez',
            portal: 'Hospital Central'
        }),
        study('b', {title: 'Mamografía', date: '2024-03-10', types: ['Mamografía', 'Ecografía'], portal: 'LabCorp'}),
        study('c', {
            title: 'Análisis de sangre',
            date: '2023-12-01',
            types: ['Análisis de laboratorio'],
            doctor: 'Dr. Juan López'
        }),
    ];

    it('returns everything, newest first, when nothing is filtered', () => {
        const result = filterStudies(all, none);

        expect(result.matches.map((s) => s.id)).toEqual(['b', 'a', 'c']);
        expect(result.filtered).toBe(false);
    });

    it('orders studies of the same day alphabetically (es-AR), not by insertion', () => {
        const sameDay = [study('z', {title: 'Zeta', date: '2024-05-05'}), study('n', {
            title: 'Ñandú',
            date: '2024-05-05'
        }), study('a', {title: 'Álamo', date: '2024-05-05'})];

        expect(filterStudies(sameDay, none).matches.map((s) => s.title)).toEqual(['Álamo', 'Ñandú', 'Zeta']);
    });

    it('does not reorder or mutate the input', () => {
        const input = [...all];
        filterStudies(input, none);
        expect(input.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    });

    it('searches title, doctor, portal and types ignoring accents, case and surrounding spaces', () => {
        const ids = (query: string) => filterStudies(all, {...none, query}).matches.map((s) => s.id);

        expect(ids('ECOGRAFIA')).toEqual(['b', 'a']);
        expect(ids('  perez ')).toEqual(['a']);
        expect(ids('labcorp')).toEqual(['b']);
        expect(ids('lopez')).toEqual(['c']);
        expect(ids('no existe')).toEqual([]);
    });

    it('finds a study by its PDF filename', () => {
        const records = [study('a', {reportName: 'Análisis-Marzo.pdf'}), study('b')];
        expect(filterStudies(records, {...none, query: 'analisis-marzo'}).matches.map(item => item.id)).toEqual(['a']);
    });

    it('matches the start of a word in the doctor name', () => {
        const records = [study('a', {doctor: 'Dra. Demaría'}), study('b', {doctor: 'Dra. Madeo'})];
        expect(filterStudies(records, {...none, query: 'de'}).matches.map(item => item.id)).toEqual(['a']);
    });

    it('filters by exact study type, including studies that have several', () => {
        expect(filterStudies(all, {...none, type: 'ecografia'}).matches.map((s) => s.id)).toEqual(['b', 'a']);
        expect(filterStudies(all, {...none, type: 'PAP'}).matches).toEqual([]);
    });

    it('filters by year, specialty and doctor', () => {
        const records = [
            study('a', {date: '2024-01-15', specialty: 'Endocrinología', doctor: 'Dra. Ana Pérez'}),
            study('b', {date: '2024-03-10', specialty: 'ENDOCRINOLOGIA', doctor: ' DRA. ANA  PEREZ '}),
            study('c', {date: '2023-12-01', specialty: 'Cardiología', doctor: 'Dr. Juan López'}),
        ];

        expect(filterStudies(records, {...none, year: '2024'}).matches.map((s) => s.id)).toEqual(['b', 'a']);
        expect(filterStudies(records, {...none, specialty: 'endocrinologia'}).matches.map((s) => s.id)).toEqual(['b', 'a']);
        expect(filterStudies(records, {...none, doctor: 'dra. ana perez'}).matches.map((s) => s.id)).toEqual(['b', 'a']);
    });

    it('combines search, type, year, doctor and portal filters', () => {
        const result = filterStudies(all, {
            ...none,
            query: 'eco',
            type: 'Ecografía',
            year: '2024',
            doctor: 'Dra. Ana Pérez',
            portal: 'Hospital Central',
        });
        expect(result.matches.map((s) => s.id)).toEqual(['a']);
        expect(filterStudies(all, {
            ...none,
            query: 'mamo',
            type: 'Ecografía',
            year: '2023',
        }).matches.map((s) => s.id)).toEqual([]);
    });

    it.each([
        [{operationId: 'op-1'}, ['b', 'a']],
        [{portal: 'CLINICA SUR'}, ['a']],
        [{year: '2024'}, ['b', 'a']],
        [{doctor: 'Dr. Juan López'}, ['c']],
    ] as const)('filters by %o', (filters, expectedIds) => {
        const studies = [
            study('a', {date: '2024-01-01', operationId: 'op-1', portal: 'Clínica Sur'}),
            study('b', {date: '2024-02-01', operationId: 'op-1'}),
            study('c', {date: '2023-03-01', operationId: 'op-2', doctor: 'Dr. Juan López'}),
        ];

        const result = filterStudies(studies, {...none, ...filters});

        expect(result.matches.map((study) => study.id)).toEqual(expectedIds);
        expect(result.filtered).toBe(true);
    });

    it('matches any selected category alongside the other filters', () => {
        const categories = ['MAMOGRAFIA', 'analisis de laboratorio'];
        const result = filterStudies(all, none, categories);
        const withYear = filterStudies(all, {...none, year: '2024'}, categories);

        expect(result.matches.map((study) => study.id)).toEqual(['b', 'c']);
        expect(result.filtered).toBe(true);
        expect(withYear.matches.map((study) => study.id)).toEqual(['b']);
    });

    it.each([
        ['date-asc', ['c', 'a', 'b']],
        ['title', ['b', 'a', 'c']],
        ['doctor', ['a', 'c', 'b']],
        ['type', ['a', 'c', 'b']],
    ] as const)('sorts the results by %s', (order, expectedIds) => {
        const studies = [
            study('a', {date: '2024-02-01', title: 'Biopsia', doctor: 'Dr. Álvarez', types: []}),
            study('b', {date: '2024-03-01', title: 'Análisis', doctor: 'Dra. Zapata', types: ['Mamografía']}),
            study('c', {date: '2024-01-01', title: 'Consulta', doctor: 'Dr. Gómez', types: ['Ecografía']}),
        ];

        expect(filterStudies(studies, none, [], order).matches.map((study) => study.id)).toEqual(expectedIds);
    });

    it('counts a search as an active filter only when it contains searchable text', () => {
        expect(filterStudies(all, {...none, query: '   '}).filtered).toBe(false);
        expect(filterStudies(all, {...none, query: 'a'}).filtered).toBe(true);
    });
});

describe('studyYears', () => {
    it('returns distinct 4-digit years sorted newest first and includes valid defaults', () => {
        expect(studyYears(
            [study('1', {date: '2023-05-01'}), study('2', {date: '2025-01-10'}), study('3', {date: '2023-11-20'}), study('4', {date: 'invalid'})],
            ['2024', 'bad'],
        )).toEqual(['2025', '2024', '2023']);
    });
});

describe('portalNames', () => {
    it('lists each institution once, ignoring case, accents and repeated spaces', () => {
        const names = portalNames([
            study('1', {portal: 'Hospital  Central'}),
            study('2', {portal: 'hospital central'}),
            study('3', {portal: 'Clínica Sur'}),
            study('4', {portal: '  '}),
            study('5', {portal: ''}),
        ]);

        expect(names).toEqual(['Clínica Sur', 'Hospital Central']);
    });

    it('keeps the first spelling it sees and sorts with Spanish rules', () => {
        expect(portalNames([study('1', {portal: 'Ñuñoa'}), study('2', {portal: 'Nacional'}), study('3', {portal: 'Álvarez'})])).toEqual([
            'Álvarez',
            'Nacional',
            'Ñuñoa',
        ]);
    });

    it('is empty when no study names an institution', () => {
        expect(portalNames([study('1')])).toEqual([]);
    });

    it('includes saved portals without duplicating existing study institutions', () => {
        const names = portalNames(
            [study('1', {portal: 'Hospital Central'})],
            [{name: 'hospital central', displayName: 'Hospital Central'}, {
                name: 'laboratorio norte',
                displayName: 'Laboratorio Norte'
            }],
        );
        expect(names).toEqual(['Hospital Central', 'Laboratorio Norte']);
    });
});

describe('doctorNames', () => {
    it('lists unique professionals ordered by study count descending then alphabetically', () => {
        const names = doctorNames(
            [
                study('1', {doctor: 'Dra.  Ana Pérez'}),
                study('2', {doctor: 'dra. ana perez'}),
                study('3', {doctor: 'Dr. Carlos Gómez'}),
            ],
            ['Dr. Bruno Díaz', '  ', undefined],
        );
        expect(names).toEqual(['Dra. Ana Pérez', 'Dr. Carlos Gómez', 'Dr. Bruno Díaz']);
    });
});

describe('groupStudiesByDoctor', () => {
    it('orders doctors by study count descending and alphabetically on ties', () => {
        const grouped = groupStudiesByDoctor([
            study('1', {doctor: 'Dr. Zeta'}),
            study('2', {doctor: 'Dr. Álvarez'}),
            study('3', {doctor: 'Dra. Gómez'}),
            study('4', {doctor: 'Dra. Gómez'}),
            study('5', {doctor: 'Dra. Gómez'}),
            study('6', {doctor: 'Dr. Zeta'}),
        ]);
        expect(grouped.map((d) => [d.name, d.studyCount])).toEqual([
            ['Dra. Gómez', 3],
            ['Dr. Zeta', 2],
            ['Dr. Álvarez', 1],
        ]);
    });
});

describe('studyTypeNames', () => {
    it('combines predefined types with custom types saved in studies without duplicates', () => {
        const names = studyTypeNames(
            ['Otro', 'Laboratorio', 'Ecografía'],
            [study('1', {types: ['ecografia', 'Resonancia magnética', 'Otros', 'Ánalisis']})],
        );
        expect(names).toEqual(['Ánalisis', 'Ecografía', 'Laboratorio', 'Resonancia magnética', 'Otro', 'Otros']);
    });
});
