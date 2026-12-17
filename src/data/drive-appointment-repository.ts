import { isRecoverable, restoreDriveRecord } from './recovery-window';
import { DriveConflictError, type DriveClient, type DriveFileResponse } from './drive-api';
import { storage } from '@core/storage';
import {
  applyAttachmentUpdates,
  appointmentAttachments,
  appointmentDetails,
  cleanAttachmentSummary,
  cleanLocation,
  LEGACY_APPOINTMENT_PRESCRIPTION_ID,
  validateAppointment,
} from '@domain/appointments';
import type { Appointment, AppointmentAttachment, AppointmentDraft } from '@domain/models';
import {
  appointmentAttachmentPath,
  parseAppointmentAttachments,
  prepareAppointmentAttachments,
} from './appointment-attachments';
import { validateDocument } from './pdf-analysis';

type AppointmentDescription = Omit<
  AppointmentDraft,
  | 'prescriptionFile'
  | 'removePrescription'
  | 'newAttachments'
  | 'removeAttachmentIds'
  | 'attachmentUpdates'
> & {
  prescriptionName?: string;
  prescriptionPurchased?: boolean;
  prescriptionSummary?: string;
  attachments?: AppointmentAttachment[];
};

const ZIP_MIME_TYPE = 'application/zip';

export class DriveAppointmentRepository {
  private readonly snapshots = new WeakMap<Appointment, DriveFileResponse>();

  constructor(
    private client: DriveClient,
    private cacheWrites = true
  ) {}

  private parse(file: DriveFileResponse): Appointment {
    const ID_PATTERN = /^[\w-]+$/;
    if (!ID_PATTERN.test(file.id) || file.trashed || file.appProperties?.misEstudios !== 'turno-v1')
      throw new Error('Turno no disponible.');
    const item = this.client.parseDescription<AppointmentDescription>(
      file,
      'Drive tiene un turno cuya ficha no se puede leer.'
    );
    if (
      validateAppointment(item).length ||
      !['scheduled', 'completed', 'cancelled', 'absent'].includes(item.status) ||
      ![null, 'all', 'partial', 'none'].includes(item.coverage)
    )
      throw new Error('Drive tiene un turno cuya ficha no se puede leer.');
    const {
      prescriptionName,
      prescriptionPurchased,
      prescriptionSummary,
      attachments: storedAttachments,
      location: rawLocation,
      reason: rawReason,
      ...fields
    } = item;
    const location = cleanLocation(rawLocation);
    const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
    const { mimeType } = file;
    const attachments =
      mimeType === ZIP_MIME_TYPE ? parseAppointmentAttachments(storedAttachments) : undefined;
    const cleanedPrescriptionSummary = cleanAttachmentSummary(prescriptionSummary);
    const prescription: Appointment['prescription'] =
      typeof prescriptionName === 'string' &&
      prescriptionName &&
      (mimeType === 'application/pdf' || mimeType === 'image/jpeg' || mimeType === 'image/png')
        ? {
            name: prescriptionName,
            mimeType,
            ...(prescriptionPurchased === true ? { purchased: true } : {}),
            ...(cleanedPrescriptionSummary ? { summary: cleanedPrescriptionSummary } : {}),
          }
        : undefined;
    const appointment: Appointment = {
      ...fields,
      ...(location ? { location } : {}),
      ...(reason ? { reason } : {}),
      id: file.id,
      revision: file.version,
      ...(prescription ? { prescription } : {}),
      ...(attachments ? { attachments } : {}),
    };
    this.snapshots.set(appointment, file);
    return appointment;
  }

  private matchesSnapshot(expected: Appointment, current: Appointment): boolean {
    if (expected.id !== current.id) return false;
    if (expected.revision === current.revision) return true;
    const before = this.snapshots.get(expected);
    const after = this.snapshots.get(current);
    // Drive's version also changes with metadata outside the appointment.
    return Boolean(
      before?.sha256Checksum &&
      after &&
      before.sha256Checksum === after.sha256Checksum &&
      before.mimeType === after.mimeType &&
      before.description === after.description
    );
  }

  async list(): Promise<Appointment[]> {
    const token = await this.client.getAccessToken();
    const owner = await this.client.cacheOwner();
    if (!navigator.onLine) {
      const cached = await storage.readSessionDirectory<Appointment>(owner, 'appointmentsCache');
      if (cached) {
        await this.client.assertSession(token);
        return cached;
      }
    }
    const items = (await this.client.listFiles('turno-v1', ENTRY_FIELDS, token)).map(file =>
      this.parse(file)
    );
    await this.client.assertSession(token);
    await storage.writeSessionDirectory(owner, 'appointmentsCache', items);
    await this.client.assertSession(token);
    return items;
  }

