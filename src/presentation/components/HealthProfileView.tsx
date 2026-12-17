import { useState } from 'preact/hooks';
import { driveAuth, driveProfileRepo, DriveConflictError } from '@data';
import { Outbox } from '@data/outbox';
import { ageFromBirthDate, BLOOD_TYPES, parseLineList } from '@domain/health-profile';
import { cleanPreventiveChecks, preventiveStatus } from '@domain/health-tracking';
import { COMMON_SPECIALTIES, formatStudyDate, studyTypeNames } from '@domain/library';
import type {
  HealthProfile,
  HealthProfileDraft,
  Medication,
  PreventiveCheck,
} from '@domain/models';
import { isValidDate, todayLocal } from '@domain/utils';
import { healthProfile, isLocalDemo, visibleHealthProfile, visibleStudies } from '../state/store';
import { enqueueOffline } from '../utils/enqueueOffline';
import { ClinicalSummaryDialog } from './ClinicalSummaryDialog';

const outbox = new Outbox();

let nextMedicationKey = 0;

interface MedicationRow extends Medication {
  _key: string;
}

interface PreventiveRow {
  id: string;
  name: string;
  type: string;
  specialty: string;
  intervalMonths: string;
}

function medicationRows(medications: readonly Medication[]): MedicationRow[] {
  const rows = medications.map(item => ({ ...item, _key: `profile-med-${++nextMedicationKey}` }));
  return rows.length ? rows : [{ _key: `profile-med-${++nextMedicationKey}`, name: '' }];
}

function preventiveRows(checks: readonly PreventiveCheck[] | undefined): PreventiveRow[] {
  return (checks ?? []).map(item => ({
    id: item.id,
    name: item.name,
    type: item.type ?? '',
    specialty: item.specialty ?? '',
    intervalMonths: String(item.intervalMonths),
  }));
}

const preventiveLabels = {
  current: 'Al día',
  upcoming: 'Próximo',
  overdue: 'Vencido',
  unrecorded: 'Sin registros',
} as const;

const preventiveTones = {
  current: 'success',
  upcoming: 'warning',
  overdue: 'danger',
  unrecorded: 'neutral',
} as const;

