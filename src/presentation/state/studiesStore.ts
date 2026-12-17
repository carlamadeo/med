/**
 * Store para estudios y directorios (operaciones, portales, eventos, etc.)
 */
import { batch, signal, computed, effect } from '@preact/signals';
import type {
  Study,
  StudyDraft,
  Operation,
  OperationDraft,
  Portal,
  PortalDraft,
  Doctor,
  DoctorDraft,
  MedicalEvent,
  Episode,
  Appointment,
  HealthProfile,
  HealthProfileDraft,
  ViewMode,
  Filters,
} from '@domain/models';
import { buildDoctorDirectory, cleanDoctorAddresses, cleanDoctorName } from '@domain/doctors';
import { findOrderStudy } from '@domain/medical-orders';
import {
  applyAttachmentUpdates,
  cleanAttachmentSummary,
  LEGACY_APPOINTMENT_PRESCRIPTION_ID,
} from '@domain/appointments';
import { cleanSpecialty, matchStudies, sortStudies, type StudySortOrder } from '@domain/library';
import { pendingChanges } from './outboxStore';

export interface IntakeCandidate {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size: number;
  status: 'new' | 'imported' | 'discarded' | 'pending';
}

// ------------------------------------------------------------------
// Estado primitivo - Estudios
// ------------------------------------------------------------------

export const studies = signal<Study[]>([]);
export const operations = signal<Operation[]>([]);
export const portals = signal<Portal[]>([]);
export const doctors = signal<Doctor[]>([]);
export const medicalEvents = signal<MedicalEvent[]>([]);
export const episodes = signal<Episode[]>([]);
export const appointments = signal<Appointment[]>([]);
export const healthProfile = signal<HealthProfile | null>(null);

export const view = signal<ViewMode>('resumen');
export const sortOrder = signal<StudySortOrder>('date-desc');
export const categoryTypes = signal<string[]>([]);
export const libraryYear = signal('');
export const librarySpecialty = signal('');
export const libraryQuery = signal('');
export const libraryPortal = signal('');
export const libraryDoctor = signal('');
export const libraryOperation = signal<{ id: string; name: string } | null>(null);
export const libraryStudyFilter = signal<{
  id: string;
  pendingOrder?: { appointmentId: string; orderId: string };
} | null>(null);

effect(() => {
  const currentView = view.value;
  if (currentView === 'cronologia' || currentView === 'categoria') return;
  libraryPortal.value = '';
  libraryDoctor.value = '';
  libraryStudyFilter.value = null;
});

// Track unavailable source identifiers (driveFileIds, viewer URLs)
export const unavailableSources = signal<Set<string>>(new Set());

// Intake asistido (post-MVP)
export const approvedFolderId = signal<string | null>(null);
export const intakeCandidates = signal<IntakeCandidate[]>([]);
export const intakeLoading = signal(false);
export const intakeError = signal<string | null>(null);

// ------------------------------------------------------------------
// Derivados
// ------------------------------------------------------------------

export const visibleStudies = computed<Study[]>(() => {
  const result = [...studies.value];
  for (const entry of pendingChanges.value) {
    if (entry.kind !== 'save' || !entry.draft || entry.id === undefined) continue;
    const draft = entry.draft;
    const index = result.findIndex(study => study.id === draft.driveFileId);
    const previous = index >= 0 ? result[index] : undefined;
    const keepAttachment = !draft.removeReport && !entry.attachment;
    const local: Study = {
      id: previous?.id ?? `pending-${entry.id}`,
      title: draft.title,
      date: draft.date,
      types: draft.types,
      doctor: draft.doctor,
      specialty: cleanSpecialty(draft.specialty ?? previous?.specialty),
      portal: draft.portal,
      viewer: draft.viewer,
      reportName: draft.reportName,
      printed: draft.printed ?? previous?.printed,
      hasPdf: Boolean(keepAttachment && previous?.hasPdf),
      attachmentMime: keepAttachment ? previous?.attachmentMime : undefined,
      driveFileId: previous?.driveFileId ?? '',
      driveFileName: keepAttachment ? previous?.driveFileName : undefined,
      driveModifiedTime: previous?.driveModifiedTime ?? '',
      revision: draft.revision ?? '',
      operationId: draft.operationId,
      sourceAppointmentId: draft.sourceAppointmentId ?? previous?.sourceAppointmentId,
      sourceOrderId: draft.sourceOrderId ?? previous?.sourceOrderId,
      biomarkers: draft.biomarkers ?? previous?.biomarkers,
      syncStatus: entry.status,
      pendingAttachment: Boolean(entry.attachment),
    };
    if (index >= 0) result[index] = local;
    else result.push(local);
  }
  return result;
});