  async save(
    draft: AppointmentDraft,
    expectedToken?: string,
    original?: Appointment
  ): Promise<Appointment> {
    const errors = validateAppointment(draft);
    if (errors.length) throw new Error(errors[0]);
    const token = expectedToken ?? (await this.client.getAccessToken());
    await this.client.assertSession(token);
    const owner = this.cacheWrites ? await this.client.cacheOwner() : undefined;
    const {
      date,
      prescriptionFile,
      removePrescription,
      newAttachments,
      removeAttachmentIds,
      attachmentUpdates,
    } = draft;
    const newMime = prescriptionFile ? await validateDocument(prescriptionFile) : undefined;
    const id = draft.id ?? draft.createId ?? (await this.client.reserveId(token));
    const metadataUrl = this.fileUrl(id);
    const existing = draft.id
      ? this.parse(
          await this.client
            .request(metadataUrl, {}, token)
            .then(r => r.json() as Promise<DriveFileResponse>)
        )
      : null;
    const revision = draft.revision;
    if (existing && (!revision || existing.revision !== revision)) {
      const verified =
        revision && original?.revision === revision && this.matchesSnapshot(original, existing);
      if (!verified) throw new DriveConflictError('turno');
    }

    const previous = appointmentAttachments(existing);
    const removedIds = new Set(removeAttachmentIds);
    if (removePrescription || prescriptionFile) removedIds.add(LEGACY_APPOINTMENT_PRESCRIPTION_ID);
    const updateAttachments = Boolean(
      newAttachments?.length ||
      removeAttachmentIds?.length ||
      (existing?.attachments && (prescriptionFile || removePrescription))
    );
    const inputs = [...(newAttachments ?? [])];
    if (updateAttachments && prescriptionFile)
      inputs.push({ id: crypto.randomUUID(), category: 'prescription', file: prescriptionFile });
    const added = await prepareAppointmentAttachments(inputs);
    // A reviewed retry can include files already applied to this turn by the first attempt.
    const replacedIds = new Set([...removedIds, ...added.map(item => item.id)]);
    const retained = previous.filter(item => !replacedIds.has(item.id));
    const attachments = updateAttachments
      ? applyAttachmentUpdates([...retained, ...added], attachmentUpdates)
      : existing?.attachments
        ? attachmentUpdates?.length
          ? applyAttachmentUpdates(existing.attachments, attachmentUpdates)
          : existing.attachments
        : undefined;
    const prescriptionName =
      updateAttachments || attachments?.length
        ? undefined
        : prescriptionFile
          ? prescriptionFile.name || 'Receta'
          : removePrescription
            ? undefined
            : existing?.prescription?.name;
    const legacyUpdate =
      !updateAttachments && !attachments?.length
        ? attachmentUpdates?.find(item => item.id === LEGACY_APPOINTMENT_PRESCRIPTION_ID)
        : undefined;
    const baseLegacyPrescription =
      !updateAttachments && !attachments?.length && !prescriptionFile && !removePrescription
        ? existing?.prescription
        : undefined;
    const prescriptionPurchased = prescriptionName
      ? legacyUpdate?.purchased !== undefined
        ? legacyUpdate.purchased === true
        : baseLegacyPrescription?.purchased === true
      : false;
    const prescriptionSummary = prescriptionName
      ? legacyUpdate?.summary !== undefined
        ? cleanAttachmentSummary(legacyUpdate.summary)
        : cleanAttachmentSummary(baseLegacyPrescription?.summary)
      : undefined;
    const calendarReminders =
      draft.calendarReminders === undefined ? existing?.calendarReminders : draft.calendarReminders;
    const description = JSON.stringify({
      ...appointmentDetails({ ...draft, calendarReminders }),
      ...(prescriptionName ? { prescriptionName } : {}),
      ...(prescriptionPurchased ? { prescriptionPurchased: true } : {}),
      ...(prescriptionSummary ? { prescriptionSummary } : {}),
      ...(attachments?.length ? { attachments } : {}),
    });
    let file: DriveFileResponse;
    if (
      existing &&
      !updateAttachments &&
      !prescriptionFile &&
      !(removePrescription && existing.prescription)
    ) {
      file = await this.client
        .request(metadataUrl, this.client.jsonBody('PATCH', { description }), token)
        .then(r => r.json() as Promise<DriveFileResponse>);
    } else {
      const mimeType = attachments?.length
        ? ZIP_MIME_TYPE
        : ((updateAttachments ? undefined : newMime) ?? 'application/json');
      let media: Blob;
      if (updateAttachments && attachments?.length) {
        const { default: JSZip } = await import('jszip');
        const archive = new JSZip();
        const stored =
          existing && retained.length ? await this.readAttachments(existing, retained, token) : [];
        // A fixed timestamp makes a retried creation produce the same archive bytes.
        const date = new Date(Date.UTC(2000, 0, 1));
        const files = [...stored, ...inputs.map(item => item.file)];
        for (const [index, item] of attachments.entries()) {
          archive.file(appointmentAttachmentPath(item), await files[index]!.arrayBuffer(), {
            date,
            createFolders: false,
          });
        }
        media = new Blob([await archive.generateAsync({ type: 'arraybuffer' })], {
          type: mimeType,
        });
      } else {
        media =
          !updateAttachments && prescriptionFile
            ? prescriptionFile
            : new Blob([description], { type: mimeType });
      }
      const metadata: Record<string, unknown> = {
        name: `${date} Turno`,
        description,
        mimeType,
      };
      if (!existing) {
        metadata.id = id;
        metadata.parents = [await this.client.getFolderId(token)];
        metadata.appProperties = { misEstudios: 'turno-v1' };
      }
      const path = existing ? `files/${encodeURIComponent(id)}` : 'files';
      if (
        existing &&
        updateAttachments &&
        !this.matchesSnapshot(existing, await this.get(id, token))
      ) {
        throw new DriveConflictError('turno');
      }
      try {
        file = await this.client.upload(
          path,
          existing ? 'PATCH' : 'POST',
          metadata,
          media,
          mimeType,
          undefined,
          token
        );
      } catch (error) {
        if (existing || this.client.shouldRethrowCreateError(draft.createId, error)) throw error;
        file = await this.client
          .request(metadataUrl, {}, token)
          .then(r => r.json() as Promise<DriveFileResponse>);
        if (file.description !== description || file.mimeType !== mimeType)
          throw new DriveConflictError('turno');
        if (mimeType !== 'application/json') {
          const stored = await this.readAttachmentMedia(this.parse(file), token);
          const hash = async (blob: Blob) =>
            new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
          const [localHash, storedHash] = await Promise.all([hash(media), hash(stored)]);
          if (localHash.some((byte, index) => byte !== storedHash[index]))
            throw new DriveConflictError('turno');
        }
      }
    }
    const saved = this.parse(file);
    await this.client.assertSession(token);
    if (owner !== undefined) {
      await storage.updateSessionDirectory<Appointment>(owner, 'appointmentsCache', cached =>
        cached ? [...cached.filter(item => item.id !== saved.id), saved] : null
      );
    }
    return saved;
  }

