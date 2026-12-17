import { describe, expect, it } from 'vitest';
import {
  applyAttachmentUpdates,
  cleanAttachmentSummary,
  formatAttachmentDisplayName,
} from '@domain/appointments';
import {
  findOrderStudy,
  listMedicalOrders,
  listMedicalPrescriptions,
  pendingMedicalOrders,
  pendingMedicalPrescriptions,
} from '@domain/medical-orders';
import type { Appointment, AppointmentAttachment, Study } from '@domain/models';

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
    attachments: [
      {
        id: `${id}-order`,
        name: 'Orden hemograma.pdf',
        mimeType: 'application/pdf',
        category: 'order',
      },
    ],
    ...extra,
  };
}

function study(id: string, extra: Partial<Study> = {}): Study {
  return {
    id,
    title: 'Hemograma',
    date: '2026-11-25',
    types: [],
    doctor: '',
    portal: '',
    viewer: '',
    reportName: '',
    hasPdf: false,
    driveFileId: id,
    driveModifiedTime: '',
    revision: '1',
    ...extra,
  };
}

describe('medical orders', () => {
  it('groups pending orders at 30 and 60 calendar days', () => {
    const orders = pendingMedicalOrders(
      [
        appointment('recent', '2026-11-25'),
        appointment('before-30', '2026-11-01'),
        appointment('at-30', '2026-10-31'),
        appointment('before-60', '2026-10-02'),
        appointment('at-60', '2026-10-01'),
      ],
      [],
      now
    );
    expect(
      Object.fromEntries(
        orders.map(order => [order.appointment.id, [order.urgency, order.ageDays]])
      )
    ).toEqual({
      recent: ['normal', 5],
      'before-30': ['normal', 29],
      'at-30': ['30-days', 30],
      'before-60': ['30-days', 59],
      'at-60': ['60-days', 60],
    });
  });

  it('marks an order as fulfilled once a study points to it', () => {
    const appointments = [appointment('a1', '2026-11-20')];
    const linked = study('s1', { sourceAppointmentId: 'a1', sourceOrderId: 'a1-order' });
    expect(findOrderStudy([linked], 'a1', 'a1-order')?.id).toBe('s1');
    expect(
      findOrderStudy(
        [study('s2', { sourceAppointmentId: 'a1', sourceOrderId: 'other' })],
        'a1',
        'a1-order'
      )
    ).toBeUndefined();
    expect(pendingMedicalOrders(appointments, [linked], now)).toEqual([]);
    expect(listMedicalOrders(appointments, [linked], now)[0]?.fulfilledStudy?.id).toBe('s1');
  });

  it('ignores prescriptions and cancelled or missed turns', () => {
    const prescription = appointment('p', '2026-11-20', {
      attachments: [
        { id: 'rx', name: 'Receta.pdf', mimeType: 'application/pdf', category: 'prescription' },
      ],
    });
    expect(
      listMedicalOrders(
        [
          prescription,
          appointment('c', '2026-11-20', { status: 'cancelled' }),
          appointment('x', '2026-11-20', { status: 'absent' }),
        ],
        [],
        now
      )
    ).toEqual([]);
  });

  it('lists and filters pending medical prescriptions including legacy ones', () => {
    const pendingZip = appointment('rx-pending', '2026-11-25', {
      attachments: [
        { id: 'rx-1', name: 'Receta 1.pdf', mimeType: 'application/pdf', category: 'prescription' },
        { id: 'ord-1', name: 'Orden.pdf', mimeType: 'application/pdf', category: 'order' },
      ],
    });
    const purchasedZip = appointment('rx-purchased', '2026-10-01', {
      attachments: [
        {
          id: 'rx-2',
          name: 'Receta comprada.pdf',
          mimeType: 'application/pdf',
          category: 'prescription',
          purchased: true,
          summary: 'Ibuprofeno 600 mg',
        },
      ],
    });
    const legacyRx = appointment('rx-legacy', '2026-10-31', {
      attachments: undefined,
      prescription: { name: 'Receta antigua.pdf', mimeType: 'application/pdf' },
    });
    const cancelled = appointment('rx-cancelled', '2026-11-20', {
      status: 'cancelled',
      attachments: [
        {
          id: 'rx-3',
          name: 'Cancelada.pdf',
          mimeType: 'application/pdf',
          category: 'prescription',
        },
      ],
    });
    const absent = appointment('rx-absent', '2026-11-20', {
      status: 'absent',
      attachments: [
        { id: 'rx-4', name: 'Ausente.pdf', mimeType: 'application/pdf', category: 'prescription' },
      ],
    });

    const all = listMedicalPrescriptions(
      [pendingZip, purchasedZip, legacyRx, cancelled, absent],
      now
    );
    expect(
      all.map(item => [item.attachment.id, item.purchased, item.urgency, item.ageDays])
    ).toEqual([
      ['rx-1', false, 'normal', 5],
      ['0', false, '30-days', 30],
      ['rx-2', true, '60-days', 60],
    ]);
    expect(
      pendingMedicalPrescriptions([pendingZip, purchasedZip, legacyRx], now).map(
        item => item.attachment.id
      )
    ).toEqual(['rx-1', '0']);
  });

  it('cleans attachment summaries and applies attachment updates without mutating', () => {
    expect(cleanAttachmentSummary('  - "Amoxicilina\n 500 mg" _wait_check_internal  ')).toBe(
      'Amoxicilina 500 mg'
    );
    expect(cleanAttachmentSummary('   ')).toBeUndefined();
    expect(cleanAttachmentSummary(null)).toBeUndefined();

    const original: AppointmentAttachment[] = [
      {
        id: 'rx-1',
        category: 'prescription',
        name: 'receta.pdf',
        mimeType: 'application/pdf',
      },
      {
        id: 'ord-1',
        category: 'order',
        name: 'orden.pdf',
        mimeType: 'application/pdf',
      },
    ];
    const updated = applyAttachmentUpdates(original, [
      { id: 'rx-1', purchased: true, summary: '  * Levotiroxina 50 mcg  ' },
      { id: 'ord-1', purchased: true, summary: 'Ecografía abdominal' },
    ]);
    expect(original[0]!.purchased).toBeUndefined();
    expect(updated[0]).toMatchObject({ purchased: true, summary: 'Levotiroxina 50 mcg' });
    expect(updated[1]).toMatchObject({ summary: 'Ecografía abdominal' });
    expect(updated[1]!.purchased).toBeUndefined();

    const cleared = applyAttachmentUpdates(updated, [
      { id: 'rx-1', purchased: false, summary: '' },
    ]);
    expect(cleared[0]).not.toHaveProperty('purchased');
    expect(cleared[0]).not.toHaveProperty('summary');
  });

  it('formats attachment display names by stripping leading ISO date and file extension', () => {
    expect(formatAttachmentDisplayName('2026-12-11 Morales Orden 1.pdf')).toBe('Morales Orden 1');
    expect(formatAttachmentDisplayName('2026-11-13 Navarro Receta 1.jpg')).toBe('Navarro Receta 1');
    expect(formatAttachmentDisplayName('Orden cardiológica.png')).toBe('Orden cardiológica');
    expect(formatAttachmentDisplayName('2026-12-11.pdf')).toBe('2026-12-11');
    expect(formatAttachmentDisplayName('.pdf')).toBe('.pdf');
    expect(formatAttachmentDisplayName('   ', 'Orden pendiente')).toBe('Orden pendiente');
  });
});