export const visibleDoctors = computed<Doctor[]>(() => {
  const result = [...doctors.value];
  for (const entry of pendingChanges.value) {
    if (entry.kind === 'doctor-delete' && entry.doctorId) {
      const index = result.findIndex(doctor => doctor.id === entry.doctorId);
      const existing = result[index];
      if (existing) result[index] = { ...existing, syncStatus: entry.status };
      continue;
    }
    if (entry.kind !== 'doctor-save' || !entry.doctorDraft || entry.id === undefined) continue;
    const draft = entry.doctorDraft;
    const index = result.findIndex(doctor => doctor.id === draft.id);
    const { addresses, defaultAddress } = cleanDoctorAddresses(
      draft.addresses,
      draft.defaultAddress
    );
    const local: Doctor = {
      id: draft.id ?? `pending-${entry.id}`,
      name: cleanDoctorName(draft.name),
      specialty: cleanSpecialty(draft.specialty),
      addresses,
      defaultAddress,
      revision: draft.revision ?? '',
      syncStatus: entry.status,
    };
    if (index >= 0) result[index] = local;
    else result.push(local);
  }
  return result;
});

export const doctorDirectory = computed(() =>
  buildDoctorDirectory(visibleStudies.value, visibleDoctors.value)
);
export const libraryStudyResult = computed(() => {
  const filter = libraryStudyFilter.value;
  if (!filter) return undefined;
  const list = visibleStudies.value;
  const exact = list.find(study => study.id === filter.id);
  // A result saved offline gets a Drive ID when it synchronizes.
  return (
    exact ??
    (filter.pendingOrder
      ? findOrderStudy(list, filter.pendingOrder.appointmentId, filter.pendingOrder.orderId)
      : undefined)
  );
});

export const libraryHasFilters = computed(() =>
  Boolean(
    libraryQuery.value.trim() ||
    libraryYear.value ||
    libraryPortal.value ||
    libraryDoctor.value ||
    libraryOperation.value ||
    categoryTypes.value.length ||
    libraryStudyFilter.value ||
    librarySpecialty.value
  )
);
export const libraryResults = computed(() => {
  const exact = libraryStudyFilter.value ? libraryStudyResult.value : undefined;
  const candidates = libraryStudyFilter.value ? (exact ? [exact] : []) : visibleStudies.value;
  return matchStudies(
    candidates,
    {
      query: libraryQuery.value,
      type: '',
      year: libraryYear.value,
      specialty: librarySpecialty.value,
      doctor: libraryDoctor.value,
      portal: libraryPortal.value,
      operationId: libraryOperation.value?.id ?? '',
    },
    categoryTypes.value
  );
});
export const filteredStudies = computed(() =>
  sortStudies(libraryResults.value.matches, sortOrder.value)
);

export function resetLibraryFilters(): void {
  libraryQuery.value = '';
  libraryYear.value = '';
  librarySpecialty.value = '';
  libraryPortal.value = '';
  libraryDoctor.value = '';
  libraryOperation.value = null;
  libraryStudyFilter.value = null;
  categoryTypes.value = [];
  sortOrder.value = 'date-desc';
}

