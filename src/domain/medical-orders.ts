import { appointmentAttachments } from './appointments';
import type { Appointment, AppointmentAttachment, Study } from './models';

export type MedicalOrderUrgency = 'normal' | '30-days' | '60-days';

export interface MedicalOrderStatus {
  appointment: Appointment;
  attachment: AppointmentAttachment;
  ageDays: number;
  urgency: MedicalOrderUrgency;
  fulfilledStudy?: Study;
}

export interface MedicalPrescriptionStatus {
  appointment: Appointment;
  attachment: AppointmentAttachment;
  ageDays: number;
  urgency: MedicalOrderUrgency;
  purchased: boolean;
}

function calendarAgeDays(dateStr: string, now: Date): number {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 0;
  const issued = Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!);
  const current = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.floor((current - issued) / 86_400_000));
}

export function findOrderStudy(
  studies: readonly Study[],
  appointmentId: string,
  orderId: string
): Study | undefined {
  return studies.find(
    study => study.sourceAppointmentId === appointmentId && study.sourceOrderId === orderId
  );
}

export function listMedicalOrders(
  appointments: readonly Appointment[],
  studies: readonly Study[],
  now: Date = new Date()
): MedicalOrderStatus[] {
  const orders: MedicalOrderStatus[] = [];
  for (const appointment of appointments) {
    if (appointment.status === 'cancelled' || appointment.status === 'absent') continue;
    for (const attachment of appointmentAttachments(appointment)) {
      if (attachment.category !== 'order') continue;
      const ageDays = calendarAgeDays(appointment.date, now);
      const urgency: MedicalOrderUrgency =
        ageDays >= 60 ? '60-days' : ageDays >= 30 ? '30-days' : 'normal';
      const fulfilledStudy = findOrderStudy(studies, appointment.id, attachment.id);
      orders.push({
        appointment,
        attachment,
        ageDays,
        urgency,
        fulfilledStudy,
      });
    }
  }
  return orders.sort((a, b) => b.appointment.date.localeCompare(a.appointment.date));
}

export function pendingMedicalOrders(
  appointments: readonly Appointment[],
  studies: readonly Study[],
  now: Date = new Date()
): MedicalOrderStatus[] {
  return listMedicalOrders(appointments, studies, now).filter(order => !order.fulfilledStudy);
}

export function listMedicalPrescriptions(
  appointments: readonly Appointment[],
  now: Date = new Date()
): MedicalPrescriptionStatus[] {
  const prescriptions: MedicalPrescriptionStatus[] = [];
  for (const appointment of appointments) {
    if (appointment.status === 'cancelled' || appointment.status === 'absent') continue;
    for (const attachment of appointmentAttachments(appointment)) {
      if (attachment.category !== 'prescription') continue;
      const ageDays = calendarAgeDays(appointment.date, now);
      const urgency: MedicalOrderUrgency =
        ageDays >= 60 ? '60-days' : ageDays >= 30 ? '30-days' : 'normal';
      prescriptions.push({
        appointment,
        attachment,
        ageDays,
        urgency,
        purchased: attachment.purchased === true,
      });
    }
  }
  return prescriptions.sort((a, b) => b.appointment.date.localeCompare(a.appointment.date));
}

export function pendingMedicalPrescriptions(
  appointments: readonly Appointment[],
  now: Date = new Date()
): MedicalPrescriptionStatus[] {
  return listMedicalPrescriptions(appointments, now).filter(item => !item.purchased);
}
