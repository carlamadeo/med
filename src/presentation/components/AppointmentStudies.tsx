import { useRef, useState } from 'preact/hooks';
import {
  APPOINTMENT_ATTACHMENT_CATEGORIES,
  appointmentAttachments,
  consultationStudyIdsForAppointment,
} from '@domain/appointments';
import {
  filterStudiesByQuery,
  formatStudyDate,
  hasStudyAttachment,
  reportUrl,
} from '@domain/library';
import type { Appointment, Study } from '@domain/models';
import { isLocalDemo, isSourceUnavailable, offline, pendingChanges, studies } from '../state/store';
import {
  ConsultationPackageDialog,
  type ConsultationSource,
  type ConsultationStudyRole,
} from './ConsultationPackageDialog';

interface AppointmentStudyPickerProps {
  studyIds?: readonly string[];
  lockedStudyIds?: readonly string[];
  legend?: string;
  searchLabel?: string;
  fieldName?: string;
  lockedLabel?: string;
  disabled?: boolean;
}

export function AppointmentStudyPicker({
  studyIds = [],
  lockedStudyIds = [],
  legend = 'Estudios previos (para llevar)',
  searchLabel = 'Buscar estudios para el turno',
  fieldName = 'studyId',
  lockedLabel = 'Vinculado desde orden',
  disabled,
}: AppointmentStudyPickerProps) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(30);
  const locked = new Set(lockedStudyIds);
  const [selected, setSelected] = useState(() => new Set(studyIds.filter(id => !locked.has(id))));
  const available = studies.value.toSorted(
    (a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'es-AR')
  );
  const byId = new Set(available.map(study => study.id));
  const missing = [...selected].filter(id => !byId.has(id));
  const matches = filterStudiesByQuery(available, query);
  const visible = matches.slice(0, limit);
  const visibleIds = new Set(visible.map(study => study.id));
  const hidden = [...selected].filter(id => byId.has(id) && !visibleIds.has(id));
  const selectedCount = new Set([...selected, ...locked]).size;
  const toggle = (id: string, checked: boolean) =>
    setSelected(previous => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <fieldset className="appointment-study-picker" disabled={disabled}>
      <legend>{legend}</legend>
      {available.length > 0 && (
        <label className="field">
          <span>{searchLabel}</span>
          <input
            type="search"
            value={query}
            onInput={event => {
              setQuery(event.currentTarget.value);
              setLimit(30);
            }}
          />
        </label>
      )}
      {hidden.map(id => (
        <input key={id} type="hidden" name={fieldName} value={id} />
      ))}
      {available.length || missing.length ? (
        <div className="appointment-study-options">
          {visible.map(study =>
            locked.has(study.id) ? (
              <label key={study.id}>
                <input type="checkbox" checked disabled />
                <span>
                  {formatStudyDate(study.date)} · {study.title}{' '}
                  <small className="appointment-study-locked">({lockedLabel})</small>
                </span>
              </label>
            ) : (
              <label key={study.id}>
                <input
                  type="checkbox"
                  name={fieldName}
                  value={study.id}
                  checked={selected.has(study.id)}
                  onChange={event => toggle(study.id, event.currentTarget.checked)}
                />
                <span>
                  {formatStudyDate(study.date)} · {study.title}
                </span>
              </label>
            )
          )}
          {missing.map(id => (
            <label key={id}>
              <input
                type="checkbox"
                name={fieldName}
                value={id}
                checked
                onChange={event => toggle(id, event.currentTarget.checked)}
              />
              <span>Estudio no disponible</span>
            </label>
          ))}
        </div>
      ) : (
        <p className="appointment-note">Todavía no hay estudios para elegir.</p>
      )}
      {available.length > 0 && (
        <p className="appointment-note" role="status">
          {selectedCount} {selectedCount === 1 ? 'seleccionado' : 'seleccionados'}
          {matches.length === 0 ? ' · Sin coincidencias' : ''}
        </p>
      )}
      {matches.length > visible.length && (
        <button type="button" className="button secondary" onClick={() => setLimit(limit + 30)}>
          Mostrar más estudios
        </button>
      )}
    </fieldset>
  );
}