export function showStudyInLibrary(study: Study): void {
  batch(() => {
    resetLibraryFilters();
    libraryStudyFilter.value = {
      id: study.id,
      pendingOrder:
        study.syncStatus && !study.driveFileId && study.sourceAppointmentId && study.sourceOrderId
          ? { appointmentId: study.sourceAppointmentId, orderId: study.sourceOrderId }
          : undefined,
    };
    view.value = 'cronologia';
  });
}

export const visibleOperations = computed<Operation[]>(() => {
  const result = [...operations.value];
  for (const entry of pendingChanges.value) {
    if (entry.kind !== 'operation-save' || !entry.operationDraft || entry.id === undefined)
      continue;
    const draft = entry.operationDraft;
    const index = result.findIndex(operation => operation.id === draft.id);
    const previous = index >= 0 ? result[index] : undefined;
    const local: Operation = {
      id: previous?.id ?? `pending-${entry.id}`,
      name: draft.name,
      studyIds: previous?.studyIds ?? [],
      color: draft.color ?? '',
      date: draft.date,
      surgeon: draft.surgeon,
      institution: draft.institution,
      type: draft.type,
      notes: draft.notes,
      revision: draft.revision,
      syncStatus: entry.status,
    };
    if (index >= 0) result[index] = local;
    else result.push(local);
  }
  return result;
});

export const visibleMedicalEvents = computed<MedicalEvent[]>(() => {
  const result = [...medicalEvents.value];
  for (const entry of pendingChanges.value) {
    if (entry.kind !== 'event-save' || !entry.eventDraft || entry.id === undefined) continue;
    const draft = entry.eventDraft;
    const index = result.findIndex(event => event.id === draft.id);
    const local: MedicalEvent = {
      ...draft,
      id: draft.id ?? `pending-${entry.id}`,
      revision: draft.revision ?? '',
      syncStatus: entry.status,
    };
    if (index >= 0) result[index] = local;
    else result.push(local);
  }
  return result;
});

export const visibleEpisodes = computed<Episode[]>(() => {
  const result = [...episodes.value];
  for (const entry of pendingChanges.value) {
    if (entry.kind === 'episode-delete' && entry.episodeId) {
      const index = result.findIndex(episode => episode.id === entry.episodeId);
      const episode = result[index];
      if (episode) result[index] = { ...episode, syncStatus: entry.status };
      continue;
    }
    if (entry.kind !== 'episode-save' || !entry.episodeDraft || entry.id === undefined) continue;
    const draft = entry.episodeDraft;
    const index = result.findIndex(episode => episode.id === draft.id);
    const local: Episode = {
      id: draft.id ?? `pending-${entry.id}`,
      illness: draft.illness,
      observations: draft.observations ?? [],
      medications: draft.medications ?? [],
      studyIds: draft.studyIds ?? result[index]?.studyIds,
      appointmentIds: draft.appointmentIds ?? result[index]?.appointmentIds,
      eventIds: draft.eventIds ?? result[index]?.eventIds,
      closed: draft.closed === true || Boolean(draft.endDate),
      endDate: draft.endDate,
      revision: draft.revision ?? '',
      syncStatus: entry.status,
    };
    if (index >= 0) result[index] = local;
    else result.push(local);
  }
  return result;
});

