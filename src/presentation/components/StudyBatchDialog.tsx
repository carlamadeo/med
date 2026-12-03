import {useEffect, useRef, useState} from 'preact/hooks';
import {
    COMMON_SPECIALTIES, doctorNames, portalNames, specialtyNames, studyTypeNames,
} from '@domain/library';
import type {Study} from '@domain/models';
import {getStudyTypes} from '@data/study-types';
import {portals, visibleDoctors, visibleOperations, visibleStudies} from '../state/store';
import {useFocusTrap, useModalDialog} from '../utils/focusTrap';
import {editStudyBatch, type StudyBatchChanges} from '../utils/studyBatch';
import {AutocompleteTextField} from './AutocompleteTextField';
import {MultiSelectCombobox} from './MultiSelectCombobox';

const fields = {
    portal: 'Institución',
    doctor: 'Profesional',
    specialty: 'Especialidad',
    types: 'Tipos de estudio',
    operationId: 'Operación',
} as const;

type Field = keyof typeof fields;

interface StudyBatchDialogProps {
    selected: Study[];
    onClose: () => void;
    onSaved: (savedIds: string[], message: string) => void;
}

export function StudyBatchDialog({selected, onClose, onSaved}: StudyBatchDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [field, setField] = useState<Field>('portal');
    const [value, setValue] = useState('');
    const [catalogTypes, setCatalogTypes] = useState<string[]>([]);
    const [types, setTypes] = useState<string[]>([]);
    const [failedIds, setFailedIds] = useState<string[] | null>(null);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const items = failedIds ? selected.filter(study => failedIds.includes(study.id)) : selected;

    useFocusTrap(dialog);
    useModalDialog(dialog, true);

    useEffect(() => {
        if (field !== 'types') return;
        let current = true;
        void getStudyTypes().then(values => {
            if (current) setCatalogTypes(values);
        }).catch(() => {});
        return () => { current = false; };
    }, [field]);

    async function save() {
        if (busy || !items.length || (field === 'types' && !types.length)) return;
        const changes: StudyBatchChanges = field === 'types' ? {types} : {[field]: value.trim()};
        setBusy(true);
        setMessage('');
        try {
            const result = await editStudyBatch(items, changes);
            const failed = new Set(result.failures.map(failure => failure.study.id));
            const success = items.filter(study => !failed.has(study.id)).map(study => study.id);
            const summary = result.queued
                ? `${result.changed} cambios pendientes de sincronización.`
                : `${result.changed} ${result.changed === 1 ? 'estudio actualizado' : 'estudios actualizados'}.`;
            onSaved(success, summary);
            if (result.failures.length) {
                setFailedIds([...failed]);
                const first = result.failures[0]!;
                setMessage(`${summary} ${result.failures.length} sin cambiar. ${first.study.title}: ${first.message}`);
            } else {
                onClose();
            }
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'No se pudieron actualizar los estudios.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <dialog ref={dialog} className="dialog study-batch-dialog" aria-labelledby="study-batch-title"
                onCancel={event => {
                    event.preventDefault();
                    if (!busy) onClose();
                }}>
            <form onSubmit={event => {
                event.preventDefault();
                void save();
            }}>
                <div className="dialog-heading">
                    <div>
                        <h2 id="study-batch-title">Editar seleccionados</h2>
                        <p>Aplicá el mismo cambio a {items.length} {items.length === 1 ? 'estudio' : 'estudios'}.</p>
                    </div>
                    <button className="icon-button" type="button" aria-label="Cerrar" disabled={busy} onClick={onClose}>
                        <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                    </button>
                </div>
                <fieldset disabled={busy}>
                    <label className="field">Campo para editar
                        <span className="select-control">
                            <select value={field} onChange={event => {
                                setField(event.currentTarget.value as Field);
                                setValue('');
                                setTypes([]);
                            }}>
                                {Object.entries(fields).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                            </select>
                            <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                        </span>
                    </label>
                    {field === 'types' ? (
                        <MultiSelectCombobox options={studyTypeNames(catalogTypes, visibleStudies.value)} value={types}
                                             onChange={setTypes} label="Reemplazar tipos" allowCreate required/>
                    ) : field === 'operationId' ? (
                        <label className="field">Operación
                            <span className="select-control">
                                <select value={value} onChange={event => setValue(event.currentTarget.value)}>
                                    <option value="">Sin operación</option>
                                    {visibleOperations.value.filter(operation => !operation.syncStatus).map(operation =>
                                        <option key={operation.id} value={operation.id}>{operation.name}</option>,
                                    )}
                                </select>
                                <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
                            </span>
                        </label>
                    ) : (
                        <AutocompleteTextField key={field} name="batch-value" label={fields[field]}
                                               value={value} onChange={setValue}
                                               listId="study-batch-values" placeholder="Dejá vacío para quitar el valor"
                                               options={field === 'portal'
                                                   ? portalNames(visibleStudies.value, portals.value.map(portal => ({name: portal.name})))
                                                   : field === 'doctor'
                                                       ? doctorNames(visibleStudies.value, visibleDoctors.value.map(doctor => doctor.name))
                                                       : specialtyNames([...visibleStudies.value, ...visibleDoctors.value], COMMON_SPECIALTIES)}/>
                    )}
                </fieldset>
                {message && <p role="alert" className="form-error">{message}</p>}
                <div className="dialog-actions">
                    <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cerrar</button>
                    <button type="submit" className="button primary"
                            disabled={busy || !items.length || (field === 'types' && !types.length)}>
                        {busy ? 'Guardando…' : 'Guardar cambios'}
                    </button>
                </div>
            </form>
        </dialog>
    );
}
