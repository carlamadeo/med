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

    it('separa unidades, incluso cuando cambian solamente las mayúsculas', () => {
        const groups = biomarkerSeries([study('2024-02-01'), study('2024-01-01'), study('2024-03-01', 'MG/dL')]);
        expect(groups).toHaveLength(2);
        expect(groups.find(group => group.unit === 'mg/dL')?.points.map(point => point.date))
            .toEqual(['2024-01-01', '2024-02-01']);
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
