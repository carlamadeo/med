import {
  DriveSessionError,
  driveAppointmentRepo,
  driveAuth,
  driveDoctorRepo,
  googleCalendarRepo,
} from '@data';
import { prepareAppointmentAttachments } from '@data/appointment-attachments';
import { Outbox } from '@data/outbox';
import { validateDocument } from '@data/pdf-analysis';
import {
  applyAttachmentUpdates,
  appointmentAttachments,
  appointmentDetails,
  appointmentInstant,
  cleanAttachmentSummary,
  LEGACY_APPOINTMENT_PRESCRIPTION_ID,
  validateAppointment,
} from '@domain/appointments';
import { cleanDoctorName, findDoctorByName, type DoctorDirectoryEntry } from '@domain/doctors';
import { cleanSpecialty, doctorNames, normalizeDoctorName } from '@domain/library';
import type {
  Appointment,
  AppointmentAttachmentUpdate,
  AppointmentDraft,
  MedicalEvent,
  Operation,
} from '@domain/models';
import type { AutocompleteOption } from '../components/AutocompleteTextField';
import { appointments, doctors, isLocalDemo, visibleDoctors } from '../state/store';
import type { ReminderDraft } from '@domain/reminders';
import { saveReminder } from './reminderEditor';
import { enqueueOffline } from './enqueueOffline';

const outbox = new Outbox();
const demoAttachments = new WeakMap<Appointment, Map<string, File>>();

export function buildProfessionalOptions(
  directory: readonly DoctorDirectoryEntry[],
  appointmentsList: readonly Appointment[],
  medicalEventsList: readonly MedicalEvent[],
  operationsList: readonly Operation[]
): AutocompleteOption[] {
  const directoryOptions: AutocompleteOption[] = directory.map(entry => ({
    value: entry.name,
    hint: [
      entry.specialty,
      `${entry.studyCount} ${entry.studyCount === 1 ? 'estudio' : 'estudios'}`,
    ]
      .filter(Boolean)
      .join(' · '),
  }));
  const seenKeys = new Set(directory.map(entry => entry.key));
  const extraProfessionals = doctorNames(
    [],
    [
      ...appointmentsList.map(item => item.professional),
      ...medicalEventsList.map(item => item.doctor),
      ...operationsList.map(item => item.surgeon),
    ]
  ).filter(name => !seenKeys.has(normalizeDoctorName(name)));
  return [...directoryOptions, ...extraProfessionals.map(name => ({ value: name }))];
}

export function resolveProfessionalSpecialty(
  professionalName: string,
  directory: readonly DoctorDirectoryEntry[],
  appointmentsList: readonly Appointment[],
  medicalEventsList: readonly MedicalEvent[]
): string {
  const matched = findDoctorByName(directory, professionalName);
  if (matched?.specialty) return matched.specialty;
  const key = normalizeDoctorName(professionalName);
  if (!key) return '';
  const candidates: Array<{ date: string; specialty: string }> = [];
  for (const item of appointmentsList) {
    const specialty = cleanSpecialty(item.specialty);
    if (specialty && normalizeDoctorName(item.professional) === key) {
      candidates.push({ date: item.date ?? '', specialty });
    }
  }
  for (const item of medicalEventsList) {
    const specialty = cleanSpecialty(item.specialty);
    if (specialty && normalizeDoctorName(item.doctor) === key) {
      candidates.push({ date: item.date ?? '', specialty });
    }
  }
  candidates.sort((a, b) => b.date.localeCompare(a.date));
  return candidates[0]?.specialty ?? '';
}

/** Updates an auto-suggested field only if it is empty or still matches the last auto-filled value. */
export function syncAutoField(
  currentValue: string,
  suggestedValue: string,
  autoRef: { current: string | null },
  setValue: (value: string) => void
): void {
  if (!currentValue.trim()) {
    if (suggestedValue) {
      setValue(suggestedValue);
      autoRef.current = suggestedValue;
    } else {
      autoRef.current = null;
    }
  } else if (autoRef.current !== null && currentValue === autoRef.current) {
    setValue(suggestedValue);
    autoRef.current = suggestedValue || null;
  }
}

