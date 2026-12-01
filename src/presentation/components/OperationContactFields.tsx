import {useState} from 'preact/hooks';
import {portalNames} from '@domain/library';
import type {Operation} from '@domain/models';
import {doctorDirectory, portals, visibleAppointments, visibleMedicalEvents, visibleOperations, visibleStudies} from '../state/store';
import {buildProfessionalOptions} from '../utils/appointmentEditor';
import {AutocompleteTextField} from './AutocompleteTextField';

interface OperationContactFieldsProps {
    operation?: Operation | null;
    inline?: boolean;
    disabled: boolean;
}

export function OperationContactFields({operation, inline = false, disabled}: OperationContactFieldsProps) {
    const [surgeon, setSurgeon] = useState(operation?.surgeon ?? '');
    const [institution, setInstitution] = useState(operation?.institution ?? '');
    const operationList = visibleOperations.value;
    const professionalOptions = buildProfessionalOptions(
        doctorDirectory.value,
        visibleAppointments.value,
        visibleMedicalEvents.value,
        operationList,
    );
    const institutionOptions = portalNames(visibleStudies.value, [
        ...portals.value,
        ...operationList.map(item => ({name: item.institution})),
    ]);
    const idPrefix = inline ? 'inline-operation' : 'operation';

    return <>
        <AutocompleteTextField
            id={`${idPrefix}-surgeon`}
            name={inline ? 'newOperationSurgeon' : 'surgeon'}
            label="Cirujano"
            value={surgeon}
            onChange={setSurgeon}
            options={professionalOptions}
            placeholder="Elegí o escribí un médico"
            listId={`${idPrefix}-surgeon-options`}
            disabled={disabled}
        />
        <AutocompleteTextField
            id={`${idPrefix}-institution`}
            name={inline ? 'newOperationInstitution' : 'institution'}
            label="Institución"
            value={institution}
            onChange={setInstitution}
            options={institutionOptions}
            placeholder="Elegí o escribí una institución"
            listId={`${idPrefix}-institution-options`}
            disabled={disabled}
        />
    </>;
}
