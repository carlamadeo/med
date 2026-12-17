import type {
  AppointmentAttachment,
  AppointmentAttachmentInput,
  AppointmentPrescription,
} from '@domain/models';
import { cleanAttachmentSummary, LEGACY_APPOINTMENT_PRESCRIPTION_ID } from '@domain/appointments';
import { validateDocument } from './pdf-analysis';

const extensions: Record<AppointmentPrescription['mimeType'], string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

const attachmentIdPattern = /^[\w-]{1,80}$/;

export function parseAppointmentAttachments(value: unknown): AppointmentAttachment[] {
  if (!Array.isArray(value)) throw new Error('No se pueden leer los adjuntos del turno.');
  const ids = new Set<string>();
  return value.map(item => {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !attachmentIdPattern.test(item.id) ||
      ids.has(item.id) ||
      (item.category !== 'prescription' && item.category !== 'order') ||
      typeof item.name !== 'string' ||
      !item.name ||
      !Object.hasOwn(extensions, item.mimeType)
    ) {
      throw new Error('No se pueden leer los adjuntos del turno.');
    }
    ids.add(item.id);
    const purchased = item.category === 'prescription' && item.purchased === true;
    const summary = cleanAttachmentSummary(item.summary);
    return {
      id: item.id,
      category: item.category,
      name: item.name,
      mimeType: item.mimeType,
      ...(purchased ? { purchased: true } : {}),
      ...(summary ? { summary } : {}),
    };
  });
}

export async function prepareAppointmentAttachments(
  inputs: readonly AppointmentAttachmentInput[]
): Promise<AppointmentAttachment[]> {
  const ids = new Set<string>();
  const attachments: AppointmentAttachment[] = [];
  for (const { id, category, file } of inputs) {
    if (id === LEGACY_APPOINTMENT_PRESCRIPTION_ID || !attachmentIdPattern.test(id) || ids.has(id)) {
      throw new Error('El archivo tiene un identificador inválido o duplicado.');
    }
    ids.add(id);
    attachments.push({
      id,
      category,
      name: file.name || (category === 'order' ? 'Orden de estudio' : 'Receta'),
      mimeType: await validateDocument(file),
    });
  }
  return attachments;
}

export function appointmentAttachmentPath(attachment: AppointmentAttachment): string {
  const folder = attachment.category === 'order' ? 'ordenes' : 'recetas';
  return `${folder}/${attachment.id}.${extensions[attachment.mimeType]}`;
}