export function getAppointmentAttachment(appointment: Appointment, id: string): Promise<File> {
  if (!isLocalDemo.value) return driveAppointmentRepo.getAttachment(appointment, id);
  const file = demoAttachments.get(appointment)?.get(id);
  return file ? Promise.resolve(file) : Promise.reject(new Error('El archivo no está disponible.'));
}

interface AppointmentSaveResult {
  appointment?: Appointment;
  message?: string;
  error?: string;
}

interface AppointmentDeleteResult {
  message?: string;
  error?: string;
}

function comparableAppointmentDetails(appointment: AppointmentDraft): string {
  return JSON.stringify(
    appointmentDetails({
      ...appointment,
      professional: appointment.professional.trim(),
      studyIds: appointment.studyIds?.toSorted(),
      consultationStudyIds: appointment.consultationStudyIds?.toSorted(),
    })
  );
}

export async function saveAppointment(
  draft: AppointmentDraft,
  editing: Appointment | null,
  bookingReminder?: ReminderDraft,
  attachmentReminders: ReminderDraft[] = []
): Promise<AppointmentSaveResult> {
  const hasAttachmentUpdates = Boolean(draft.attachmentUpdates?.length);
  const detailsUnchanged = Boolean(
    editing &&
    comparableAppointmentDetails({
      ...draft,
      calendarReminders:
        draft.calendarReminders === undefined ? editing.calendarReminders : draft.calendarReminders,
    }) === comparableAppointmentDetails(editing)
  );
  const attachmentMetadataOnly = Boolean(
    editing &&
    hasAttachmentUpdates &&
    detailsUnchanged &&
    !draft.prescriptionFile &&
    !draft.removePrescription &&
    !draft.newAttachments?.length &&
    !draft.removeAttachmentIds?.length &&
    !bookingReminder &&
    !attachmentReminders.length
  );
  if (
    detailsUnchanged &&
    !hasAttachmentUpdates &&
    !draft.prescriptionFile &&
    !draft.removePrescription &&
    !draft.newAttachments?.length &&
    !draft.removeAttachmentIds?.length
  ) {
    return {};
  }

  const validation = validateAppointment(draft);
  if (validation.length) return { error: validation[0]! };
  if (!appointmentInstant(draft))
    return { error: 'La hora elegida no existe en esa zona horaria.' };

  const doctorName = cleanDoctorName(draft.professional);
  const doctorKey = normalizeDoctorName(doctorName);
  const needsDoctor = () =>
    !attachmentMetadataOnly &&
    Boolean(doctorKey) &&
    !visibleDoctors.value.some(doctor => normalizeDoctorName(doctor.name) === doctorKey);
  const doctorDraft = {
    name: doctorName,
    specialty: cleanSpecialty(draft.specialty),
    addresses: [],
  };

  if (isLocalDemo.value) {
    const {
      prescriptionFile,
      removePrescription,
      newAttachments,
      removeAttachmentIds,
      attachmentUpdates,
      ...fields
    } = draft;
    const existing = appointments.value.find(item => item.id === draft.id);
    const files = new Map(existing ? demoAttachments.get(existing) : undefined);
    const shouldRebuildAttachments = Boolean(
      existing?.attachments ||
      newAttachments?.length ||
      removeAttachmentIds?.length ||
      (existing?.prescription && (prescriptionFile || removePrescription))
    );
    let savedAttachments = existing?.attachments;
    let savedPrescription = existing?.prescription;
    if (shouldRebuildAttachments) {
      const previous = appointmentAttachments(existing);
      const removed = new Set(removeAttachmentIds);
      if (removePrescription || prescriptionFile) removed.add(LEGACY_APPOINTMENT_PRESCRIPTION_ID);
      const retained = previous.filter(item => !removed.has(item.id));
      const inputs = [...(newAttachments ?? [])];
      if (prescriptionFile)
        inputs.push({ id: crypto.randomUUID(), category: 'prescription', file: prescriptionFile });
      const added = await prepareAppointmentAttachments(inputs);
      for (const id of removed) files.delete(id);
      for (const [index, item] of added.entries()) {
        files.set(item.id, new File([inputs[index]!.file], item.name, { type: item.mimeType }));
      }
      const nextList = applyAttachmentUpdates([...retained, ...added], attachmentUpdates);
      savedAttachments = nextList.length ? nextList : undefined;
      savedPrescription = undefined;
    } else if (existing?.prescription && attachmentUpdates?.length) {
      const legacyUpdate = attachmentUpdates.find(
        item => item.id === LEGACY_APPOINTMENT_PRESCRIPTION_ID
      );
      if (legacyUpdate) {
        savedPrescription = { ...existing.prescription };
        if (legacyUpdate.purchased !== undefined) {
          if (legacyUpdate.purchased) savedPrescription.purchased = true;
          else delete savedPrescription.purchased;
        }
        if (legacyUpdate.summary !== undefined) {
          const cleaned = cleanAttachmentSummary(legacyUpdate.summary);
          if (cleaned) savedPrescription.summary = cleaned;
          else delete savedPrescription.summary;
        }
      }
    }
    if (!isLocalDemo.value || (existing && !appointments.value.includes(existing))) return {};
    const saved: Appointment = {
      ...fields,
      specialty: cleanSpecialty(draft.specialty),
      id: draft.id ?? `demo-appointment-${Date.now()}`,
      revision: '1',
      ...(savedPrescription ? { prescription: savedPrescription } : {}),
      ...(savedAttachments ? { attachments: savedAttachments } : {}),
    };
    if (files.size) demoAttachments.set(saved, files);
    appointments.value = [...appointments.value.filter(item => item.id !== saved.id), saved];
    if (needsDoctor())
      doctors.value = [
        ...doctors.value,
        { ...doctorDraft, id: `demo-doctor-${crypto.randomUUID()}`, revision: '1' },
      ];
    await Promise.all(attachmentReminders.map(reminder => saveReminder(reminder)));
    return { appointment: saved };
  }

  const token = await driveAuth.getAccessToken();
  if (!token) return { error: 'Conectate primero para guardar un turno.' };
  const accountId =
    driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
  if (!accountId) return { error: 'Conectate primero para verificar tu cuenta.' };

  const online = navigator.onLine;
  if (!online || (attachmentReminders.length > 0 && navigator.locks)) {
    if (!navigator.locks)
      return {
        error: 'Este navegador no admite la sincronización segura de cambios sin conexión.',
      };
    if (draft.prescriptionFile) await validateDocument(draft.prescriptionFile);
    await prepareAppointmentAttachments(draft.newAttachments ?? []);
    await enqueueOffline(
      accountId,
      async () => {
        await outbox.enqueueAppointmentSave(accountId, draft, bookingReminder, attachmentReminders);
        const pending = await outbox.list(accountId);
        const alreadyQueued = pending.some(
          item =>
            item.kind === 'doctor-save' &&
            normalizeDoctorName(item.doctorDraft?.name ?? '') === doctorKey
        );
        if (needsDoctor() && !alreadyQueued) await outbox.enqueueDoctorSave(accountId, doctorDraft);
      },
      token
    );
    if ((await driveAuth.getAccessToken()) !== token) {
      return {
        message:
          'La cuenta cambió mientras se guardaba. El turno quedó retenido con la cuenta anterior.',
      };
    }
    window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
    if (online) return {};
    return {
      message: editing
        ? 'Cambios guardados en este dispositivo, pendientes de sincronización.'
        : 'Turno guardado en este dispositivo, pendiente de sincronización.',
    };
  }

  if (draft.id) {
    const entries = await outbox.list(accountId);
    const pending = entries.find(entry => entry.appointmentId === draft.id);
    if (pending)
      return {
        error:
          pending.lastError ||
          'Este turno ya tiene un cambio pendiente. Sincronizalo o descartalo antes de editarlo.',
      };
  }

  if ((await driveAuth.getAccessToken()) !== token)
    return { error: 'La cuenta cambió. Volvé a intentar.' };

  const saved = await driveAppointmentRepo.save(draft, token, editing ?? undefined);
  if ((await driveAuth.getAccessToken()) !== token) return {};
  appointments.value = [...appointments.value.filter(item => item.id !== saved.id), saved];
  const reminderResults = await Promise.allSettled(
    attachmentReminders.map(reminder => saveReminder(reminder, undefined, token))
  );
  const reminderWarning = reminderResults.some(result => result.status === 'rejected')
    ? 'La consulta se guardó. Volvé a configurar los avisos que no aparecen junto a los archivos.'
    : undefined;
  let doctorWarning: string | undefined;
  if (needsDoctor()) {
    try {
      const doctor = await driveDoctorRepo.save(doctorDraft);
      if ((await driveAuth.getAccessToken()) !== token) return {};
      doctors.value = [...doctors.value, doctor];
    } catch (error) {
      if (error instanceof DriveSessionError || (await driveAuth.getAccessToken()) !== token)
        return {};
      doctorWarning =
        'El turno se guardó, pero no se pudo crear la ficha del médico. Agregala desde Médicos.';
    }
  }
  if (!attachmentMetadataOnly && driveAuth.hasCalendarAccess()) {
    try {
      await googleCalendarRepo.syncAppointment(saved, token, { preferUpdate: Boolean(editing) });
    } catch (error) {
      if (error instanceof DriveSessionError) return {};
      return {
        appointment: saved,
        message: [
          doctorWarning,
          reminderWarning,
          'El turno se guardó en Drive, pero no se pudo sincronizar con Google Calendar. Revisá tu conexión y que Google Calendar API esté habilitada.',
        ]
          .filter(Boolean)
          .join(' '),
      };
    }
  }
  return {
    appointment: saved,
    message: [doctorWarning, reminderWarning].filter(Boolean).join(' ') || undefined,
  };
}

