export interface PrintedCopies {
    report: boolean;
    image: boolean;
}

export interface Biomarker {
    indicator: string;
    value: number;
    unit: string;
    reference?: string;
}

export interface PreventiveCheck {
    id: string;
    name: string;
    type?: string;
    specialty?: string;
    intervalMonths: number;
}

export type ReimbursementStatus = 'pending' | 'submitted' | 'paid';

export interface Study {
    id: string;
    title: string;
    date: string;
    types: string[];
    doctor: string;
    specialty?: string;
    portal: string;
    viewer: string;
    reportName: string;
    printed?: PrintedCopies;
    hasPdf: boolean;
    attachmentMime?: 'image/jpeg' | 'image/png';
    driveFileId: string;
    driveFileName?: string;
    driveModifiedTime: string;
    /** Drive `version` seen when this study was loaded; used to detect concurrent edits. */
    revision: string;
    operationId?: string;
    documentIds?: string[];
    intakeSourceId?: string;
    sourceAppointmentId?: string;
    sourceOrderId?: string;
    biomarkers?: Biomarker[];
    syncStatus?: 'pending' | 'conflict' | 'failed';
    pendingAttachment?: boolean;
}

export interface StudyDraft {
    title: string;
    date: string;
    types: string[];
    doctor: string;
    specialty?: string;
    portal: string;
    viewer: string;
    reportName: string;
    printed?: PrintedCopies;
    /** New PDF to attach (replaces the current one when editing). */
    file?: File;
    /** When editing without a new `file`, drop the PDF currently attached. */
    removeReport?: boolean;
    driveFileId?: string;
    /** Id reserved with `reserveId()` for a new study; reusing it on retry makes a repeated creation idempotent. */
    id?: string;
    /** Required when editing (`driveFileId` set): the `Study.revision` the form was opened with. */
    revision?: string;
    operationId?: string;
    documentIds?: string[];
    intakeSourceId?: string;
    sourceAppointmentId?: string;
    sourceOrderId?: string;
    biomarkers?: Biomarker[];
}

export interface MedicalEvent {
    id: string;
    kind: 'consultation' | 'prescription';
    date: string;
    doctor: string;
    specialty?: string;
    notes: string;
    studyIds: string[];
    documentIds: string[];
    revision: string;
    syncStatus?: 'pending' | 'conflict' | 'failed';
}

export interface MedicalEventDraft extends Omit<MedicalEvent, 'id' | 'revision' | 'syncStatus'> {
    id?: string;
    createId?: string;
    revision?: string;
}

export interface Operation {
    id: string;
    name: string;
    studyIds: string[];
    color: string;
    date?: string;
    surgeon?: string;
    institution?: string;
    type?: string;
    notes?: string;
    revision?: string;
    syncStatus?: 'pending' | 'conflict' | 'failed';
}

export interface OperationDraft {
    name: string;
    color?: string;
    id?: string;
    createId?: string;
    date?: string;
    surgeon?: string;
    institution?: string;
    type?: string;
    notes?: string;
    revision?: string;
}

export interface Portal {
    id?: string;
    name: string;
    displayName: string;
    url: string;
    notes?: string;
    revision?: string;
}

export interface PortalDraft {
    id?: string;
    createId?: string;
    name: string;
    displayName: string;
    url: string;
    notes?: string;
    revision?: string;
}

export interface Doctor {
    id: string;
    name: string;
    specialty?: string;
    addresses: string[];
    defaultAddress?: string;
    revision?: string;
    syncStatus?: 'pending' | 'conflict' | 'failed';
}

export interface DoctorDraft {
    id?: string;
    createId?: string;
    name: string;
    specialty?: string;
    addresses: string[];
    defaultAddress?: string;
    revision?: string;
}

export type ViewMode =
    'resumen'
    | 'cronologia'
    | 'categoria'
    | 'portales'
    | 'medicos'
    | 'operaciones'
    | 'episodios'
    | 'turnos'
    | 'intake'
    | 'perfil'
    | 'historia'
    | 'laboratorio';