export function PrepareAppointment({
  studyIds,
  appointment,
}: {
  studyIds?: readonly string[];
  appointment?: Appointment;
}) {
  const [preparing, setPreparing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const actionTitle = 'Documentos';
  const turnAttachments =
    appointment && !appointment.syncStatus ? appointmentAttachments(appointment) : [];
  const previousStudyIds = studyIds ?? [];
  const consultationStudyIds = appointment
    ? consultationStudyIdsForAppointment(appointment, studies.value)
    : [];
  if (
    (!previousStudyIds.length && !consultationStudyIds.length && !turnAttachments.length) ||
    isLocalDemo.value
  ) {
    return null;
  }

  const sources: ConsultationSource[] = [];
  if (!offline.value) {
    const byId = new Map(studies.value.map(study => [study.id, study]));
    const pending = pendingChanges.value;
    const changedAttachments = new Set(
      pending
        .filter(entry => entry.kind === 'delete' || entry.attachment || entry.draft?.removeReport)
        .map(entry => entry.studyId)
    );
    const deletedStudies = new Set(
      pending.filter(entry => entry.kind === 'delete').map(entry => entry.studyId)
    );
    const changedViewers = new Set(
      pending
        .filter(
          entry =>
            entry.kind === 'save' &&
            entry.studyId &&
            entry.draft &&
            entry.draft.viewer !== byId.get(entry.studyId)?.viewer
        )
        .map(entry => entry.studyId)
    );

    function collectStudySources(
      ids: readonly string[],
      role: ConsultationStudyRole
    ): ConsultationSource[] {
      const attachments = new Map<string, ConsultationSource>();
      const viewers = new Map<string, ConsultationSource>();

      function addAttachment(study: Study) {
        if (
          changedAttachments.has(study.id) ||
          !hasStudyAttachment(study) ||
          isSourceUnavailable(study.driveFileId)
        )
          return;
        const key = `${role}:attachment:${study.driveFileId}`;
        if (!attachments.has(key)) {
          attachments.set(key, {
            key,
            kind: 'attachment',
            role,
            study,
            title: study.title,
            href: reportUrl(study.driveFileId),
          });
        }
      }

      for (const id of ids) {
        const study = byId.get(id);
        if (!study || deletedStudies.has(id)) continue;
        addAttachment(study);

        if (study.viewer && !changedViewers.has(id) && !isSourceUnavailable(study.viewer)) {
          const key = `${role}:viewer:${study.viewer}`;
          if (!viewers.has(key)) {
            viewers.set(key, {
              key,
              kind: 'viewer',
              role,
              study,
              title: study.title,
              href: study.viewer,
            });
          }
        }
      }

      return [...attachments.values(), ...viewers.values()];
    }

    const previousSources = collectStudySources(previousStudyIds, 'previous');
    const consultationSources = collectStudySources(consultationStudyIds, 'consultation');

    const turnSources: ConsultationSource[] =
      appointment && !appointment.syncStatus
        ? turnAttachments.map(att => ({
            key: `appointment-attachment:${appointment.id}:${att.id}`,
            kind: 'appointment-attachment',
            appointment,
            attachment: att,
            title: `${APPOINTMENT_ATTACHMENT_CATEGORIES[att.category]} · ${att.name}`,
          }))
        : [];

    sources.push(...previousSources, ...consultationSources, ...turnSources);
  }

  return (
    <>
      {sources.length > 0 && (
        <button
          type="button"
          ref={trigger}
          className="button ghost button-sm appointment-prepare"
          aria-haspopup="dialog"
          onClick={() => setPreparing(true)}
        >
          {actionTitle}
        </button>
      )}
      {preparing && (
        <ConsultationPackageDialog
          sources={sources}
          title={actionTitle}
          returnFocus={trigger.current}
          onClose={() => setPreparing(false)}
        />
      )}
    </>
  );
}