  async delete(id: string, revision: string): Promise<void> {
    const token = await this.client.getAccessToken();
    const owner = await this.client.cacheOwner();
    if (await this.client.isAlreadyTrashed(id, 'turno-v1')) {
      await this.client.assertSession(token);
      await storage.updateSessionDirectory<Appointment>(owner, 'appointmentsCache', cached =>
        cached ? cached.filter(item => item.id !== id) : null
      );
      return;
    }
    if (!revision || (await this.get(id)).revision !== revision)
      throw new DriveConflictError('turno');
    await this.client.assertSession(token);
    await this.client.request(
      this.client.url('https://www.googleapis.com/drive/v3/', `files/${encodeURIComponent(id)}`, {
        fields: 'id',
      }),
      this.client.jsonBody('PATCH', {
        trashed: true,
        appProperties: { misEstudios: 'turno-v1', deletedAt: new Date().toISOString() },
      }),
      token
    );
    await this.client.assertSession(token);
    await storage.updateSessionDirectory<Appointment>(owner, 'appointmentsCache', cached =>
      cached ? cached.filter(item => item.id !== id) : null
    );
  }

  private fileUrl(id: string, params: Record<string, string> = { fields: ENTRY_FIELDS }): string {
    return this.client.url(
      'https://www.googleapis.com/drive/v3/',
      `files/${encodeURIComponent(id)}`,
      params
    );
  }

  async get(id: string, expectedToken?: string): Promise<Appointment> {
    const file = await this.client
      .request(this.fileUrl(id), {}, expectedToken)
      .then(r => r.json() as Promise<DriveFileResponse>);
    return this.parse(file);
  }

  private async readAttachmentMedia(appointment: Appointment, token: string): Promise<Blob> {
    const { id } = appointment;
    const confirmRevision = async () => {
      if (!this.matchesSnapshot(appointment, await this.get(id, token)))
        throw new DriveConflictError('turno');
    };
    await confirmRevision();
    const response = await this.client.request(this.fileUrl(id, { alt: 'media' }), {}, token);
    const blob = await response.blob();
    await confirmRevision();
    await this.client.assertSession(token);
    return blob;
  }