export interface Filters {
    query: string;
    type: string;
    from: string;
    to: string;
    operationId: string;
    portal: string;
    onlyPdf: boolean;
    onlyViewer: boolean;
    onlyPrinted?: boolean;
}

export interface SymptomObservation {
    date: string;
    text: string;
    temperature?: number;
    symptoms: SymptomEntry[];
}

export interface SymptomEntry {
    name: string;
    intensity?: number;
    description?: string;
}

export interface Medication {
    name: string;
    frequency?: string;
    instructions?: string;
}

export interface Episode {
    id: string;
    illness: string;
    observations: SymptomObservation[];
    medications: Medication[];
    studyIds?: string[];
    appointmentIds?: string[];
    eventIds?: string[];
    closed?: boolean;
    endDate?: string;
    revision: string;
    syncStatus?: 'pending' | 'conflict' | 'failed';
}

export interface EpisodeDraft {
    illness: string;
    observations?: SymptomObservation[];
    medications?: Medication[];
    studyIds?: string[];
    appointmentIds?: string[];
    eventIds?: string[];
    closed?: boolean;
    endDate?: string;
    id?: string;
    createId?: string;
    revision?: string;
}

export interface HealthProfile {
    id: string;
    fullName?: string;
    birthDate?: string;
    bloodType?: string;
    allergies: string[];
    chronicConditions: string[];
    regularMedications: Medication[];
    preventiveChecks?: PreventiveCheck[];
    insuranceProvider?: string;
    insurancePlan?: string;
    insuranceMemberId?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    notes?: string;
    revision: string;
    syncStatus?: 'pending' | 'conflict' | 'failed';
}

export interface HealthProfileDraft {
    id?: string;
    createId?: string;
    revision?: string;
    fullName?: string;
    birthDate?: string;
    bloodType?: string;
    allergies: string[];
    chronicConditions: string[];
    regularMedications: Medication[];
    preventiveChecks?: PreventiveCheck[];
    insuranceProvider?: string;
    insurancePlan?: string;
    insuranceMemberId?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    notes?: string;
}

export interface AppointmentDraft {
    date: string;
    time: string;
    timeZone: string;
    professional: string;
    specialty?: string;
    location?: string;
    reason?: string;
    notes: string;
    status: 'scheduled' | 'completed' | 'cancelled' | 'absent';
    cost: number | null;
    reimbursementStatus?: ReimbursementStatus;
    reimbursedAmount?: number;
    coverage: 'all' | 'partial' | 'none' | null;
    reminderMinutes?: 15 | 60 | 1440 | null;
    calendarReminders?: 'standard' | null;
    studyIds?: string[];
    prescriptionFile?: File;
    removePrescription?: boolean;
    newAttachments?: AppointmentAttachmentInput[];
    removeAttachmentIds?: string[];
    id?: string;
    createId?: string;
    revision?: string;
}

export interface AppointmentPrescription {
    name: string;
    mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
}

export type AppointmentAttachmentCategory = 'prescription' | 'order';

export interface AppointmentAttachment extends AppointmentPrescription {
    id: string;
    category: AppointmentAttachmentCategory;
}

export interface AppointmentAttachmentInput {
    id: string;
    category: AppointmentAttachmentCategory;
    file: File;
}

export interface Appointment extends Omit<AppointmentDraft, 'prescriptionFile' | 'removePrescription' | 'newAttachments' | 'removeAttachmentIds'> {
    prescription?: AppointmentPrescription;
    attachments?: AppointmentAttachment[];
    id: string;
    revision: string;
    syncStatus?: 'pending' | 'conflict' | 'failed';
}

export interface DriveFile {
    id: string;
    name: string;
    mimeType: string;
    description?: string;
    modifiedTime: string;
    appProperties?: Record<string, string>;
    parents?: string[];
}
