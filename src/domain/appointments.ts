import { cleanReimbursementStatus } from './health-tracking';
import { cleanSpecialty } from './library';
import type {
  Appointment,
  AppointmentAttachment,
  AppointmentAttachmentCategory,
  AppointmentAttachmentUpdate,
  AppointmentDraft,
  Study,
} from './models';
import { isValidDate, normalize } from './utils';

export const DEFAULT_APPOINTMENT_TIME_ZONE = 'America/Argentina/Buenos_Aires';
export const LEGACY_APPOINTMENT_PRESCRIPTION_ID = '0';

export const APPOINTMENT_ATTACHMENT_CATEGORIES = {
  prescription: 'Recetas',
  order: 'Órdenes de estudio',
} as const;

const ATTACHMENT_SINGULAR_LABELS: Record<AppointmentAttachmentCategory, string> = {
  prescription: 'Receta',
  order: 'Orden',
};

const HONORIFIC_PREFIX =
  /^(?:(?:prof|dr|dra|doctor|doctora|lic|licenciado|licenciada|od|odont[oó]logo|odont[oó]loga|klgo|klga|kinesi[oó]logo|kinesi[oó]loga|bioq|bioqu[ií]mico|bioqu[ií]mica|m[eé]d|m[eé]dico|m[eé]dica|mg)(?:\.\s*|\s+|$))+/i;

const SURNAME_PARTICLES = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'da',
  'das',
  'do',
  'dos',
  'di',
  'du',
  'van',
  'von',
  'der',
  'den',
  'san',
  'santa',
  'mc',
  'mac',
]);

