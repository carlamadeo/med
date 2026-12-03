import {createPortal} from 'preact/compat';
import {useEffect, useRef} from 'preact/hooks';
import {ageFromBirthDate, currentMedications} from '@domain/health-profile';
import {formatStudyDate, sortStudies} from '@domain/library';
import {todayLocal} from '@domain/utils';
import {
    visibleEpisodes,
    visibleHealthProfile,
    visibleOperations,
    visibleStudies,
} from '../state/store';
import {preferences} from '../state/preferencesStore';
import {useFocusTrap} from '../utils/focusTrap';

interface ClinicalSummaryDialogProps {
    onClose: () => void;
}

function ClinicalSummaryContent() {
    const profile = visibleHealthProfile.value;
    const medications = currentMedications(profile, visibleEpisodes.value);
    const operations = visibleOperations.value
        .filter(operation => operation.date)
        .toSorted((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    const studies = sortStudies(visibleStudies.value, 'date-desc').slice(0, 8);
    const age = ageFromBirthDate(profile?.birthDate);
    const insurance = [profile?.insuranceProvider, profile?.insurancePlan].filter(Boolean).join(' · ');

    return (
        <article className="clinical-summary" aria-label="Resumen clínico">
            <header className="clinical-summary-head">
                <h3>{profile?.fullName || 'Resumen clínico personal'}</h3>
                <p>Generado el {formatStudyDate(todayLocal())}</p>
            </header>
            <dl className="clinical-summary-facts">
                {age !== null && <div><dt>Edad</dt><dd>{age} años</dd></div>}
                {profile?.birthDate && <div><dt>Nacimiento</dt><dd>{formatStudyDate(profile.birthDate)}</dd></div>}
                {profile?.bloodType && <div><dt>Grupo sanguíneo</dt><dd>{profile.bloodType}</dd></div>}
                {insurance && <div><dt>Cobertura</dt><dd>{insurance}</dd></div>}
                {profile?.insuranceMemberId && <div><dt>Afiliado</dt><dd>{profile.insuranceMemberId}</dd></div>}
                {profile?.emergencyContactName && (
                    <div>
                        <dt>Contacto de emergencia</dt>
                        <dd>{profile.emergencyContactName}{profile.emergencyContactPhone ? ` · ${profile.emergencyContactPhone}` : ''}</dd>
                    </div>
                )}
            </dl>
            <section aria-label="Alergias">
                <h3>Alergias</h3>
                <p>{profile?.allergies.length ? profile.allergies.join(', ') : 'Sin alergias registradas.'}</p>
            </section>
            <section aria-label="Condiciones crónicas">
                <h3>Condiciones crónicas</h3>
                <p>{profile?.chronicConditions.length ? profile.chronicConditions.join(', ') : 'Sin condiciones registradas.'}</p>
            </section>
            <section aria-label="Medicación actual">
                <h3>Medicación actual</h3>
                {medications.length ? (
                    <ul>
                        {medications.map(medication => (
                            <li key={`${medication.source}-${medication.name}`}>
                                <strong>{medication.name}</strong>
                                {medication.frequency ? ` · ${medication.frequency}` : ''}
                                {medication.instructions ? ` · ${medication.instructions}` : ''}
                                {medication.source === 'episode' ? ` (por ${medication.illness || 'episodio en curso'})` : ''}
                            </li>
                        ))}
                    </ul>
                ) : <p>Sin medicación registrada.</p>}
            </section>
            <section aria-label="Antecedentes quirúrgicos">
                <h3>Antecedentes quirúrgicos</h3>
                {operations.length ? (
                    <ul>
                        {operations.map(operation => (
                            <li key={operation.id}>
                                <strong>{operation.name}</strong> · {formatStudyDate(operation.date ?? '')}
                                {operation.surgeon ? ` · ${operation.surgeon}` : ''}
                            </li>
                        ))}
                    </ul>
                ) : <p>Sin operaciones registradas.</p>}
            </section>
            <section aria-label="Últimos estudios">
                <h3>Últimos estudios</h3>
                {studies.length ? (
                    <ul>
                        {studies.map(study => (
                            <li key={study.id}>
                                <strong>{study.title}</strong> · {formatStudyDate(study.date)}
                                {study.doctor ? ` · ${study.doctor}` : ''}
                            </li>
                        ))}
                    </ul>
                ) : <p>Sin estudios registrados.</p>}
            </section>
            {!preferences.value.consultationMode && profile?.notes && (
                <section aria-label="Notas">
                    <h3>Notas</h3>
                    <p>{profile.notes}</p>
                </section>
            )}
        </article>
    );
}

export function ClinicalSummaryDialog({onClose}: ClinicalSummaryDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useFocusTrap(dialog);

    useEffect(() => {
        const element = dialog.current;
        const trigger = document.activeElement;
        element?.showModal();
        return () => {
            element?.close();
            if (trigger instanceof HTMLElement) trigger.focus();
        };
    }, []);

    return <>
        <dialog ref={dialog} className="dialog clinical-summary-dialog" aria-labelledby="clinical-summary-title"
                onCancel={event => {
                    event.preventDefault();
                    onClose();
                }}>
            <div className="dialog-heading">
                <div>
                    <p className="eyebrow">Ficha médica</p>
                    <h2 id="clinical-summary-title">Resumen clínico para imprimir</h2>
                    <p>Tus datos clave para llevar a la consulta.</p>
                </div>
                <button type="button" className="icon-button" aria-label="Cerrar" onClick={onClose}>
                    <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                </button>
            </div>
            <ClinicalSummaryContent/>
            <div className="dialog-actions">
                <button type="button" className="button secondary" onClick={onClose}>Cancelar</button>
                <button type="button" className="button primary" onClick={() => window.print()}>
                    <svg className="icon" aria-hidden="true"><use href="#i-print"/></svg>
                    Imprimir
                </button>
            </div>
        </dialog>
        {createPortal(<div className="clinical-summary-print-output"><ClinicalSummaryContent/></div>, document.body)}
    </>;
}