export async function updateAppointmentAttachments(
  appointment: Appointment,
  updates: AppointmentAttachmentUpdate[]
): Promise<AppointmentSaveResult> {
  const {
    prescription: _prescription,
    attachments: _attachments,
    syncStatus: _syncStatus,
    ...draft
  } = appointment;
  return saveAppointment({ ...draft, attachmentUpdates: updates }, appointment);
}

export async function deleteAppointment(
  appointment: Appointment
): Promise<AppointmentDeleteResult> {
  if (isLocalDemo.value) {
    appointments.value = appointments.value.filter(item => item.id !== appointment.id);
    return {};
  }
  if (!appointment.revision) return { error: 'No se encontró el turno remoto.' };
  const token = await driveAuth.getAccessToken();
  if (!token) return { error: 'Conectate primero para borrar un turno.' };
  const accountId =
    driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
  if (!accountId) return { error: 'Conectate primero para verificar tu cuenta.' };

  if (!navigator.onLine) {
    if (!navigator.locks)
      return {
        error: 'Este navegador no admite la sincronización segura de cambios sin conexión.',
      };
    await enqueueOffline(
      accountId,
      () => outbox.enqueueAppointmentDelete(accountId, appointment.id, appointment.revision),
      token
    );
    if ((await driveAuth.getAccessToken()) !== token) {
      return {
        message:
          'La cuenta cambió mientras se borraba. El turno quedó retenido con la cuenta anterior.',
      };
    }
    window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
    return { message: 'Turno borrado en este dispositivo, pendiente de sincronización.' };
  }

  const entries = await outbox.list(accountId);
  const pendingSave = entries.find(entry => entry.appointmentId === appointment.id);
  if (pendingSave)
    return {
      error:
        pendingSave.lastError ||
        'Este turno tiene un cambio pendiente. Sincronizalo o descartalo antes de borrarlo.',
    };

  if ((await driveAuth.getAccessToken()) !== token)
    return { error: 'La cuenta cambió. Volvé a intentar.' };
  const driveId = appointment.id;
  await driveAppointmentRepo.delete(appointment.id, appointment.revision);
  if ((await driveAuth.getAccessToken()) !== token) return {};
  appointments.value = appointments.value.filter(item => item.id !== driveId);
  if (driveAuth.hasCalendarAccess()) {
    try {
      await googleCalendarRepo.removeAppointment(driveId, token);
    } catch (error) {
      if (error instanceof DriveSessionError) return {};
      return { message: 'Turno eliminado de Drive, pero no se pudo quitar de Google Calendar.' };
    }
  }
  return {};
}