function sanitizeFilenameSegment(value: string): string {
  return value
    .replace(/[<>:"\\|?*/]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim();
}

export function extractDoctorSurname(professional: string): string {
  const cleaned = professional.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const withoutTitle = cleaned.replace(HONORIFIC_PREFIX, '').trim();
  if (!withoutTitle) return '';
  const commaIndex = withoutTitle.indexOf(',');
  if (commaIndex !== -1) {
    return sanitizeFilenameSegment(withoutTitle.slice(0, commaIndex));
  }
  const tokens = withoutTitle.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '';
  let start = tokens.length - 1;
  while (start > 0 && SURNAME_PARTICLES.has(normalize(tokens[start - 1]!))) {
    start -= 1;
  }
  return sanitizeFilenameSegment(tokens.slice(start).join(' '));
}

export function nextAppointmentAttachmentBaseName(params: {
  date?: string;
  professional?: string;
  category: AppointmentAttachmentCategory;
  existingNames: readonly string[];
}): string {
  const label = ATTACHMENT_SINGULAR_LABELS[params.category];
  const surname = extractDoctorSurname(params.professional ?? '');
  const prefix = [params.date?.trim(), surname, label].filter(Boolean).join(' ');
  const normalizedPrefix = normalize(prefix);
  const usedNumbers = new Set<number>();
  for (const rawName of params.existingNames) {
    const stem = rawName.replace(/\.(?:pdf|jpe?g|png)$/i, '').trim();
    const normalizedStem = normalize(stem);
    if (!normalizedStem.startsWith(`${normalizedPrefix} `)) continue;
    const suffix = normalizedStem.slice(normalizedPrefix.length + 1);
    if (/^[1-9]\d*$/.test(suffix)) {
      usedNumbers.add(Number(suffix));
    }
  }
  let nextNumber = 1;
  while (usedNumbers.has(nextNumber)) {
    nextNumber += 1;
  }
  return `${prefix} ${nextNumber}`;
}

export function appointmentAttachments(appointment?: Appointment | null): AppointmentAttachment[] {
  if (appointment?.attachments) return appointment.attachments;
  const prescription = appointment?.prescription;
  return prescription
    ? [{ ...prescription, id: LEGACY_APPOINTMENT_PRESCRIPTION_ID, category: 'prescription' }]
    : [];
}

export function formatAttachmentDisplayName(name: string, fallback = ''): string {
  const trimmed = name.trim();
  if (!trimmed) return fallback;
  const withoutExt = trimmed.replace(/\.(?:pdf|jpe?g|png|webp)$/i, '').trim() || trimmed;
  const withoutDate = withoutExt.replace(/^\d{4}-\d{2}-\d{2}[\s_-]+/, '').trim();
  return withoutDate || withoutExt || trimmed;
}

const ATTACHMENT_SUMMARY_ARTIFACT =
  /(?:_[A-Za-z0-9]{2,}(?:_[A-Za-z0-9-]+)*|(?:\s|\n)*(?:```[\s\S]*))$/;

export function cleanAttachmentSummary(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let cleaned = value
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(ATTACHMENT_SUMMARY_ARTIFACT, '')
    .replace(/^[-*•"“”'‘’`\s]+/, '')
    .replace(/["“”'‘’`\s]+$/, '')
    .trim();
  if (!cleaned) return undefined;
  if (cleaned.length > 180) {
    cleaned = cleaned
      .slice(0, 180)
      .replace(/[,\s;:.-]+$/, '')
      .trim();
  }
  return cleaned || undefined;
}

export function applyAttachmentUpdates(
  attachments: readonly AppointmentAttachment[],
  updates?: readonly AppointmentAttachmentUpdate[]
): AppointmentAttachment[] {
  if (!updates?.length) return [...attachments];
  const byId = new Map<string, AppointmentAttachmentUpdate>();
  for (const update of updates) {
    if (update.id) byId.set(update.id, update);
  }
  if (!byId.size) return [...attachments];
  return attachments.map(attachment => {
    const update = byId.get(attachment.id);
    if (!update) return attachment;
    const next: AppointmentAttachment = { ...attachment };
    if (update.purchased !== undefined && attachment.category === 'prescription') {
      if (update.purchased) next.purchased = true;
      else delete next.purchased;
    }
    if (update.summary !== undefined) {
      const cleaned = cleanAttachmentSummary(update.summary);
      if (cleaned) next.summary = cleaned;
      else delete next.summary;
    }
    return next;
  });
}

export function consultationStudyIdsForAppointment(
  appointment: Pick<Appointment, 'id' | 'consultationStudyIds'>,
  studies: readonly Pick<Study, 'id' | 'sourceAppointmentId'>[]
): string[] {
  const ids = new Set<string>();
  for (const study of studies) {
    if (study.sourceAppointmentId === appointment.id) ids.add(study.id);
  }
  for (const id of appointment.consultationStudyIds ?? []) {
    ids.add(id);
  }
  return [...ids];
}

/** Fields stored with an appointment, excluding its Drive identity and attachments. */
export function appointmentDetails(draft: AppointmentDraft) {
  const {
    date,
    time,
    timeZone,
    professional,
    notes,
    status,
    cost,
    coverage,
    reminderMinutes,
    calendarReminders,
    studyIds,
    consultationStudyIds,
    reimbursementStatus,
    reimbursedAmount,
  } = draft;
  const specialty = cleanSpecialty(draft.specialty);
  const location = cleanLocation(draft.location);
  const reason = draft.reason?.trim();
  return {
    date,
    time,
    timeZone,
    professional,
    notes,
    status,
    cost,
    coverage,
    ...(specialty ? { specialty } : {}),
    ...(location ? { location } : {}),
    ...(reason ? { reason } : {}),
    ...(reminderMinutes ? { reminderMinutes } : {}),
    ...(reimbursementStatus ? { reimbursementStatus, reimbursedAmount } : {}),
    ...(calendarReminders === 'standard' || calendarReminders === 'day-and-two-hours'
      ? { calendarReminders }
      : {}),
    ...(studyIds?.length ? { studyIds: [...new Set(studyIds)] } : {}),
    ...(consultationStudyIds?.length
      ? { consultationStudyIds: [...new Set(consultationStudyIds)] }
      : {}),
  };
}

export function isAppointmentTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    new Intl.DateTimeFormat('es', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function validateAppointment(appointment: AppointmentDraft): string[] {
  const errors: string[] = [];
  if (!isValidDate(appointment.date)) errors.push('Ingresá una fecha válida.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(appointment.time)) errors.push('Ingresá una hora válida.');
  if (!isAppointmentTimeZone(appointment.timeZone)) errors.push('Ingresá una zona horaria válida.');
  if (appointment.cost !== null && (!Number.isFinite(appointment.cost) || appointment.cost < 0))
    errors.push('Ingresá un importe válido.');
  if (
    appointment.reimbursementStatus &&
    !cleanReimbursementStatus(appointment.reimbursementStatus)
  ) {
    errors.push('Elegí un estado de reintegro válido.');
  }
  if (
    appointment.reimbursedAmount !== undefined &&
    (!Number.isFinite(appointment.reimbursedAmount) || appointment.reimbursedAmount < 0)
  ) {
    errors.push('Ingresá un importe de reintegro válido.');
  }
  if (appointment.reimbursementStatus === 'paid' && appointment.reimbursedAmount === undefined) {
    errors.push('Ingresá el importe del reintegro cobrado.');
  }
  if (appointment.reminderMinutes != null && ![15, 60, 1440].includes(appointment.reminderMinutes))
    errors.push('Elegí un recordatorio válido.');
  if (
    appointment.studyIds !== undefined &&
    (!Array.isArray(appointment.studyIds) ||
      appointment.studyIds.some(id => typeof id !== 'string' || !/^[\w-]+$/.test(id)))
  ) {
    errors.push('Revisá los estudios vinculados al turno.');
  }
  if (
    appointment.consultationStudyIds !== undefined &&
    (!Array.isArray(appointment.consultationStudyIds) ||
      appointment.consultationStudyIds.some(id => typeof id !== 'string' || !/^[\w-]+$/.test(id)))
  ) {
    errors.push('Revisá los estudios de la consulta.');
  }
  return errors;
}

export function appointmentInstant(appointment: AppointmentDraft): Date | null {
  if (validateAppointment(appointment).length) return null;
  return scheduledInstant(appointment);
}

export function scheduledInstant({
  date,
  time,
  timeZone,
}: Pick<AppointmentDraft, 'date' | 'time' | 'timeZone'>): Date | null {
  if (
    !isValidDate(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    !isAppointmentTimeZone(timeZone)
  )
    return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const localValue = (instant: number) => {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(instant)).map(part => [part.type, Number(part.value)])
    );
    return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!);
  };
  const offsets = [-86400000, 0, 86400000].map(delta => localValue(wall + delta) - (wall + delta));
  const matches = offsets
    .map(offset => wall - offset)
    .filter(instant => localValue(instant) === wall);
  return matches.length ? new Date(Math.min(...matches)) : null;
}

export function cleanLocation(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') || undefined : undefined;
}

const BASE32HEX = '0123456789abcdefghijklmnopqrstuv';

export async function googleCalendarEventId(appointmentId: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`mis-estudios:gcal:${appointmentId}`)
    )
  );
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32HEX[(value >>> bits) & 31]!;
    }
  }
  if (bits > 0) out += BASE32HEX[(value << (5 - bits)) & 31]!;
  return out;
}