function ProfileForm({
  profile,
  message,
  setMessage,
  onSaved,
  onCancel,
}: {
  profile: HealthProfile | null;
  message: string;
  onSaved: () => void;
  onCancel: () => void;
  setMessage: (message: string) => void;
}) {
  const [medications, setMedications] = useState(() =>
    medicationRows(profile?.regularMedications ?? [])
  );
  const [preventives, setPreventives] = useState(() => preventiveRows(profile?.preventiveChecks));
  const [birthDate, setBirthDate] = useState(profile?.birthDate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = Boolean(profile?.syncStatus);
  const age = ageFromBirthDate(isValidDate(birthDate) ? birthDate : undefined);
  const currentStudies = visibleStudies.value;
  const knownTypes = studyTypeNames([], currentStudies);

  function updateMedication(index: number, field: keyof Medication, value: string) {
    setMedications(current =>
      current.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    );
  }

  function removeMedication(index: number) {
    setMedications(current => {
      const next = current.filter((_, i) => i !== index);
      return next.length ? next : medicationRows([]);
    });
  }

  function updatePreventive(index: number, field: keyof PreventiveRow, value: string) {
    setPreventives(current =>
      current.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    );
  }

  function addPreventive() {
    setPreventives(current => [
      ...current,
      {
        id: `check-${Date.now()}-${current.length + 1}`,
        name: '',
        type: '',
        specialty: '',
        intervalMonths: '12',
      },
    ]);
  }

  function removePreventive(index: number) {
    setPreventives(current => current.filter((_, i) => i !== index));
  }

  async function save(form: HTMLFormElement) {
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    if (birthDate && (!isValidDate(birthDate) || birthDate > todayLocal())) {
      setError('Ingresá una fecha de nacimiento válida que no sea futura.');
      return;
    }
    const activePreventives = preventives.filter(
      row => row.name.trim() || row.type.trim() || row.specialty.trim()
    );
    for (const row of activePreventives) {
      const months = Number(row.intervalMonths);
      if (!row.name.trim()) {
        setError('Indicá un nombre para cada control preventivo.');
        return;
      }
      if (!row.type.trim() && !row.specialty.trim()) {
        setError(`Indicá el tipo de estudio o la especialidad para «${row.name.trim()}».`);
        return;
      }
      if (!Number.isInteger(months) || months < 1 || months > 120) {
        setError(`La frecuencia de «${row.name.trim()}» debe ser entre 1 y 120 meses.`);
        return;
      }
    }
    const cleanedPreventives = cleanPreventiveChecks(
      activePreventives.map(row => ({
        id: row.id,
        name: row.name.trim(),
        type: row.type.trim() || undefined,
        specialty: row.specialty.trim() || undefined,
        intervalMonths: Number(row.intervalMonths),
      }))
    );
    const stored = healthProfile.value;
    const draft: HealthProfileDraft = {
      id: stored?.id,
      revision: stored?.revision,
      fullName: text('fullName') || undefined,
      birthDate: birthDate || undefined,
      bloodType: text('bloodType') || undefined,
      allergies: parseLineList(text('allergies')),
      chronicConditions: parseLineList(text('chronicConditions')),
      regularMedications: medications
        .filter(item => item.name.trim())
        .map(({ name, frequency, instructions }) => ({
          name: name.trim(),
          frequency: frequency?.trim() || undefined,
          instructions: instructions?.trim() || undefined,
        })),
      preventiveChecks: cleanedPreventives,
      insuranceProvider: text('insuranceProvider') || undefined,
      insurancePlan: text('insurancePlan') || undefined,
      insuranceMemberId: text('insuranceMemberId') || undefined,
      emergencyContactName: text('emergencyContactName') || undefined,
      emergencyContactPhone: text('emergencyContactPhone') || undefined,
      notes: text('notes') || undefined,
    };
    setBusy(true);
    setError('');
    setMessage('');
    let token: string | undefined;
    try {
      if (isLocalDemo.value || !driveAuth.configured) {
        healthProfile.value = {
          ...draft,
          id: stored?.id ?? 'demo-profile',
          allergies: draft.allergies,
          chronicConditions: draft.chronicConditions,
          regularMedications: draft.regularMedications,
          preventiveChecks: cleanedPreventives,
          revision: '1',
        };
        setMessage('Ficha guardada en esta sesión de prueba.');
        onSaved();
        return;
      }
      token = await driveAuth.getAccessToken();
      const owner =
        driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
      if (!owner) {
        setError('Conectate primero para verificar tu cuenta.');
        return;
      }
      if ((await outbox.list(owner)).some(entry => entry.kind === 'profile-save')) {
        setError('Tu ficha médica ya tiene un cambio pendiente de sincronización.');
        return;
      }
      if (!navigator.onLine) {
        if (!navigator.locks) {
          setError('Este navegador no admite la sincronización segura sin conexión.');
          return;
        }
        await enqueueOffline(owner, () => outbox.enqueueProfileSave(owner, draft), token);
        if ((await driveAuth.getAccessToken()) !== token) return;
        window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
        setMessage('Ficha guardada en este dispositivo; queda pendiente de sincronización.');
        onSaved();
        return;
      }
      if ((await driveAuth.getAccessToken()) !== token)
        throw new Error('La cuenta cambió. Volvé a intentar.');
      const saved = await driveProfileRepo.save(draft);
      if ((await driveAuth.getAccessToken()) !== token) return;
      healthProfile.value = saved;
      setMessage('Ficha médica guardada.');
      onSaved();
    } catch (err) {
      if (token && (await driveAuth.getAccessToken().catch(() => null)) !== token) return;
      if (err instanceof DriveConflictError) {
        setError(
          'Tu ficha cambió en Drive desde la última vez que la abriste. Actualizamos los datos; revisalos y volvé a guardar.'
        );
        void driveProfileRepo
          .getProfile()
          .then(async current => {
            if ((await driveAuth.getAccessToken()) === token) healthProfile.value = current;
          })
          .catch(() => undefined);
      } else {
        setError(err instanceof Error ? err.message : 'No se pudo guardar la ficha médica.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="health-profile-form"
      aria-labelledby="health-profile-title"
      onSubmit={(event: Event) => {
        event.preventDefault();
        void save(event.currentTarget as HTMLFormElement);
      }}
    >
      <fieldset disabled={busy || locked}>
        <legend>Datos personales</legend>
        <div className="health-profile-grid">
          <label>
            Nombre completo
            <input
              name="fullName"
              maxLength={120}
              autocomplete="name"
              defaultValue={profile?.fullName ?? ''}
            />
          </label>
          <label>
            Fecha de nacimiento
            <input
              name="birthDate"
              type="date"
              max={todayLocal()}
              value={birthDate}
              onInput={event => setBirthDate(event.currentTarget.value)}
            />
            {age !== null && <small className="hint">{age} años</small>}
          </label>
          <label>
            Grupo sanguíneo
            <span className="select-control">
              <select name="bloodType" defaultValue={profile?.bloodType ?? ''}>
                <option value="">Sin especificar</option>
                {BLOOD_TYPES.map(type => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
              <svg className="icon" aria-hidden="true">
                <use href="#i-chevron-down" />
              </svg>
            </span>
          </label>
        </div>
      </fieldset>

      <fieldset disabled={busy || locked}>
        <legend>Antecedentes</legend>
        <div className="health-profile-grid">
          <label>
            Alergias
            <textarea
              name="allergies"
              rows={3}
              defaultValue={profile?.allergies.join('\n') ?? ''}
              aria-describedby="profile-allergies-hint"
            />
            <small className="hint" id="profile-allergies-hint">
              Una por línea. Ej: Penicilina.
            </small>
          </label>
          <label>
            Condiciones crónicas
            <textarea
              name="chronicConditions"
              rows={3}
              defaultValue={profile?.chronicConditions.join('\n') ?? ''}
              aria-describedby="profile-conditions-hint"
            />
            <small className="hint" id="profile-conditions-hint">
              Una por línea. Ej: Hipertensión.
            </small>
          </label>
        </div>
      </fieldset>

      <fieldset disabled={busy || locked}>
        <legend>Medicación permanente</legend>
        {medications.map((medication, index) => (
          <div key={medication._key} className="medication-row">
            <input
              type="text"
              placeholder="Nombre del medicamento"
              aria-label="Nombre del medicamento"
              value={medication.name}
              onInput={event => updateMedication(index, 'name', event.currentTarget.value)}
            />
            <input
              type="text"
              placeholder="Frecuencia (ej: cada 12 h)"
              aria-label="Frecuencia del medicamento"
              value={medication.frequency ?? ''}
              onInput={event => updateMedication(index, 'frequency', event.currentTarget.value)}
            />
            <input
              type="text"
              placeholder="Dosis e indicaciones"
              aria-label="Dosis e indicaciones del medicamento"
              value={medication.instructions ?? ''}
              onInput={event => updateMedication(index, 'instructions', event.currentTarget.value)}
            />
            {(medications.length > 1 || medication.name) && (
              <button
                type="button"
                className="icon-button episode-row-remove"
                aria-label="Quitar medicamento"
                onClick={() => removeMedication(index)}
              >
                <svg className="icon" aria-hidden="true">
                  <use href="#i-close" />
                </svg>
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="button secondary button-sm"
          onClick={() => setMedications(current => [...current, ...medicationRows([]).slice(0, 1)])}
        >
          + Medicamento
        </button>
      </fieldset>

      <fieldset disabled={busy || locked}>
        <legend>Controles preventivos periódicos</legend>
        <p className="hint">
          Configurá chequeos periódicos para calcular si están al día según tus estudios.
        </p>
        <datalist id="preventive-type-options">
          {knownTypes.map(type => (
            <option key={type} value={type} />
          ))}
        </datalist>
        <datalist id="preventive-specialty-options">
          {COMMON_SPECIALTIES.map(specialty => (
            <option key={specialty} value={specialty} />
          ))}
        </datalist>
        {preventives.map((check, index) => {
          const months = Number(check.intervalMonths);
          const previewState =
            check.name.trim() &&
            (check.type.trim() || check.specialty.trim()) &&
            Number.isInteger(months) &&
            months >= 1
              ? preventiveStatus(
                  {
                    id: check.id,
                    name: check.name.trim(),
                    type: check.type.trim() || undefined,
                    specialty: check.specialty.trim() || undefined,
                    intervalMonths: months,
                  },
                  currentStudies
                )
              : null;
          return (
            <div key={check.id} className="preventive-row">
              <input
                type="text"
                placeholder="Nombre (ej: Control anual)"
                aria-label="Nombre del control preventivo"
                value={check.name}
                onInput={event => updatePreventive(index, 'name', event.currentTarget.value)}
              />
              <input
                type="text"
                list="preventive-type-options"
                placeholder="Tipo de estudio (opcional)"
                aria-label="Tipo de estudio del control"
                value={check.type}
                onInput={event => updatePreventive(index, 'type', event.currentTarget.value)}
              />
              <input
                type="text"
                list="preventive-specialty-options"
                placeholder="Especialidad (opcional)"
                aria-label="Especialidad del control"
                value={check.specialty}
                onInput={event => updatePreventive(index, 'specialty', event.currentTarget.value)}
              />
              <label className="preventive-interval">
                <span className="sr-only">Frecuencia en meses</span>
                <input
                  type="number"
                  min="1"
                  max="120"
                  step="1"
                  aria-label="Frecuencia en meses"
                  value={check.intervalMonths}
                  onInput={event =>
                    updatePreventive(index, 'intervalMonths', event.currentTarget.value)
                  }
                />
                <span>meses</span>
              </label>
              <button
                type="button"
                className="icon-button episode-row-remove"
                aria-label={`Quitar control ${check.name || index + 1}`}
                onClick={() => removePreventive(index)}
              >
                <svg className="icon" aria-hidden="true">
                  <use href="#i-close" />
                </svg>
              </button>
              {previewState && (
                <div className="preventive-status">
                  <span className="status-pill" data-tone={preventiveTones[previewState.status]}>
                    {preventiveLabels[previewState.status]}
                  </span>
                  {previewState.lastDate && previewState.dueDate && (
                    <small className="hint">
                      Último: {formatStudyDate(previewState.lastDate)} · Próximo:{' '}
                      {formatStudyDate(previewState.dueDate)}
                    </small>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <button type="button" className="button secondary button-sm" onClick={addPreventive}>
          + Control preventivo
        </button>
      </fieldset>

      <fieldset disabled={busy || locked}>
        <legend>Cobertura médica</legend>
        <div className="health-profile-grid">
          <label>
            Obra social o prepaga
            <input
              name="insuranceProvider"
              maxLength={120}
              defaultValue={profile?.insuranceProvider ?? ''}
            />
          </label>
          <label>
            Plan
            <input
              name="insurancePlan"
              maxLength={120}
              defaultValue={profile?.insurancePlan ?? ''}
            />
          </label>
          <label>
            N.º de afiliado
            <input
              name="insuranceMemberId"
              maxLength={80}
              inputMode="numeric"
              defaultValue={profile?.insuranceMemberId ?? ''}
            />
          </label>
        </div>
      </fieldset>

      <fieldset disabled={busy || locked}>
        <legend>Contacto de emergencia</legend>
        <div className="health-profile-grid">
          <label>
            Nombre
            <input
              name="emergencyContactName"
              maxLength={120}
              defaultValue={profile?.emergencyContactName ?? ''}
            />
          </label>
          <label>
            Teléfono
            <input
              name="emergencyContactPhone"
              type="tel"
              maxLength={60}
              autocomplete="tel"
              defaultValue={profile?.emergencyContactPhone ?? ''}
            />
          </label>
        </div>
        <label className="consultation-private">
          Notas
          <textarea name="notes" rows={3} maxLength={2000} defaultValue={profile?.notes ?? ''} />
        </label>
      </fieldset>

      {locked && (
        <p className="offline-notice" role="status">
          {profile?.syncStatus === 'conflict'
            ? 'Tu ficha requiere revisión en Pendientes de sincronización antes de editarla.'
            : 'Tu ficha tiene cambios pendientes de sincronización. Podrás editarla cuando termine.'}
        </p>
      )}
      {message && (
        <p className="health-profile-message" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="health-profile-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="button primary" disabled={busy || locked}>
          {busy ? 'Guardando…' : 'Guardar ficha médica'}
        </button>
      </div>
    </form>
  );
}

function ProfileReadView({ profile }: { profile: HealthProfile | null }) {
  const age = ageFromBirthDate(profile?.birthDate);
  const checks = profile?.preventiveChecks ?? [];
  const fields: [string, string | undefined][] = [
    ['Nombre completo', profile?.fullName],
    [
      'Fecha de nacimiento',
      profile?.birthDate
        ? formatStudyDate(profile.birthDate) + (age !== null ? ` · ${age} años` : '')
        : undefined,
    ],
    ['Grupo sanguíneo', profile?.bloodType],
  ];
  const values = (items: [string, string | undefined][]) => (
    <dl className="profile-read-fields">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || 'Sin registrar'}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="profile-read">
      <section>
        <h3>Datos personales</h3>
        {values(fields)}
      </section>
      <section>
        <h3>Antecedentes</h3>
        {values([
          ['Alergias', profile?.allergies.join(', ')],
          ['Condiciones crónicas', profile?.chronicConditions.join(', ')],
        ])}
      </section>
      <section>
        <h3>Medicación permanente</h3>
        {profile?.regularMedications.length ? (
          <ul>
            {profile.regularMedications.map((med, index) => (
              <li key={index}>
                {[med.name, med.frequency, med.instructions].filter(Boolean).join(' · ')}
              </li>
            ))}
          </ul>
        ) : (
          <p>Sin registrar</p>
        )}
      </section>
      <section className="profile-read-wide">
        <h3>Controles preventivos periódicos</h3>
        {checks.length ? (
          <ul>
            {checks.map(check => {
              const status = preventiveStatus(check, visibleStudies.value);
              return (
                <li key={check.id}>
                  {[
                    check.name,
                    check.type,
                    check.specialty,
                    `Cada ${check.intervalMonths} meses`,
                    preventiveLabels[status.status],
                    status.lastDate ? `Último: ${formatStudyDate(status.lastDate)}` : undefined,
                    status.dueDate ? `Próximo: ${formatStudyDate(status.dueDate)}` : undefined,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>Sin registrar</p>
        )}
      </section>
      <section>
        <h3>Cobertura médica</h3>
        {values([
          ['Obra social o prepaga', profile?.insuranceProvider],
          ['Plan', profile?.insurancePlan],
          ['N.º de afiliado', profile?.insuranceMemberId],
        ])}
      </section>
      <section>
        <h3>Contacto de emergencia</h3>
        {values([
          ['Nombre', profile?.emergencyContactName],
          ['Teléfono', profile?.emergencyContactPhone],
          ['Notas', profile?.notes],
        ])}
      </section>
    </div>
  );
}

export function HealthProfileView() {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
  const profile = visibleHealthProfile.value;
  const formKey = `${profile?.id ?? 'new'}:${profile?.revision ?? ''}:${profile?.syncStatus ?? ''}`;

  return (
    <section className="health-profile" aria-labelledby="health-profile-title">
      <div className="health-profile-head">
        <div>
          <p className="eyebrow">Mi archivo</p>
          <h2 id="health-profile-title">Ficha médica</h2>
          <p className="health-profile-desc">
            Tus datos clave en un solo lugar: alergias, medicación, cobertura y contacto de
            emergencia.
          </p>
        </div>
        <div className="health-profile-actions">
          {!editing && (
            <button
              type="button"
              className="button primary"
              disabled={Boolean(profile?.syncStatus)}
              onClick={() => {
                setMessage('');
                setEditing(true);
              }}
            >
              Editar ficha médica
            </button>
          )}
          <button type="button" className="button secondary" onClick={() => setSummaryOpen(true)}>
            <svg className="icon" aria-hidden="true">
              <use href="#i-print" />
            </svg>
            Imprimir resumen clínico
          </button>
        </div>
      </div>
      {editing ? (
        <ProfileForm
          key={formKey}
          profile={profile}
          message={message}
          setMessage={setMessage}
          onSaved={() => setEditing(false)}
          onCancel={() => {
            setEditing(false);
            setMessage('');
          }}
        />
      ) : (
        <>
          {message && <p role="status">{message}</p>}
          {profile?.syncStatus && (
            <p role="status" className="offline-notice">
              Ficha pendiente de sincronización.
            </p>
          )}
          <ProfileReadView profile={profile} />
        </>
      )}
      {summaryOpen && <ClinicalSummaryDialog onClose={() => setSummaryOpen(false)} />}
    </section>
  );
}