export const visibleAppointments = computed<Appointment[]>(() => {
  const result = [...appointments.value];
  for (const entry of pendingChanges.value) {
    if (entry.kind !== 'appointment-save' || !entry.appointmentDraft || entry.id === undefined)
      continue;
    const draft = entry.appointmentDraft;
    const index = result.findIndex(item => item.id === draft.id);
    const { removePrescription, removeAttachmentIds, attachmentUpdates, ...fields } = draft;
    const previous = result[index];
    const filteredAttachments = previous?.attachments?.filter(
      item => !removeAttachmentIds?.includes(item.id)
    );
    const attachments = filteredAttachments
      ? applyAttachmentUpdates(filteredAttachments, attachmentUpdates)
      : undefined;
    let prescription =
      removePrescription ||
      entry.attachment ||
      removeAttachmentIds?.includes(LEGACY_APPOINTMENT_PRESCRIPTION_ID)
        ? undefined
        : previous?.prescription;
    if (prescription && attachmentUpdates?.length) {
      const legacyUpdate = attachmentUpdates.find(
        item => item.id === LEGACY_APPOINTMENT_PRESCRIPTION_ID
      );
      if (legacyUpdate) {
        const updatedLegacy: typeof prescription = { ...prescription };
        if (legacyUpdate.purchased !== undefined) {
          if (legacyUpdate.purchased) updatedLegacy.purchased = true;
          else delete updatedLegacy.purchased;
        }
        if (legacyUpdate.summary !== undefined) {
          const cleaned = cleanAttachmentSummary(legacyUpdate.summary);
          if (cleaned) updatedLegacy.summary = cleaned;
          else delete updatedLegacy.summary;
        }
        prescription = updatedLegacy;
      }
    }
    const local: Appointment = {
      ...fields,
      prescription,
      attachments,
      id: draft.id ?? `pending-${entry.id}`,
      revision: draft.revision ?? '',
      syncStatus: entry.status,
    };
    if (index >= 0) result[index] = local;
    else result.push(local);
  }
  return result;
});

export const visibleHealthProfile = computed<HealthProfile | null>(() => {
  let current = healthProfile.value;
  for (const entry of pendingChanges.value) {
    if (entry.kind !== 'profile-save' || !entry.profileDraft || entry.id === undefined) continue;
    const draft = entry.profileDraft;
    current = {
      id: draft.id ?? current?.id ?? `pending-${entry.id}`,
      fullName: draft.fullName,
      birthDate: draft.birthDate,
      bloodType: draft.bloodType,
      allergies: draft.allergies ?? [],
      chronicConditions: draft.chronicConditions ?? [],
      regularMedications: draft.regularMedications ?? [],
      preventiveChecks: draft.preventiveChecks ?? current?.preventiveChecks,
      insuranceProvider: draft.insuranceProvider,
      insurancePlan: draft.insurancePlan,
      insuranceMemberId: draft.insuranceMemberId,
      emergencyContactName: draft.emergencyContactName,
      emergencyContactPhone: draft.emergencyContactPhone,
      notes: draft.notes,
      revision: draft.revision ?? current?.revision ?? '',
      syncStatus: entry.status,
    };
  }
  return current;
});

// ------------------------------------------------------------------
// Acciones - Estudios
// ------------------------------------------------------------------

export function setStudies(list: Study[]): void {
  studies.value = list;
}

export function markSourceUnavailable(sourceId: string): void {
  const current = new Set(unavailableSources.value);
  current.add(sourceId);
  unavailableSources.value = current;
}

export function isSourceUnavailable(sourceId: string): boolean {
  return unavailableSources.value.has(sourceId);
}

export function setApprovedFolderId(id: string | null): void {
  approvedFolderId.value = id;
}

export function setIntakeCandidates(candidates: IntakeCandidate[]): void {
  intakeCandidates.value = candidates;
}

export function setIntakeLoading(v: boolean): void {
  intakeLoading.value = v;
}

export function setIntakeError(msg: string | null): void {
  intakeError.value = msg;
}

export function updateCandidateStatus(id: string, status: IntakeCandidate['status']): void {
  intakeCandidates.value = intakeCandidates.value.map(c => (c.id === id ? { ...c, status } : c));
}

// ------------------------------------------------------------------
// Tipos re-exportados para comodidad de importación
// ------------------------------------------------------------------

export type {
  Study,
  StudyDraft,
  Operation,
  OperationDraft,
  Portal,
  PortalDraft,
  Doctor,
  DoctorDraft,
  MedicalEvent,
  Episode,
  Appointment,
  HealthProfile,
  HealthProfileDraft,
  ViewMode,
  Filters,
  StudySortOrder,
};