  private async readAttachments(
    appointment: Appointment,
    attachments: AppointmentAttachment[],
    token: string
  ): Promise<File[]> {
    if (!appointment.attachments) return [await this.getPrescription(appointment, token)];
    const { default: JSZip } = await import('jszip');
    const media = await this.readAttachmentMedia(appointment, token);
    const archive = await JSZip.loadAsync(await media.arrayBuffer());
    const files: File[] = [];
    for (const attachment of attachments) {
      const entry = archive.file(appointmentAttachmentPath(attachment));
      if (!entry) throw new Error('El archivo no está disponible en el turno.');
      const blob = new Blob([await entry.async('arraybuffer')]);
      const mimeType = await validateDocument(blob);
      if (mimeType !== attachment.mimeType)
        throw new Error('El archivo de Drive no coincide con su formato guardado.');
      files.push(new File([blob], attachment.name, { type: mimeType }));
    }
    await this.client.assertSession(token);
    return files;
  }

  async getAttachment(appointment: Appointment, id: string): Promise<File> {
    const attachment = appointmentAttachments(appointment).find(item => item.id === id);
    if (!attachment) throw new Error('El archivo no está disponible en el turno.');
    const token = await this.client.getAccessToken();
    const [file] = await this.readAttachments(appointment, [attachment], token);
    return file!;
  }

  async getPrescription(appointment: Appointment, expectedToken?: string): Promise<File> {
    const { id, prescription } = appointment;
    if (!prescription) throw new Error('Este turno no tiene una receta adjunta.');
    const token = expectedToken ?? (await this.client.getAccessToken());
    const confirmRevision = async () => {
      const current = await this.get(id, token);
      if (
        !this.matchesSnapshot(appointment, current) ||
        current.prescription?.mimeType !== prescription.mimeType ||
        current.prescription.name !== prescription.name
      )
        throw new DriveConflictError('turno');
    };
    await confirmRevision();
    const response = await this.client.request(this.fileUrl(id, { alt: 'media' }), {}, token);
    const blob = await response.blob();
    const mimeType = await validateDocument(blob.slice(0, 8));
    if (mimeType !== prescription.mimeType)
      throw new Error('El archivo de Drive no coincide con el formato de la receta.');
    await confirmRevision();
    await this.client.assertSession(token);
    return new File([blob], prescription.name, { type: mimeType });
  }

  async listDeleted(): Promise<
    Array<{
      id: string;
      title: string;
      date: string;
      deletedAt: string;
      revision: string;
      recoverable: boolean;
    }>
  > {
    const token = await this.client.getAccessToken();
    const owner = await this.client.cacheOwner();
    const result: Array<{
      id: string;
      title: string;
      date: string;
      deletedAt: string;
      revision: string;
      recoverable: boolean;
    }> = [];
    if (!navigator.onLine) {
      const cached = await storage.readSessionDirectory<(typeof result)[number]>(
        owner,
        'deletedAppointmentsCache'
      );
      if (!cached)
        throw new Error(
          'Conectate para consultar los turnos eliminados antes de recuperarlos sin conexión.'
        );
      return cached.map(item => {
        return { ...item, recoverable: isRecoverable(item.deletedAt) };
      });
    }
    let pageToken = '';
    do {
      const response = await this.client
        .request(
          this.client.url('https://www.googleapis.com/drive/v3/', 'files', {
            q: `trashed = true and appProperties has { key='misEstudios' and value='turno-v1' }`,
            fields: `nextPageToken,files(${ENTRY_FIELDS})`,
            pageSize: '100',
            ...(pageToken ? { pageToken } : {}),
          }),
          {},
          token
        )
        .then(r => r.json() as Promise<DriveFileResponse>);
      for (const file of response.files ?? []) {
        if (!file.trashed || file.appProperties?.misEstudios !== 'turno-v1') continue;
        const appointment = this.parse({ ...file, trashed: false });
        const deletedAt = file.appProperties.deletedAt ?? '';
        result.push({
          id: appointment.id,
          title: `Turno: ${appointment.professional || 'Sin profesional'}`,
          date: appointment.date,
          revision: appointment.revision,
          deletedAt,
          recoverable: isRecoverable(deletedAt),
        });
      }
      pageToken = response.nextPageToken ?? '';
    } while (pageToken);
    await this.client.assertSession(token);
    await storage.writeSessionDirectory(owner, 'deletedAppointmentsCache', result);
    return result;
  }

  async restore(id: string, revision: string): Promise<Appointment> {
    return restoreDriveRecord({
      client: this.client,
      id,
      revision,
      marker: 'turno-v1',
      fields: ENTRY_FIELDS,
      invalidRevisionMessage: 'El turno no tiene una revisión válida.',
      expiredMessage: 'Este turno ya no está disponible para recuperación desde la aplicación.',
      conflictTarget: 'turno',
      activeCacheKey: 'appointmentsCache',
      deletedCacheKey: 'deletedAppointmentsCache',
      parse: file => this.parse(file),
    });
  }
}

const ENTRY_FIELDS =
  'id,description,version,modifiedTime,mimeType,trashed,appProperties,sha256Checksum';
