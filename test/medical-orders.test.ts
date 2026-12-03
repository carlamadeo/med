import {describe, expect, it} from 'vitest';
import {findOrderStudy, listMedicalOrders, pendingMedicalOrders} from '@domain/medical-orders';
import type {Appointment, Study} from '@domain/models';

const now = new Date(2026, 10, 30, 12);

function appointment(id: string, date: string, extra: Partial<Appointment> = {}): Appointment {
    return {
        id,
        revision: '1',
        date,
        time: '10:00',
        timeZone: 'America/Argentina/Buenos_Aires',
        professional: 'Dra. Perez',
        notes: '',
        status: 'completed',
        cost: null,
        coverage: null,
        attachments: [{id: `${id}-order`, name: 'Orden hemograma.pdf', mimeType: 'application/pdf', category: 'order'}],
        ...extra,
    };
}

function study(id: string, extra: Partial<Study> = {}): Study {
    return {
        id, title: 'Hemograma', date: '2026-11-25', types: [], doctor: '', portal: '', viewer: '', reportName: '',
        hasPdf: false, driveFileId: id, driveModifiedTime: '', revision: '1', ...extra,
    };
}

describe('medical orders', () => {
    it('groups pending orders at 30 and 60 calendar days', () => {
        const orders = pendingMedicalOrders([
            appointment('recent', '2026-11-25'),
            appointment('before-30', '2026-11-01'),
            appointment('at-30', '2026-10-31'),
            appointment('before-60', '2026-10-02'),
            appointment('at-60', '2026-10-01'),
        ], [], now);
        expect(Object.fromEntries(orders.map(order => [order.appointment.id, [order.urgency, order.ageDays]]))).toEqual({
            recent: ['normal', 5],
            'before-30': ['normal', 29],
            'at-30': ['30-days', 30],
            'before-60': ['30-days', 59],
            'at-60': ['60-days', 60],
        });
    });

    it('marks an order as fulfilled once a study points to it', () => {
        const appointments = [appointment('a1', '2026-11-20')];
        const linked = study('s1', {sourceAppointmentId: 'a1', sourceOrderId: 'a1-order'});
        expect(findOrderStudy([linked], 'a1', 'a1-order')?.id).toBe('s1');
        expect(findOrderStudy([study('s2', {sourceAppointmentId: 'a1', sourceOrderId: 'other'})], 'a1', 'a1-order'))
            .toBeUndefined();
        expect(pendingMedicalOrders(appointments, [linked], now)).toEqual([]);
        expect(listMedicalOrders(appointments, [linked], now)[0]?.fulfilledStudy?.id).toBe('s1');
    });

    it('ignores prescriptions and cancelled or missed turns', () => {
        const prescription = appointment('p', '2026-11-20', {
            attachments: [{id: 'rx', name: 'Receta.pdf', mimeType: 'application/pdf', category: 'prescription'}],
        });
        expect(listMedicalOrders([
            prescription,
            appointment('c', '2026-11-20', {status: 'cancelled'}),
            appointment('x', '2026-11-20', {status: 'absent'}),
        ], [], now)).toEqual([]);
    });
});
