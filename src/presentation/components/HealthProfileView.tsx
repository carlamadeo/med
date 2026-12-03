import {useState} from 'preact/hooks';
import {driveAuth, driveProfileRepo, DriveConflictError} from '@data';
import {Outbox} from '@data/outbox';
import {ageFromBirthDate, BLOOD_TYPES, parseLineList} from '@domain/health-profile';
import type {HealthProfile, HealthProfileDraft, Medication} from '@domain/models';
import {isValidDate, todayLocal} from '@domain/utils';
import {healthProfile, isLocalDemo, visibleHealthProfile} from '../state/store';
import {enqueueOffline} from '../utils/enqueueOffline';
import {ClinicalSummaryDialog} from './ClinicalSummaryDialog';

const outbox = new Outbox();

let nextMedicationKey = 0;

interface MedicationRow extends Medication {
    _key: string;
}

function medicationRows(medications: readonly Medication[]): MedicationRow[] {
    const rows = medications.map(item => ({...item, _key: `profile-med-${++nextMedicationKey}`}));
    return rows.length ? rows : [{_key: `profile-med-${++nextMedicationKey}`, name: ''}];
}

function ProfileForm({profile, message, setMessage}: {
    profile: HealthProfile | null;
    message: string;
    setMessage: (message: string) => void;
}) {
    const [medications, setMedications] = useState(() => medicationRows(profile?.regularMedications ?? []));
    const [birthDate, setBirthDate] = useState(profile?.birthDate ?? '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const locked = Boolean(profile?.syncStatus);
    const age = ageFromBirthDate(isValidDate(birthDate) ? birthDate : undefined);

    function updateMedication(index: number, field: keyof Medication, value: string) {
        setMedications(current => current.map((item, i) => i === index ? {...item, [field]: value} : item));
    }

    function removeMedication(index: number) {
        setMedications(current => {
            const next = current.filter((_, i) => i !== index);
            return next.length ? next : medicationRows([]);
        });
    }

    async function save(form: HTMLFormElement) {
        const data = new FormData(form);
        const text = (name: string) => String(data.get(name) ?? '').trim();
        if (birthDate && (!isValidDate(birthDate) || birthDate > todayLocal())) {
            setError('Ingresá una fecha de nacimiento válida que no sea futura.');
            return;
        }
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
                .map(({name, frequency, instructions}) => ({
                    name: name.trim(),
                    frequency: frequency?.trim() || undefined,
                    instructions: instructions?.trim() || undefined,
                })),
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
                    revision: '1',
                };
                setMessage('Ficha guardada en esta sesión de prueba.');
                return;
            }
            token = await driveAuth.getAccessToken();
            const owner = driveAuth.cachedAccountId() ?? (navigator.onLine ? await driveAuth.getAccountId() : null);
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
                if (await driveAuth.getAccessToken() !== token) return;
                window.dispatchEvent(new Event('mis-estudios-outbox-changed'));
                setMessage('Ficha guardada en este dispositivo; queda pendiente de sincronización.');
                return;
            }
            if (await driveAuth.getAccessToken() !== token) throw new Error('La cuenta cambió. Volvé a intentar.');
            const saved = await driveProfileRepo.save(draft);
            if (await driveAuth.getAccessToken() !== token) return;
            healthProfile.value = saved;
            setMessage('Ficha médica guardada.');
        } catch (err) {
            if (token && await driveAuth.getAccessToken().catch(() => null) !== token) return;
            if (err instanceof DriveConflictError) {
                setError('Tu ficha cambió en Drive desde la última vez que la abriste. Actualizamos los datos; revisalos y volvé a guardar.');
                void driveProfileRepo.getProfile().then(async current => {
                    if (await driveAuth.getAccessToken() === token) healthProfile.value = current;
                }).catch(() => undefined);
            } else {
                setError(err instanceof Error ? err.message : 'No se pudo guardar la ficha médica.');
            }
        } finally {
            setBusy(false);
        }
    }

    return (
        <form className="health-profile-form" aria-labelledby="health-profile-title" onSubmit={(event: Event) => {
            event.preventDefault();
            void save(event.currentTarget as HTMLFormElement);
        }}>
            <fieldset disabled={busy || locked}>
                <legend>Datos personales</legend>
                <div className="health-profile-grid">
                    <label>Nombre completo
                        <input name="fullName" maxLength={120} autocomplete="name" defaultValue={profile?.fullName ?? ''}/>
                    </label>
                    <label>Fecha de nacimiento
                        <input name="birthDate" type="date" max={todayLocal()} value={birthDate}
                               onInput={event => setBirthDate(event.currentTarget.value)}/>
                        {age !== null && <small className="hint">{age} años</small>}
                    </label>
                    <label>Grupo sanguíneo
                        <span className="select-control">
                            <select name="bloodType" defaultValue={profile?.bloodType ?? ''}>
                                <option value="">Sin especificar</option>
                                {BLOOD_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                            </select>
                            <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                        </span>
                    </label>
                </div>
            </fieldset>

            <fieldset disabled={busy || locked}>
                <legend>Antecedentes</legend>
                <div className="health-profile-grid">
                    <label>Alergias
                        <textarea name="allergies" rows={3} defaultValue={profile?.allergies.join('\n') ?? ''}
                                  aria-describedby="profile-allergies-hint"/>
                        <small className="hint" id="profile-allergies-hint">Una por línea. Ej: Penicilina.</small>
                    </label>
                    <label>Condiciones crónicas
                        <textarea name="chronicConditions" rows={3}
                                  defaultValue={profile?.chronicConditions.join('\n') ?? ''}
                                  aria-describedby="profile-conditions-hint"/>
                        <small className="hint" id="profile-conditions-hint">Una por línea. Ej: Hipertensión.</small>
                    </label>
                </div>
            </fieldset>

            <fieldset disabled={busy || locked}>
                <legend>Medicación permanente</legend>
                {medications.map((medication, index) => (
                    <div key={medication._key} className="medication-row">
                        <input type="text" placeholder="Nombre del medicamento" aria-label="Nombre del medicamento"
                               value={medication.name}
                               onInput={event => updateMedication(index, 'name', event.currentTarget.value)}/>
                        <input type="text" placeholder="Frecuencia (ej: cada 12 h)"
                               aria-label="Frecuencia del medicamento" value={medication.frequency ?? ''}
                               onInput={event => updateMedication(index, 'frequency', event.currentTarget.value)}/>
                        <input type="text" placeholder="Dosis e indicaciones" aria-label="Dosis e indicaciones del medicamento"
                               value={medication.instructions ?? ''}
                               onInput={event => updateMedication(index, 'instructions', event.currentTarget.value)}/>
                        {(medications.length > 1 || medication.name) && (
                            <button type="button" className="icon-button episode-row-remove"
                                    aria-label="Quitar medicamento" onClick={() => removeMedication(index)}>
                                <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                            </button>
                        )}
                    </div>
                ))}
                <button type="button" className="button secondary button-sm"
                        onClick={() => setMedications(current => [...current, ...medicationRows([]).slice(0, 1)])}>
                    + Medicamento
                </button>
            </fieldset>

            <fieldset disabled={busy || locked}>
                <legend>Cobertura médica</legend>
                <div className="health-profile-grid">
                    <label>Obra social o prepaga
                        <input name="insuranceProvider" maxLength={120} defaultValue={profile?.insuranceProvider ?? ''}/>
                    </label>
                    <label>Plan
                        <input name="insurancePlan" maxLength={120} defaultValue={profile?.insurancePlan ?? ''}/>
                    </label>
                    <label>N.º de afiliado
                        <input name="insuranceMemberId" maxLength={80} inputMode="numeric"
                               defaultValue={profile?.insuranceMemberId ?? ''}/>
                    </label>
                </div>
            </fieldset>

            <fieldset disabled={busy || locked}>
                <legend>Contacto de emergencia</legend>
                <div className="health-profile-grid">
                    <label>Nombre
                        <input name="emergencyContactName" maxLength={120}
                               defaultValue={profile?.emergencyContactName ?? ''}/>
                    </label>
                    <label>Teléfono
                        <input name="emergencyContactPhone" type="tel" maxLength={60} autocomplete="tel"
                               defaultValue={profile?.emergencyContactPhone ?? ''}/>
                    </label>
                </div>
                <label className="consultation-private">Notas
                    <textarea name="notes" rows={3} maxLength={2000} defaultValue={profile?.notes ?? ''}/>
                </label>
            </fieldset>

            {locked && (
                <p className="offline-notice" role="status">
                    {profile?.syncStatus === 'conflict'
                        ? 'Tu ficha requiere revisión en Pendientes de sincronización antes de editarla.'
                        : 'Tu ficha tiene cambios pendientes de sincronización. Podrás editarla cuando termine.'}
                </p>
            )}
            {message && <p className="health-profile-message" role="status">{message}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="health-profile-actions">
                <button type="submit" className="button primary" disabled={busy || locked}>
                    {busy ? 'Guardando…' : 'Guardar ficha médica'}
                </button>
            </div>
        </form>
    );
}

export function HealthProfileView() {
    const [summaryOpen, setSummaryOpen] = useState(false);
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
                        Tus datos clave en un solo lugar: alergias, medicación, cobertura y contacto de emergencia.
                    </p>
                </div>
                <button type="button" className="button secondary" onClick={() => setSummaryOpen(true)}>
                    <svg className="icon" aria-hidden="true"><use href="#i-print"/></svg>
                    Imprimir resumen clínico
                </button>
            </div>
            <ProfileForm key={formKey} profile={profile} message={message} setMessage={setMessage}/>
            {summaryOpen && <ClinicalSummaryDialog onClose={() => setSummaryOpen(false)}/>}
        </section>
    );
}