export interface GoogleCalendarEventPayload {
  id: string;
  status: 'confirmed';
  summary: string;
  location: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  reminders: {
    useDefault: false;
    overrides: Array<{ method: 'popup'; minutes: number }>;
  };
}

export function buildGoogleCalendarEvent(
  appointment: Appointment,
  eventId: string
): GoogleCalendarEventPayload {
  const start = appointmentInstant(appointment);
  if (!start) {
    throw new Error('El turno no tiene una fecha y hora válidas.');
  }
  const end = new Date(start.getTime() + 30 * 60_000);
  const professional = appointment.professional.trim();
  const location = cleanLocation(appointment.location);
  const specialty = appointment.specialty?.trim() || undefined;
  const label = professional || specialty;
  const summary = label ? (/^turno\b/i.test(label) ? label : `Turno ${label}`) : 'Turno médico';
  const notes = appointment.notes.trim();
  const descriptionLines = [
    specialty ? `Especialidad: ${specialty}` : '',
    location ? `Lugar: ${location}` : '',
    notes ? `Notas: ${notes}` : '',
  ].filter(Boolean);
  const overrides: GoogleCalendarEventPayload['reminders']['overrides'] = [];
  if (appointment.reminderMinutes) {
    overrides.push({ method: 'popup', minutes: appointment.reminderMinutes });
  } else if (appointment.calendarReminders === 'day-and-two-hours') {
    overrides.push({ method: 'popup', minutes: 1440 }, { method: 'popup', minutes: 120 });
  } else if (appointment.calendarReminders === 'standard') {
    for (const days of [7, 1]) {
      const day = new Date(`${appointment.date}T00:00:00Z`);
      day.setUTCDate(day.getUTCDate() - days);
      const reminder = appointmentInstant({
        ...appointment,
        date: day.toISOString().slice(0, 10),
        time: '11:00',
      });
      if (reminder)
        overrides.push({
          method: 'popup',
          minutes: (start.getTime() - reminder.getTime()) / 60_000,
        });
    }
  }

  return {
    id: eventId,
    status: 'confirmed',
    summary,
    location: location ?? '',
    description: descriptionLines.join('\n'),
    start: { dateTime: start.toISOString(), timeZone: appointment.timeZone },
    end: { dateTime: end.toISOString(), timeZone: appointment.timeZone },
    reminders: {
      useDefault: false,
      overrides,
    },
  };
}

export function appointmentStatus(
  appointment: AppointmentDraft,
  now: Date
): 'upcoming' | 'overdue' | 'completed' | 'cancelled' | 'absent' {
  if (appointment.status !== 'scheduled') return appointment.status;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: appointment.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map(part => [part.type, part.value])
  );
  const localNow = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  return localNow > `${appointment.date}T${appointment.time}` ? 'overdue' : 'upcoming';
}
