import {describe, expect, it} from 'vitest';
import {biomarkerSeries, preventiveStatus, annualExpenses} from '@domain/health-tracking';
import type {Appointment, Study} from '@domain/models';

const study = (date: string, unit = 'mg/dL'): Study => ({
    id: date, date, title: 'Control de prueba', types: ['Laboratorio'], specialty: 'Clínica',
    doctor: '', portal: '', viewer: '', reportName: '', hasPdf: false,
    driveFileId: date, driveModifiedTime: '', revision: '1',
    biomarkers: [{indicator: 'Prueba', value: 25, unit}],
});

describe('seguimiento longitudinal', () => {
    it('usa el control compatible más reciente y ajusta fin de mes', () => {
        const check = {id: 'laboratorio', name: 'Control', type: 'laboratorio', specialty: 'Clinica', intervalMonths: 1};
        const records = [study('2024-01-31'), {...study('2024-02-04'), specialty: 'Otra'}];
        expect(preventiveStatus(check, records, '2024-02-15')).toEqual({
            lastDate: '2024-01-31', dueDate: '2024-02-29', status: 'upcoming',
        });
        expect(preventiveStatus(check, records, '2024-03-01').status).toBe('overdue');
        expect(preventiveStatus(check, [], '2024-03-01').status).toBe('unrecorded');
    });

    it('separa unidades realmente distintas y agrupa variantes de escritura y sinónimos clínicos', () => {
        const groups = biomarkerSeries([
            {...study('2009-12-29'), biomarkers: [{indicator: 'ALT (TGP)', value: 15, unit: 'U/I'}]},
            {...study('2013-06-28'), biomarkers: [{indicator: 'ALANINA AMINO TRANSFERASA SERICA (GPT)', value: 13, unit: 'UI/1'}]},
            {...study('2016-07-25'), biomarkers: [{indicator: 'Alanina Aminotransferasa (ALAT) (GPT)', value: 13, unit: 'UI/L'}]},
            {...study('2018-01-11'), biomarkers: [{indicator: 'Alanina Aminotransferasa (ALT)', value: 14, unit: 'U/l'}]},
            {...study('2020-01-28'), biomarkers: [{indicator: 'ALT (TGP)', value: 10, unit: 'U/l'}]},
            {...study('2026-10-29'), biomarkers: [{indicator: 'Albúmina', value: 4.2, unit: 'g/dl'}]},
            {...study('2026-11-27'), biomarkers: [
                {indicator: 'ALBUMINA', value: 4.46, unit: 'gr/dL.'},
                {indicator: 'ALBUMINA', value: 59.4, unit: '%'},
            ]},
            {...study('2016-07-25'), biomarkers: [{indicator: 'Ancho de Distrib.Ent.(RDW)', value: 12.8, unit: '%'}]},
            {...study('2025-05-10'), biomarkers: [{indicator: 'RDW', value: 13.1, unit: '%'}]},
        ]);

        const alt = groups.find(group => group.indicator === 'ALT (TGP)');
        expect(alt?.unit).toBe('U/L');
        expect(alt?.points.map(point => point.date)).toEqual(['2009-12-29', '2013-06-28', '2016-07-25', '2018-01-11', '2020-01-28']);

        const albuminaGdl = groups.find(group => group.indicator === 'Albúmina' && group.unit === 'g/dL');
        const albuminaPct = groups.find(group => group.indicator === 'Albúmina' && group.unit === '%');
        expect(albuminaGdl?.points.map(point => point.value)).toEqual([4.2, 4.46]);
        expect(albuminaPct?.points.map(point => point.value)).toEqual([59.4]);

        const rdw = groups.find(group => group.indicator === 'RDW');
        expect(rdw?.points.map(point => point.value)).toEqual([12.8, 13.1]);

        const formatted = biomarkerSeries([
            {...study('2026-11-27'), biomarkers: [
                {indicator: 'ALFA 1 GLOBULINAS', value: 4, unit: '%'},
                {indicator: '25 Hidroxi VITAMINA D3', value: 12.7, unit: 'ng/ml'},
                {indicator: 'ACIDO URICO EN SANGRE', value: 2.4, unit: 'mg/dl'},
                {indicator: 'Anti HBc Rel. de Positividad', value: 1.32, unit: ''},
            ]},
        ]);
        expect(formatted.map(group => group.indicator)).toEqual([
            '25 Hidroxi Vitamina D3',
            'Acido Urico en Sangre',
            'Alfa 1 Globulinas',
            'Anti HBc Rel. de Positividad',
        ]);
    });

    it('suma consultas realizadas y descuenta únicamente reintegros cobrados', () => {
        const base: Appointment = {
            id: 'a', revision: '1', date: '2024-06-01', time: '09:00', timeZone: 'UTC',
            professional: '', notes: '', status: 'completed', cost: 100, coverage: null,
        };
        expect(annualExpenses([
            {...base, reimbursementStatus: 'paid', reimbursedAmount: 30},
            {...base, reimbursementStatus: 'submitted', reimbursedAmount: 20},
            {...base, status: 'cancelled'},
            {...base, date: '2023-06-01'},
        ], '2024')).toEqual({spent: 200, reimbursed: 30, net: 170});
    });
});
